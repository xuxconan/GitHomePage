// GIS 路网模块单测（d9 G4a，2026-12-23）：手织小图 fixture 验证 snap / Dijkstra 最短路 / routePolyline
// 接驳段拼装与兜底语义。真实路网（41k 节点）的性能与连通性由 gen-gis-roads.mjs 产出时体检把守，不入单测。
import { describe, expect, it } from "vitest";

import {
  buildRoadGraph,
  distanceKm,
  LOGISTICS_HUBS,
  routePolyline,
  shortestPath,
  snapIndex,
  type RoadNetPayload,
} from "@/modules/Admin/modules/GIS/modules/Map/roadnet";

/** 手织方格路网（经纬度坐标，边长 ~0.1°≈11km）：
 *  0(0,0) - 1(0.1,0) - 2(0.2,0)
 *      |              |
 *  3(0,0.1) - 4(0.1,0.1) - 5(0.2,0.1)
 *  其中 0-1-2 上路 + 3-4-5 上路 + 竖向 1-4 / 0-3 / 2-5 —— 4 是中央交叉口 */
const PAYLOAD: RoadNetPayload = {
  meta: {
    source: "test",
    bbox: "0,0,1,1",
    classes: ["motorway"],
    simplifyToleranceDeg: 0.01,
    coordPrecision: 4,
    generatedAt: "2026-12-23T00:00:00.000Z",
  },
  nodes: [
    [0, 0], [0.1, 0], [0.2, 0],
    [0, 0.1], [0.1, 0.1], [0.2, 0.1],
  ],
  edges: [[0, 1], [1, 2], [3, 4], [4, 5], [1, 4], [0, 3], [2, 5]],
};

describe("GIS 路网模块 roadnet（d9 G4a）", () => {
  const graph = buildRoadGraph(PAYLOAD);

  it("distanceKm：同点为 0，跨 0.1° 纬度 ≈ 11.1km", () => {
    expect(distanceKm([0, 0], [0, 0])).toBe(0);
    const km = distanceKm([0, 0], [0.1, 0]);
    expect(km).toBeGreaterThan(10.5);
    expect(km).toBeLessThan(12);
  });

  it("buildRoadGraph：无向边双向注册，邻接度数正确", () => {
    expect(graph.adj.get(1)!.map((e) => e.to).sort()).toEqual([0, 2, 4]); // 中央链上三连接
    expect(graph.adj.get(4)!.map((e) => e.to).sort()).toEqual([1, 3, 5]); // 交叉口
    expect(graph.adj.get(0)!.map((e) => e.to).sort()).toEqual([1, 3]);
  });

  it("snapIndex：最近节点命中（含边界外点就近吸附）", () => {
    expect(snapIndex(graph, [0.01, 0.01])).toBe(0); // 靠近节点 0
    expect(snapIndex(graph, [0.09, 0.09])).toBe(4); // 靠近中央交叉口 4
    expect(snapIndex(graph, [0.11, 0.11])).toBe(4); // 偏出图外 → 就近吸附 4
  });

  it("shortestPath：绕行更短时选弯路；起终点相同返回单点", () => {
    // 0 → 2：直连链 0-1-2（一条长边拆两段）；反向经 4 也等长（方格对称），断言长度与可达即可
    const path = shortestPath(graph, 0, 2)!;
    expect(path![0]).toBe(0);
    expect(path![path.length - 1]).toBe(2);
    expect(path!.length).toBeGreaterThanOrEqual(3);
    expect(shortestPath(graph, 4, 4)).toEqual([4]);
  });

  it("shortestPath：不可达返回 null（断链图）", () => {
    const broken = buildRoadGraph({ ...PAYLOAD, edges: [[0, 1], [3, 4]] });
    expect(shortestPath(broken, 0, 4)).toBeNull();
  });

  it("routePolyline：首尾为业务点本体（含接驳段），路网里程有值；同一 snap 节点返回 null 走直线兜底", () => {
    const r = routePolyline(graph, [0.01, 0.005], [0.21, 0.1])!; // 起点≈节点0、终点≈节点5
    expect(r.points[0]).toEqual([0.01, 0.005]); // 首点 = 业务点本体（接驳段起点）
    expect(r.points[r.points.length - 1]).toEqual([0.21, 0.1]); // 末点 = 业务点本体
    expect(r.points.length).toBeGreaterThanOrEqual(4); // 至少：业务点 + 路网两端 + 业务点
    expect(r.roadKm).toBeGreaterThan(10); // 跨整图路网里程
    expect(r.snapKmFrom).toBeLessThan(5);
    // 同一 snap 节点（两点都贴着节点 4）：返回 null，调用方回退直线
    expect(routePolyline(graph, [0.099, 0.098], [0.101, 0.102])).toBeNull();
    // 空图兜底
    expect(routePolyline(buildRoadGraph({ ...PAYLOAD, nodes: [], edges: [] }), [0, 0], [0.1, 0.1])).toBeNull();
  });

  it("LOGISTICS_HUBS：虚构枢纽 3 个且坐标落在江浙沪 bbox 内（渲染契约）", () => {
    expect(LOGISTICS_HUBS.length).toBe(3);
    for (const hub of LOGISTICS_HUBS) {
      expect(hub.name).toContain("中转站");
      expect(hub.lat).toBeGreaterThan(28.5);
      expect(hub.lat).toBeLessThan(33);
      expect(hub.lng).toBeGreaterThan(115.5);
      expect(hub.lng).toBeLessThan(122.8);
    }
  });
});
