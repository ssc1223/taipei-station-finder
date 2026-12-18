import { buildGraph, shortestPath, describeRoute, walkMinutes } from './route.js';
import { renderSchematic } from './schematic.js';

const DATASET = 'data/taipei-mall-y/';
const ALL = '全部';

const $ = (sel) => document.querySelector(sel);
// 搜尋用：忽略大小寫、空白與全形，臺／台視為相同
const normText = (s) => s.normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/\s+/g, '');

async function loadJson(name) {
  const res = await fetch(DATASET + name, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`載入 ${DATASET}${name} 失敗：HTTP ${res.status}`);
  return res.json();
}

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function issueUrl(repo, store) {
  const title = store ? `[資料錯誤] ${store.name}（店號 ${store.unitCode}）` : '[資料錯誤] ';
  const body = store
    ? [
        `店家 id：${store.id}`,
        `店名：${store.name}`,
        `店號：${store.unitCode}`,
        `目前資料：約在 ${store.nearestExit} 出口一帶，分類「${store.category}」，信心 ${store.confidence}`,
        `資料來源：${store.sourceUrl}（查證日 ${store.checkedAt}）`,
        '',
        '正確資訊／問題描述：',
        '',
      ].join('\n')
    : '問題描述：\n';
  return `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

function main(meta, nodes, edges, stores) {
  const graph = buildGraph(nodes, edges);
  const state = { category: ALL, query: '', targetId: null };
  const storeById = new Map(stores.map((s) => [s.id, s]));

  $('#disclaimer').textContent = meta.disclaimer;
  $('#title').textContent = `${meta.name} 找店帶路`;
  $('#report-general').href = issueUrl(meta.issueRepo, null);
  $('#sources').replaceChildren(
    ...meta.sources.map((s) => h('li', {}, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.label))),
  );
  const lowCount = stores.filter((s) => s.confidence === 'low').length;
  $('#stats').textContent = `共 ${stores.length} 家店，其中 ${lowCount} 家位置待確認。資料查證日：${meta.checkedAt}`;

  // 起點：可輸入即時篩選（出口編號、車站、地面位置、店名、店號）
  const startOpts = [
    ...nodes.filter((n) => n.type === 'connector').map((n) => ({
      value: n.id, group: '車站連通口', label: n.label, keys: [n.id], text: n.label,
    })),
    ...nodes
      .filter((n) => n.type === 'exit')
      .sort((a, b) => Number(a.id.replace(/\D/g, '')) - Number(b.id.replace(/\D/g, '')) || a.id.localeCompare(b.id))
      .map((n) => ({
        value: n.id, group: '地面出口', label: `${n.id}｜${n.ground}`, keys: [n.id], text: `${n.id} ${n.label} ${n.ground}`,
      })),
    ...stores.map((s) => ({
      value: `store:${s.id}`, group: '從某家店出發', label: `${s.unitCode}｜${s.name}`,
      keys: s.unitCode.split('、'), text: `${s.name} ${s.unitCode}`,
    })),
  ].map((o) => ({ ...o, keys: o.keys.map(normText), text: normText(o.text) }));
  const startState = { value: '', query: '' };
  const startInput = $('#start-q');
  const startList = $('#start-list');

  function startRank(o, q) {
    if (o.keys.includes(q)) return 0;
    if (o.keys.some((k) => k.startsWith(q))) return 1;
    return o.text.includes(q) ? 2 : -1;
  }

  function renderStartList() {
    const q = startState.query;
    const matches = startOpts
      .map((o, i) => ({ o, i, r: q ? startRank(o, q) : 2 }))
      .filter((m) => m.r >= 0)
      .sort((a, b) => a.r - b.r || a.i - b.i);
    startList.replaceChildren(
      ...(q && !matches.length ? [h('li', { class: 'hint' }, '找不到符合的起點，換個關鍵字試試。')] : []),
      ...matches.map(({ o }) =>
        h('li', {},
          h('button', {
            type: 'button',
            class: o.value === startState.value ? 'store on' : 'store',
            onclick: () => chooseStart(o),
          },
          h('span', { class: 'store-name' }, o.label),
          h('span', { class: 'store-meta' }, o.group)),
        ),
      ),
    );
  }

  function chooseStart(o) {
    startState.value = o.value;
    startState.query = '';
    startInput.value = '';
    startInput.blur();
    $('#start-chosen').textContent = `起點：${o.label}（${o.group}）`;
    startList.replaceChildren();
    update();
  }

  startInput.addEventListener('focus', renderStartList);
  startInput.addEventListener('input', (ev) => { startState.query = normText(ev.target.value); renderStartList(); });
  startInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') startList.replaceChildren();
    if (ev.key === 'Enter') {
      const first = startList.querySelector('button');
      if (first) { ev.preventDefault(); first.click(); }
    }
  });

  // 分類
  const cats = [ALL, ...new Set(stores.map((s) => s.category))];
  const chipBox = $('#chips');
  const renderChips = () =>
    chipBox.replaceChildren(
      ...cats.map((c) =>
        h('button', {
          type: 'button',
          class: c === state.category ? 'chip on' : 'chip',
          'aria-pressed': String(c === state.category),
          onclick: () => { state.category = c; renderChips(); renderList(); },
        }, c),
      ),
    );

  $('#q').addEventListener('input', (ev) => { state.query = ev.target.value.trim().toLowerCase(); renderList(); });

  function renderList() {
    const q = state.query;
    const list = stores.filter((s) =>
      (state.category === ALL || s.category === state.category) &&
      (!q || s.name.toLowerCase().includes(q) || s.unitCode.toLowerCase().includes(q)),
    );
    $('#count').textContent = `${list.length} 家`;
    $('#list').replaceChildren(
      ...list.map((s) =>
        h('li', {},
          h('button', {
            type: 'button',
            class: s.id === state.targetId ? 'store on' : 'store',
            onclick: () => { state.targetId = s.id; renderList(); update(); $('#result').scrollIntoView({ behavior: 'smooth' }); },
          },
          h('span', { class: 'store-name' }, s.name),
          h('span', { class: 'store-meta' }, `店號 ${s.unitCode}・${s.category}・近 ${s.nearestExit}`),
          s.confidence === 'low' ? h('span', { class: 'badge low' }, '位置待確認') : null),
        ),
      ),
    );
  }

  function storeCard(s) {
    return h('div', { class: 'card' },
      h('h3', {}, s.name),
      h('p', {}, `店號 ${s.unitCode}｜分類 ${s.category}（由店名推測；官網分區：${s.zone}）`),
      h('p', {}, `位置：約在 ${nodes.find((n) => n.id === s.segment).label}。左右側未確認。`),
      h('p', { class: s.confidence === 'low' ? 'warn' : '' }, `${s.confidence === 'low' ? '⚠ 位置待確認：' : '位置依據：'}${s.positionNote}`),
      h('p', { class: 'src' },
        '來源：', h('a', { href: s.sourceUrl, target: '_blank', rel: 'noopener' }, '官網商店導覽'),
        s.positionSourceUrl ? ' ／ ' : '',
        s.positionSourceUrl ? h('a', { href: s.positionSourceUrl, target: '_blank', rel: 'noopener' }, '官網廣場規劃圖') : '',
        `（查證日 ${s.checkedAt}）`),
      h('a', { class: 'report', href: issueUrl(meta.issueRepo, s), target: '_blank', rel: 'noopener' }, '回報這筆資料有錯'),
    );
  }

  function update() {
    const target = storeById.get(state.targetId);
    const startVal = startState.value;
    const svg = $('#schematic');
    const out = $('#route');
    if (!target) {
      out.replaceChildren(h('p', { class: 'hint' }, '從下方清單點一家店當目的地。'));
      $('#target-card').replaceChildren();
      renderSchematic(svg, nodes, meta.lengthMeters, {});
      return;
    }
    $('#target-card').replaceChildren(storeCard(target));
    if (!startVal) {
      out.replaceChildren(h('p', { class: 'hint' }, '請先在上方輸入並選擇「我在哪」。'));
      renderSchematic(svg, nodes, meta.lengthMeters, { targetSegment: target.segment });
      return;
    }
    const startStore = startVal.startsWith('store:') ? storeById.get(startVal.slice(6)) : null;
    const startId = startStore ? startStore.segment : startVal;
    const found = shortestPath(graph, startId, target.segment);
    if (!found) {
      out.replaceChildren(h('p', { class: 'warn' }, '找不到路線（資料中的通道沒有連通），請回報。'));
      return;
    }
    const steps = describeRoute(graph, found.path, meta, target, startStore);
    out.replaceChildren(
      h('p', { class: 'summary' }, `估計步行約 ${Math.round(found.distance)} 公尺、${walkMinutes(found.distance)} 分鐘（距離為推估）`),
      h('ol', { class: 'steps' }, ...steps.map((t) => h('li', {}, t))),
    );
    renderSchematic(svg, nodes, meta.lengthMeters, { path: found.path, startId, targetSegment: target.segment });
  }

  renderChips();
  renderList();
  update();
}

Promise.all([loadJson('meta.json'), loadJson('nodes.json'), loadJson('edges.json'), loadJson('stores.json')])
  .then(([meta, n, e, s]) => main(meta, n.nodes, e.edges, s.stores))
  .catch((err) => {
    console.error(err);
    $('#route').textContent = `資料載入失敗：${err.message}`;
  });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('service worker 註冊失敗', err));
}
