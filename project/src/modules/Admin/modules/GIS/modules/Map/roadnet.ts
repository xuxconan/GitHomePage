// GIS 路网模块（d9 G4a，2026-12-23）：真实公路网（public/gis/roads.json，gen-gis-roads.mjs 产出）上的
// snap + Dijkstra 最短路——动线沿真实公路弯道绕行，替代直线起终点。纯函数无状态，单测全覆盖（roadnet.spec）。
// 兜底约定：路网缺失 / 起点=终点 / 不可达 → 返回 null，调用方回退直直线（deriveRoutes 的直线渲染）。
// 权重 = haversine 距离（km）；snap = 全量线性扫最近节点（41k 节点 × 少量业务点，一次性毫秒级，无需空间索引）。

/** roads.json 形状（gen-gis-roads.mjs 产出契约） */
export interface RoadNetPayload {
  meta: {
    source: string;
    bbox: string;
    classes: string[];
    simplifyToleranceDeg: number;
    coordPrecision: number;
    generatedAt: string;
  };
  nodes: [number, number][]; // [lat, lon]
  edges: [number, number][]; // 无向
}

/** 运行期图（邻接表 + 坐标） */
export interface RoadGraph {
  nodes: [number, number][];
  /** 邻接表：节点 idx -> [{ to, weightKm }]（无向边双向注册） */
  adj: Map<number, Array<{ to: number; weightKm: number }>>;
}

/** haversine 距离（km） */
export function distanceKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 由 payload 构建运行期图 */
export function buildRoadGraph(payload: RoadNetPayload): RoadGraph {
  const adj: RoadGraph["adj"] = new Map();
  for (const [a, b] of payload.edges) {
    const w = distanceKm(payload.nodes[a]!, payload.nodes[b]!);
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push({ to: b!, weightKm: w });
    adj.get(b)!.push({ to: a!, weightKm: w });
  }
  return { nodes: payload.nodes, adj };
}

/** snap：最近路网节点 idx（线性扫；业务点个位数 × 4 万节点，一次性毫秒级） */
export function snapIndex(graph: RoadGraph, point: [number, number]): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < graph.nodes.length; i += 1) {
    const d = distanceKm(point, graph.nodes[i]!);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** 二叉小根堆（Dijkstra 前沿）：[dist, nodeIdx] */
class MinHeap {
  private heap: Array<[number, number]> = [];

  push(item: [number, number]): void {
    this.heap.push(item);
    let c = this.heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (this.heap[p]![0] <= this.heap[c]![0]) break;
      [this.heap[p], this.heap[c]] = [this.heap[c]!, this.heap[p]!];
      c = p;
    }
  }

  pop(): [number, number] | undefined {
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0 && last) {
      this.heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let m = c;
        if (l < this.heap.length && this.heap[l]![0] < this.heap[m]![0]) m = l;
        if (r < this.heap.length && this.heap[r]![0] < this.heap[m]![0]) m = r;
        if (m === c) break;
        [this.heap[m], this.heap[c]] = [this.heap[c]!, this.heap[m]!];
        c = m;
      }
    }
    return top;
  }

  get size(): number {
    return this.heap.length;
  }
}

/** Dijkstra 最短路：返回节点 idx 序列（含两端）；不可达返回 null */
export function shortestPath(graph: RoadGraph, fromIdx: number, toIdx: number): number[] | null {
  if (fromIdx === toIdx) return [fromIdx];
  const n = graph.nodes.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Uint8Array(n);
  dist[fromIdx] = 0;
  const heap = new MinHeap();
  heap.push([0, fromIdx]);
  while (heap.size > 0) {
    const [d, u] = heap.pop()!;
    if (done[u]) continue;
    done[u] = 1;
    if (u === toIdx) break;
    for (const { to, weightKm } of graph.adj.get(u) ?? []) {
      if (done[to]) continue;
      const nd = d + weightKm;
      if (nd < dist[to]!) {
        dist[to] = nd;
        prev[to] = u;
        heap.push([nd, to]);
      }
    }
  }
  if (!done[toIdx]) return null; // 不可达（理论不可达：路网已收缩为主连通分量）
  const path: number[] = [];
  for (let v = toIdx; v !== -1; v = prev[v]!) path.push(v);
  return path.reverse();
}

export interface RoutePolylineResult {
  /** 完整折线 [lat,lng][]：接驳段（业务点→snap 节点）+ 路网最短路 + 接驳段（snap 节点→业务点） */
  points: [number, number][];
  /** snap 偏距（km，诊断/展示用） */
  snapKmFrom: number;
  snapKmTo: number;
  /** 路网里程（不含接驳段，km） */
  roadKm: number;
}

/**
 * 业务点到业务点的完整动线折线：两端 snap 上路网 + 最短路 + 首尾接驳。
 * 任一端无邻居 / 不可达 → null（调用方回退直线）。
 */
export function routePolyline(
  graph: RoadGraph,
  from: [number, number],
  to: [number, number],
): RoutePolylineResult | null {
  if (graph.nodes.length === 0) return null;
  const fromIdx = snapIndex(graph, from);
  const toIdx = snapIndex(graph, to);
  if (fromIdx === toIdx) return null; // 同一节点：直线更合理（超短同城运距）
  const path = shortestPath(graph, fromIdx, toIdx);
  if (!path) return null;
  const snapFrom = graph.nodes[fromIdx]!;
  const snapTo = graph.nodes[toIdx]!;
  const points: [number, number][] = [from, ...path.map((idx) => graph.nodes[idx]!), to];
  return {
    points,
    snapKmFrom: distanceKm(from, snapFrom),
    snapKmTo: distanceKm(to, snapTo),
    roadKm: path.slice(1).reduce((sum, idx, i) => sum + distanceKm(graph.nodes[path[i]!]!, graph.nodes[idx]!), 0),
  };
}

/** 虚构物流枢纽（用户裁决"额外地点"）：虚构名 + 真实干线走廊坐标（渲染时各自 snap 展示；G4b 动画的备选中转点） */
export const LOGISTICS_HUBS: ReadonlyArray<{ name: string; lat: number; lng: number }> = [
  { name: "宛陵中转站", lat: 30.95, lng: 118.76 }, // 宣城古称，沪渝高速走廊
  { name: "云湖中转站", lat: 31.3, lng: 119.85 }, // 宜兴
  { name: "枫泽中转站", lat: 30.9, lng: 120.6 }, // 桐乡一带
];
