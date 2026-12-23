// GIS 真实路网生成器（d9 G4a，2026-12-23）：Overpass API 一次性抓取江浙沪干线公路网（高速+国道干道+匝道），
// 度收缩 + Douglas-Peucker 抽稀后产出静态 public/gis/roads.json，前端 snap + Dijkstra 算最短路供 G4b 在途动画使用
//（避免直线起终点式单调动线，动线沿真实公路弯道绕行）。
// 道路等级口径 = 城际物流干线：motorway（高速）+ trunk（国道级干道）+ 二者的 _link 匝道（保立交连通）。
// primary（城市主干道）刻意不收——城市路网密度大、体积暴涨，且对城际长途路径无意义。
// 连通性 = OSM node id 共享（way 引用同一 node 即连通，立交处由 _link 缝合）；抓取用 (._;>;) 递归拉全部引用节点。
// 礼貌使用：单次查询 + UA 标识 + 响应缓存到 os.tmpdir（调参免重打 API）；数据 © OpenStreetMap contributors (ODbL)，
// attribution 已在 Map.vue 标注。输出幂等（覆盖写）。
// 简化策略（度收缩，2026-12-23 v2——v1 的"way 端点即锚点"让 OSM 大量切分产物逃过抽稀，145k 节点/4.6MB 失控）：
//   ①全量图（way 内相邻节点连边，无向去重）②图度 ≥3 的节点 = 真交叉口（不可删锚点）；
//   ③度=2 的节点构成收缩链，链上按弦距 DP 抽稀（阈值 0.01°≈1.1km），锚点恒保留；
//   ④纯度 2 闭环（无锚环路）走链回到起点时以起点为锚闭环处理（弦长 0 时垂足距退化为到点距，DP 仍收敛）；
//   ⑤只保留主连通分量（孤岛 = 边界截断断头路，snap 永不命中的死重）。
import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = join(ROOT, "public", "gis", "roads.json");

/** 与离线瓦片包同 bbox（供应商 + 工厂覆盖带余量） */
const BBOX = "28.5,115.5,33.0,122.8"; // south,west,north,east
/** Overpass 端点按序尝试：主实例过载（502/429/504）或限流 XML 时落镜像 */
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const UA = "GitHomePage-demo/1.0 (personal portfolio demo; contact: repo owner)";
/** 原始响应缓存（os.tmpdir，git 不感知）：调抽稀参数时免重打 Overpass */
const CACHE_FILE = join(tmpdir(), "githomepage-overpass-roads.json");

/** 抽稀阈值（度）：链中间节点距弦超过该值保留，否则丢弃。0.01° ≈ 1.1km——城际干线宏观走向保留、体积可控 */
const SIMPLIFY_TOLERANCE = 0.01;
/** 输出坐标小数位：4 位 ≈ 11m 精度，动画场景绰绰有余 */
const COORD_PRECISION = 4;

const QUERY = `
[out:json][timeout:180];
(
  way["highway"="motorway"](${BBOX});
  way["highway"="motorway_link"](${BBOX});
  way["highway"="trunk"](${BBOX});
  way["highway"="trunk_link"](${BBOX});
);
(._;>;);
out body;
`;

/** 垂足距（点 P 到弦 AB 的距离，度，经度按中点纬度 cos 收缩）——抽稀判据；弦长 0 时退化为到 A 点距 */
function pointToChord(pLat, pLon, aLat, aLon, bLat, bLon) {
  const shrink = Math.cos((((aLat + bLat) / 2) * Math.PI) / 180);
  const dLat = bLat - aLat;
  const dLon = (bLon - aLon) * shrink;
  const ppLat = pLat - aLat;
  const ppLon = (pLon - aLon) * shrink;
  const len2 = dLat * dLat + dLon * dLon;
  if (len2 === 0) return Math.hypot(ppLat, ppLon);
  const t = Math.max(0, Math.min(1, (ppLat * dLat + ppLon * dLon) / len2));
  return Math.hypot(ppLat - t * dLat, ppLon - t * dLon);
}

