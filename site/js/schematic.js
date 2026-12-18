// 自繪 SVG 示意圖：每區一條主通道＋出口與段落標示（不依官方平面圖比例）

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 1000;
const VIEW_H = 230;
const PAD_X = 50;
const LINE_Y = 115;
const EXIT_OFFSET = 52;
const EXIT_STAGGER = 44;

function el(name, attrs = {}, text = '') {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text) node.textContent = text;
  return node;
}

/**
 * 繪製示意圖
 * @param {SVGSVGElement} svg
 * @param {object[]} nodes 該區節點
 * @param {object} meta 該區 meta.json（用 lengthMeters 與 schematic 的方位文字）
 * @param {{path?: string[], startId?: string, targetSegment?: string, transferIds?: Set<string>}} highlight
 */
export function renderSchematic(svg, nodes, meta, highlight = {}) {
  const totalMeters = meta.lengthMeters;
  const labels = meta.schematic;
  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${VIEW_W} ${VIEW_H}`);
  // x 由東端（台北車站側）起算，往西變大；畫面上西在左、東在右（北朝上）
  const toPx = (x) => VIEW_W - PAD_X - (x / totalMeters) * (VIEW_W - PAD_X * 2);
  const segments = nodes.filter((n) => n.type === 'segment');
  const exits = nodes.filter((n) => n.type === 'exit');
  const onPath = new Set(highlight.path || []);

  svg.append(
    el('text', { x: 8, y: 20, class: 'sch-dir' }, labels.left),
    el('text', { x: VIEW_W - 8, y: 20, class: 'sch-dir', 'text-anchor': 'end' }, labels.right),
    el('text', { x: 8, y: LINE_Y - EXIT_OFFSET - 22, class: 'sch-side' }, labels.north),
    el('text', { x: 8, y: LINE_Y + EXIT_OFFSET + 34, class: 'sch-side' }, labels.south),
    el('line', { x1: toPx(totalMeters), y1: LINE_Y, x2: toPx(0), y2: LINE_Y, class: 'sch-main' }),
  );

  const routeSegs = segments.filter((s) => onPath.has(s.id));
  if (routeSegs.length) {
    const xs = routeSegs.map((s) => toPx(s.x));
    svg.append(el('line', { x1: Math.min(...xs), y1: LINE_Y, x2: Math.max(...xs), y2: LINE_Y, class: 'sch-route' }));
  }

  for (const s of segments) {
    const isTarget = s.id === highlight.targetSegment;
    svg.append(el('circle', { cx: toPx(s.x), cy: LINE_Y, r: isTarget ? 11 : 5, class: isTarget ? 'sch-target' : 'sch-seg' }));
  }

  // 同一段的多個出口左右錯開，避免重疊
  const bySegSide = new Map();
  for (const e of exits) {
    const key = `${e.x}-${e.side}`;
    const idx = bySegSide.get(key) || 0;
    bySegSide.set(key, idx + 1);
    const cx = toPx(e.x) - idx * EXIT_STAGGER;
    const north = e.side === 'north';
    const y = north ? LINE_Y - EXIT_OFFSET : LINE_Y + EXIT_OFFSET;
    const cls = e.id === highlight.startId ? 'sch-exit sch-start' : onPath.has(e.id) ? 'sch-exit sch-on' : 'sch-exit';
    svg.append(
      el('line', { x1: cx, y1: LINE_Y, x2: cx, y2: north ? y + 10 : y - 10, class: 'sch-stub' }),
      el('text', { x: cx, y: north ? y : y + 10, class: cls, 'text-anchor': 'middle' }, e.id),
    );
  }

  // 換區處（跨區轉乘通道的端點）
  for (const s of segments.filter((n) => highlight.transferIds?.has(n.id))) {
    const cls = onPath.has(s.id) ? 'sch-xfer sch-on' : 'sch-xfer';
    svg.append(el('text', { x: toPx(s.x), y: VIEW_H - 6, class: cls, 'text-anchor': 'middle' }, '⇄ 換區處'));
  }

  const t = segments.find((s) => s.id === highlight.targetSegment);
  if (t) {
    svg.append(el('text', { x: toPx(t.x), y: LINE_Y + 5, class: 'sch-target-label', 'text-anchor': 'middle' }, '★'));
  }
}
