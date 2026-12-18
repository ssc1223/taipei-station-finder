// 路線計算（純函式，不碰 DOM）

const WALK_METERS_PER_MIN = 70;

/** 由節點與邊建立無向鄰接表 */
export function buildGraph(nodes, edges) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) {
      throw new Error(`邊 ${e.from} → ${e.to} 指向不存在的節點`);
    }
    adj.get(e.from).push({ to: e.to, edge: e });
    adj.get(e.to).push({ to: e.from, edge: e });
  }
  return { byId, adj };
}

/**
 * Dijkstra 最短路徑；找不到回傳 null
 * 連通口（connector）只能當起點，不能當中繼，避免路線穿越捷運或台鐵站區抄捷徑
 */
export function shortestPath(graph, startId, endId) {
  const dist = new Map([[startId, 0]]);
  const prev = new Map();
  const done = new Set();
  while (true) {
    let cur = null;
    for (const [id, d] of dist) {
      if (!done.has(id) && (cur === null || d < dist.get(cur))) cur = id;
    }
    if (cur === null) return null;
    if (cur === endId) break;
    done.add(cur);
    if (cur !== startId && graph.byId.get(cur)?.type === 'connector') continue;
    for (const { to, edge } of graph.adj.get(cur) || []) {
      const nd = dist.get(cur) + edge.distance;
      if (!dist.has(to) || nd < dist.get(to)) {
        dist.set(to, nd);
        prev.set(to, cur);
      }
    }
  }
  const path = [endId];
  while (path[0] !== startId) path.unshift(prev.get(path[0]));
  return { path, distance: dist.get(endId) };
}

function handOf(exitSide, heading) {
  // 往西（北門）走時北側在右手邊；往東走時北側在左手邊
  if (!exitSide || !heading) return '';
  const right = (heading === 'west') === (exitSide === 'north');
  return right ? '右手邊' : '左手邊';
}

function exitsWithHand(seg, byId, heading) {
  return seg.exits
    .map((id) => {
      const hand = handOf(byId.get(id)?.side, heading);
      return hand ? `${id}（${hand}）` : id;
    })
    .join('、');
}

/**
 * 把路徑轉成文字步驟
 * @param {object} graph buildGraph 的結果
 * @param {string[]} path 節點 id 序列
 * @param {object} meta 資料集 meta.json
 * @param {object} target 目的地店家
 * @param {object|null} startStore 起點若是店家則帶入
 */
export function describeRoute(graph, path, meta, target, startStore = null) {
  const { byId } = graph;
  const steps = [];
  const nodesOnPath = path.map((id) => byId.get(id));
  let heading = null;

  const first = nodesOnPath[0];
  if (startStore) {
    steps.push(`從「${startStore.name}」（店號 ${startStore.unitCode}）出發，這裡約在 ${first.exits.join('／')} 出口一帶。`);
  } else if (first.type === 'exit') {
    steps.push(`從地面 ${first.id} 出口（${first.ground}）下樓，進入台北地下街。`);
  } else if (first.type === 'connector') {
    const next = nodesOnPath[1];
    steps.push(`從${first.label}，依指標往台北地下街 ${next.id} 出入口方向走。`);
  }

  let i = 1;
  while (i < nodesOnPath.length) {
    const prev = nodesOnPath[i - 1];
    const cur = nodesOnPath[i];
    if (cur.type === 'segment' && prev.type === 'segment') {
      // 合併連續的主通道
      let j = i;
      let meters = 0;
      const passed = [];
      while (j < nodesOnPath.length && nodesOnPath[j].type === 'segment' && nodesOnPath[j - 1].type === 'segment') {
        meters += Math.abs(nodesOnPath[j].x - nodesOnPath[j - 1].x);
        if (j < nodesOnPath.length - 1 && nodesOnPath[j + 1].type === 'segment') passed.push(nodesOnPath[j].exits[0]);
        j += 1;
      }
      const end = nodesOnPath[j - 1];
      heading = end.x > prev.x ? 'west' : 'east';
      const dirText = meta.directions[heading];
      const passText = passed.length ? `，沿途會經過 ${passed.join('、')} 等出口指標` : '';
      steps.push(`沿主通道${dirText}直走約 ${Math.round(meters)} 公尺${passText}，走到 ${exitsWithHand(end, byId, heading)} 出口一帶。`);
      i = j;
      continue;
    }
    if (cur.type === 'segment' && prev.type === 'exit' && i === 1) {
      // 起點出口下樓後就到主通道，已在第一步描述
    } else if (cur.type === 'exit' && prev.type === 'connector') {
      steps.push(`經 ${cur.id} 出入口進入台北地下街主通道。`);
    }
    i += 1;
  }

  const last = nodesOnPath[nodesOnPath.length - 1];
  const sameSpot = nodesOnPath.filter((n) => n.type === 'segment').length === 1;
  const where = sameSpot ? '就在這一帶' : '到了';
  steps.push(
    `${where}：「${target.name}」（店號 ${target.unitCode}）約在 ${exitsWithHand(last, byId, heading)} 出口附近。店在通道哪一側尚未確認，請看店門上的店號牌。`,
  );
  if (target.confidence === 'low') {
    steps.push('⚠ 這家店的位置是依店號推估，位置待確認；找不到時可往前後一段找，或詢問服務台。');
  }
  return steps;
}

/** 估計步行分鐘數 */
export function walkMinutes(meters) {
  return Math.max(1, Math.round(meters / WALK_METERS_PER_MIN));
}