/** 链 DP 抽稀（保首尾锚点）：取距弦最远点，超阈值保留并二分递归 */
function dpKeep(chain, latOf, lonOf) {
  if (chain.length <= 2) return [chain[0], chain[chain.length - 1]];
  const aLat = latOf.get(chain[0]);
  const aLon = lonOf.get(chain[0]);
  const bLat = latOf.get(chain[chain.length - 1]);
  const bLon = lonOf.get(chain[chain.length - 1]);
  let maxIdx = 1;
  let maxDist = -1;
  for (let i = 1; i < chain.length - 1; i += 1) {
    const d = pointToChord(latOf.get(chain[i]), lonOf.get(chain[i]), aLat, aLon, bLat, bLon);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist <= SIMPLIFY_TOLERANCE) return [chain[0], chain[chain.length - 1]];
  const left = dpKeep(chain.slice(0, maxIdx + 1), latOf, lonOf);
  const right = dpKeep(chain.slice(maxIdx), latOf, lonOf);
  return [...left.slice(0, -1), ...right];
}

/** 最大连通分量的节点 idx 列表（DFS，迭代栈防爆栈） */
function largestComponent(edges, nodeCount) {
  const adj = new Map();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const seen = new Uint8Array(nodeCount);
  let best = [];
  for (let start = 0; start < nodeCount; start += 1) {
    if (seen[start]) continue;
    const comp = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const cur = stack.pop();
      comp.push(cur);
      for (const nb of adj.get(cur) ?? []) {
        if (!seen[nb]) {
          seen[nb] = 1;
          stack.push(nb);
        }
      }
    }
    if (comp.length > best.length) best = comp;
  }
  return best;
}

