import { buildGraph, shortestPath, describeRoute, walkMinutes } from './route.js';
import { renderSchematic } from './schematic.js';

// 區域清單與跨區轉乘在 data/zones.json；新增一區只要加資料夾並登記在 zones.json
const DATA = 'data/';
const ALL = '全部';
const SIDE_LABEL = { middle: '南、北走道中間那一排' };

const $ = (sel) => document.querySelector(sel);
// 搜尋用：忽略大小寫、空白與全形，臺／台視為相同
const normText = (s) => s.normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/\s+/g, '');

async function loadJson(path) {
  const res = await fetch(DATA + path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`載入 ${DATA}${path} 失敗：HTTP ${res.status}`);
  return res.json();
}

/** 載入所有區域並合併成一份圖；節點與店家都帶 zoneId */
async function loadAll() {
  const reg = await loadJson('zones.json');
  const zoneData = await Promise.all(
    reg.zones.map(async (id) => {
      const [meta, n, e, s] = await Promise.all(
        ['meta.json', 'nodes.json', 'edges.json', 'stores.json'].map((f) => loadJson(`${id}/${f}`)),
      );
      return { meta, nodes: n.nodes, edges: e.edges, stores: s.stores };
    }),
  );
  const transfers = await loadJson(reg.transfers);
  const zones = new Map(zoneData.map((z) => [z.meta.id, z.meta]));
  const nodes = [
    ...zoneData.flatMap((z) => z.nodes.map((n) => ({ ...n, zoneId: z.meta.id }))),
    ...transfers.nodes.map((n) => ({ ...n, zoneId: null })),
  ];
  const stores = zoneData.flatMap((z) => z.stores.map((s) => ({ ...s, zoneId: z.meta.id })));
  const edges = [...zoneData.flatMap((z) => z.edges), ...transfers.edges];
  for (const [kind, list] of [['節點', nodes], ['店家', stores]]) {
    const seen = new Set();
    for (const { id } of list) {
      if (seen.has(id)) throw new Error(`${kind} id 重複：${id}（各區資料的 id 必須全域唯一）`);
      seen.add(id);
    }
  }
  return { reg, zones, nodes, edges, stores, transfers };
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

function issueUrl(repo, store, zoneName) {
  const title = store ? `[資料錯誤] ${store.name}（${zoneName}，店號 ${store.unitCode}）` : '[資料錯誤] ';
  const body = store
    ? [
        `店家 id：${store.id}`,
        `所在區：${zoneName}`,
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

function main({ reg, zones, nodes, edges, stores, transfers }) {
  const graph = buildGraph(nodes, edges);
  const state = { category: ALL, zone: ALL, query: '', targetId: null };
  const storeById = new Map(stores.map((s) => [s.id, s]));
  const nodeById = graph.byId;
  const zoneOrder = [...zones.keys()];
  const shortOf = (zoneId) => zones.get(zoneId)?.short ?? '';
  const transferIds = new Set(transfers.edges.flatMap((e) => [e.from, e.to]));

  $('#disclaimer').textContent = reg.disclaimer;
  $('#title').textContent = reg.title;
  $('#report-general').href = issueUrl(reg.issueRepo, null);
  const sourceItems = [
    ...[...zones.values()].flatMap((m) => m.sources.map((s) => ({ label: `${m.short}｜${s.label}`, url: s.url }))),
    ...transfers.edges.map((e) => ({ label: `跨區轉乘｜${e.evidence}`, url: e.sourceUrl })),
  ];
  $('#sources').replaceChildren(
    ...sourceItems.map((s) => h('li', {}, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.label))),
  );
  const statParts = zoneOrder.map((id) => {
    const list = stores.filter((s) => s.zoneId === id);
    const low = list.filter((s) => s.confidence === 'low').length;
    return `${zones.get(id).name} ${list.length} 家（${low} 家位置待確認）`;
  });
  $('#stats').textContent = `${statParts.join('、')}。資料查證日：${zones.get(zoneOrder[0]).checkedAt}`;

  // 起點：可輸入即時篩選（出口編號、車站、地面位置、店名、店號）
  const exitNum = (id) => Number(id.replace(/\D/g, ''));
  const startOpts = [
    ...nodes.filter((n) => n.type === 'connector').map((n) => ({
      value: n.id, group: `車站連通口（${shortOf(n.zoneId)}）`, label: n.label, keys: [n.id], text: n.label,
    })),
    ...nodes
      .filter((n) => n.type === 'exit')
      .sort((a, b) => zoneOrder.indexOf(a.zoneId) - zoneOrder.indexOf(b.zoneId)
        || exitNum(a.id) - exitNum(b.id) || a.id.localeCompare(b.id))
      .map((n) => ({
        value: n.id, group: `${shortOf(n.zoneId)}地面出口`, label: `${n.id}｜${n.ground}`, keys: [n.id], text: `${n.id} ${n.label} ${n.ground}`,
      })),
    ...stores.map((s) => ({
      value: `store:${s.id}`, group: `${shortOf(s.zoneId)}・從某家店出發`, label: `${s.unitCode}｜${s.name}`,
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

  // 篩選：所在區＋分類
  const chipRow = (box, values, key, labelOf) => {
    const render = () =>
      box.replaceChildren(
        ...values.map((v) =>
          h('button', {
            type: 'button',
            class: v === state[key] ? 'chip on' : 'chip',
            'aria-pressed': String(v === state[key]),
            onclick: () => { state[key] = v; render(); renderList(); },
          }, labelOf(v)),
        ),
      );
    render();
  };
  chipRow($('#zone-chips'), [ALL, ...zoneOrder], 'zone', (v) => (v === ALL ? '全部區' : zones.get(v).short));
  chipRow($('#chips'), [ALL, ...new Set(stores.map((s) => s.category))], 'category', (v) => v);

  $('#q').addEventListener('input', (ev) => { state.query = normText(ev.target.value); renderList(); });

  function renderList() {
    const q = state.query;
    const list = stores.filter((s) =>
      (state.zone === ALL || s.zoneId === state.zone) &&
      (state.category === ALL || s.category === state.category) &&
      (!q || normText(s.name).includes(q) || normText(s.unitCode).includes(q)),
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
          h('span', { class: 'badge zone' }, shortOf(s.zoneId)),
          h('span', { class: 'store-name' }, s.name),
          h('span', { class: 'store-meta' }, `店號 ${s.unitCode}・${s.category}・近 ${s.nearestExit}`),
          s.confidence === 'low' ? h('span', { class: 'badge low' }, '位置待確認') : null),
        ),
      ),
    );
  }

  function storeCard(s) {
    const zoneMeta = zones.get(s.zoneId);
    const sideText = SIDE_LABEL[s.side] ?? (s.side ? `${zoneMeta.sides[s.side]}那一排` : '左右側未確認');
    return h('div', { class: 'card' },
      h('h3', {}, h('span', { class: 'badge zone' }, zoneMeta.short), ' ', s.name),
      h('p', {}, `所在：${zoneMeta.name}`),
      h('p', {}, `店號 ${s.unitCode}｜分類 ${s.category}（由店名推測；官網分區：${s.zone}）`),
      h('p', {}, `位置：約在 ${nodeById.get(s.segment).label}。${sideText}。`),
      h('p', { class: s.confidence === 'low' ? 'warn' : '' }, `${s.confidence === 'low' ? '⚠ 位置待確認：' : '位置依據：'}${s.positionNote}`),
      h('p', { class: 'src' },
        '來源：', h('a', { href: s.sourceUrl, target: '_blank', rel: 'noopener' }, '店家資料'),
        s.positionSourceUrl ? ' ／ ' : '',
        s.positionSourceUrl ? h('a', { href: s.positionSourceUrl, target: '_blank', rel: 'noopener' }, '位置依據') : '',
        `（查證日 ${s.checkedAt}）`),
      h('a', { class: 'report', href: issueUrl(reg.issueRepo, s, zoneMeta.name), target: '_blank', rel: 'noopener' }, '回報這筆資料有錯'),
    );
  }

  /** 示意圖：有路線時依路線經過的區依序顯示；否則顯示目的地所在區；都沒有就顯示全部有圖的區 */
  function renderSchematics(zoneIds, highlight) {
    const box = $('#schematics');
    const parts = [];
    zoneIds.forEach((id, idx) => {
      const meta = zones.get(id);
      if (idx > 0) parts.push(h('p', { class: 'sch-between' }, '⇅ 換區（見上方步驟【換區】）'));
      parts.push(h('p', { class: 'sch-caption' }, h('span', { class: 'badge zone' }, meta.short), ` ${meta.name}`));
      if (!meta.schematic) {
        parts.push(h('p', { class: 'sch-none' }, `本區未繪示意圖：${meta.note ?? ''}`));
        return;
      }
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `${meta.name}主通道示意圖`);
      renderSchematic(svg, nodes.filter((n) => n.zoneId === id), meta, { ...highlight, transferIds });
      parts.push(h('div', { class: 'sch-wrap' }, svg));
    });
    box.replaceChildren(...parts);
    // 手機上示意圖要橫向捲動：自動捲到路線、目的地或起點，不用自己找
    for (const wrap of box.querySelectorAll('.sch-wrap')) {
      const focus = ['.sch-target', '.sch-route', '.sch-start'].map((sel) => wrap.querySelector(sel)).find(Boolean);
      if (!focus) continue;
      const r = focus.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      wrap.scrollLeft += r.left + r.width / 2 - (w.left + w.width / 2);
    }
  }

  const zonesWithMap = zoneOrder.filter((id) => zones.get(id).schematic);

  function update() {
    const target = storeById.get(state.targetId);
    const startVal = startState.value;
    const out = $('#route');
    if (!target) {
      out.replaceChildren(h('p', { class: 'hint' }, '從下方清單點一家店當目的地。'));
      $('#target-card').replaceChildren();
      renderSchematics(zonesWithMap, {});
      return;
    }
    $('#target-card').replaceChildren(storeCard(target));
    if (!startVal) {
      out.replaceChildren(h('p', { class: 'hint' }, '請先在上方輸入並選擇「我在哪」。'));
      renderSchematics([target.zoneId], { targetSegment: target.segment });
      return;
    }
    const startStore = startVal.startsWith('store:') ? storeById.get(startVal.slice(6)) : null;
    const startId = startStore ? startStore.segment : startVal;
    const found = shortestPath(graph, startId, target.segment);
    if (!found) {
      out.replaceChildren(h('p', { class: 'warn' }, '找不到路線（資料中的通道沒有連通），請回報。'));
      return;
    }
    const steps = describeRoute(graph, found.path, zones, target, startStore);
    const crossZone = new Set(found.path.map((id) => nodeById.get(id).zoneId).filter(Boolean)).size > 1;
    out.replaceChildren(
      h('p', { class: 'summary' },
        `估計步行約 ${Math.round(found.distance)} 公尺、${walkMinutes(found.distance)} 分鐘（距離為推估）`,
        crossZone ? '，需跨區' : ''),
      h('ol', { class: 'steps' }, ...steps.map((t) => h('li', { class: t.startsWith('【換區】') ? 'xfer' : '' }, t))),
    );
    const routeZones = [...new Set(found.path.map((id) => nodeById.get(id).zoneId).filter(Boolean))];
    renderSchematics(routeZones, { path: found.path, startId, targetSegment: target.segment });
  }

  renderList();
  update();
}

loadAll()
  .then(main)
  .catch((err) => {
    console.error(err);
    $('#route').textContent = `資料載入失敗：${err.message}`;
  });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('service worker 註冊失敗', err));
}