async function main() {
  // 原始响应缓存：命中则跳过 Overpass（调抽稀参数时秒级迭代）
  let json = null;
  if (existsSync(CACHE_FILE)) {
    json = JSON.parse(await readFile(CACHE_FILE, "utf-8"));
    console.log(`[gen-gis-roads] 命中本地缓存（${CACHE_FILE}），跳过 Overpass 查询`);
  } else {
    console.log(`[gen-gis-roads] Overpass 查询中：${BBOX} motorway/trunk(+link)……`);
    let lastErr = null;
    for (const url of OVERPASS_ENDPOINTS) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
          body: `data=${encodeURIComponent(QUERY)}`,
        });
        const text = await res.text();
        if (!res.ok || !text.trimStart().startsWith("{")) {
          // 200 但返回 XML 错误页（限流/拒绝）同样视作端点失败，落下一个
          throw new Error(`HTTP ${res.status} 非 JSON 响应：${text.slice(0, 120)}`);
        }
        json = JSON.parse(text);
        console.log(`[gen-gis-roads] 端点可用：${url}`);
        await writeFile(CACHE_FILE, text);
        break;
      } catch (e) {
        lastErr = e;
        console.warn(`[gen-gis-roads] 端点失败：${e.message}`);
      }
    }
    if (!json) throw lastErr ?? new Error("Overpass 全部端点不可用");
  }

  const latOf = new Map();
  const lonOf = new Map();
  const ways = [];
  for (const el of json.elements) {
    if (el.type === "node") {
      latOf.set(el.id, el.lat);
      lonOf.set(el.id, el.lon);
    } else if (el.type === "way" && el.nodes && el.nodes.length >= 2) {
      ways.push(el);
    }
  }
  console.log(`[gen-gis-roads] 原始：${ways.length} 条 way / ${latOf.size} 个节点`);

  // ① 全量无向图（way 内相邻节点连边，共享 node id 即连通）
  const adjIds = new Map(); // id -> Set<邻居 id>
  const edgeKey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const way of ways) {
    const ids = way.nodes;
    for (let i = 1; i < ids.length; i += 1) {
      const a = ids[i - 1];
      const b = ids[i];
      if (a === b) continue;
      if (!adjIds.has(a)) adjIds.set(a, new Set());
      if (!adjIds.has(b)) adjIds.set(b, new Set());
      adjIds.get(a).add(b);
      adjIds.get(b).add(a);
    }
  }
  const degreeOf = (id) => adjIds.get(id)?.size ?? 0;

  // ② 度收缩 + ③ 链 DP：从每个锚点（度≠2）出发，把未被消费的度 2 邻居走成链后抽稀
  const keptNodes = new Set();
  const edgeSet = new Set();
  const consumed = new Set(); // 已被某条链消费的度 2 节点
  for (const [anchor, nbs] of adjIds) {
    if (degreeOf(anchor) === 2) continue; // 链内节点由锚点侧统一处理
    keptNodes.add(anchor);
    for (const nb of nbs) {
      if (degreeOf(nb) !== 2) {
        keptNodes.add(nb);
        edgeSet.add(edgeKey(anchor, nb)); // 锚-锚直连边（真实拓扑）
      } else if (!consumed.has(nb)) {
        // 沿度 2 链行走至下一个锚点（或纯度 2 闭环回到起点）
        const chain = [anchor, nb];
        let prev = anchor;
        let cur = nb;
        consumed.add(nb);
        while (degreeOf(cur) === 2) {
          const [n1, n2] = [...adjIds.get(cur)];
          const next = n1 === prev ? n2 : n1;
          if (next === anchor) {
            chain.push(anchor); // 闭环：回到起点锚（起点度≠2 时）——DP 以同点为首尾
            break;
          }
          chain.push(next);
          if (degreeOf(next) === 2) consumed.add(next);
          prev = cur;
          cur = next;
        }
        const kept = dpKeep(chain, latOf, lonOf);
        for (const id of kept) keptNodes.add(id);
        for (let i = 1; i < kept.length; i += 1) edgeSet.add(edgeKey(kept[i - 1], kept[i]));
      }
    }
  }

  // ⑤ 重编号 + 只保留主连通分量（孤岛 = 边界截断断头路，snap 永不命中的死重）
  const idList = [...keptNodes];
  const reindex = new Map(idList.map((id, i) => [id, i]));
  const allEdges = [...edgeSet].map((s) => {
    const [a, b] = s.split(",").map(Number);
    return [reindex.get(a), reindex.get(b)];
  });
  const mainIdx = largestComponent(allEdges, idList.length);
  const compact = new Map(mainIdx.map((idx, i) => [idx, i]));
  const nodes = mainIdx.map((idx) => {
    const id = idList[idx];
    return [Number(latOf.get(id).toFixed(COORD_PRECISION)), Number(lonOf.get(id).toFixed(COORD_PRECISION))];
  });
  const edges = [];
  for (const [a, b] of allEdges) {
    const ca = compact.get(a);
    const cb = compact.get(b);
    if (ca !== undefined && cb !== undefined) edges.push([ca, cb]);
  }

  const payload = {
    meta: {
      source: "© OpenStreetMap contributors (ODbL)", // attribution：Map.vue 已整体标注
      bbox: BBOX,
      classes: ["motorway", "motorway_link", "trunk", "trunk_link"],
      simplifyToleranceDeg: SIMPLIFY_TOLERANCE,
      coordPrecision: COORD_PRECISION,
      generatedAt: new Date().toISOString(),
    },
    nodes, // [[lat, lon], ...]
    edges, // [[i, j], ...] 无向
  };
  const text = JSON.stringify(payload);
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  await writeFile(OUT_FILE, text);
  console.log(`[gen-gis-roads] 产出 ${OUT_FILE}`);
  console.log(`[gen-gis-roads] 节点 ${nodes.length} / 边 ${edges.length} / 体积 ${(text.length / 1024).toFixed(0)} KB`);

  // 连通性体检：输出已只含主分量，此处校验确实单分量（防御 largestComponent 逻辑回归）
  const adj = new Map();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const seen = new Set();
  let compCount = 0;
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    compCount += 1;
    const stack = [start];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const nb of adj.get(cur) ?? []) stack.push(nb);
    }
  }
  console.log(`[gen-gis-roads] 产出连通分量 ${compCount} 个（期望 1）；孤立无邻接节点 ${nodes.length - adj.size} 个`);
}

main().catch((e) => {
  console.error("[gen-gis-roads] 失败", e);
  process.exitCode = 1;
});
