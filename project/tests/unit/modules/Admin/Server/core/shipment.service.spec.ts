// 运货单服务单测（d9 G4b，2026-12-23）：路线生成（路网/直线兜底）、随审批 upsert、结单、模拟时钟推进与补偿。
// 纯函数直测（db 手织），engine 命令联动由 dispatch.spec 端到端覆盖。
import { describe, expect, it } from "vitest";

import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { FACTORY_ADDRESS, type GeoAddress, type PurchaseOrder } from "@/modules/Admin/modules/Server/core";
import { buildRoadGraph, type RoadNetPayload } from "@/modules/Admin/modules/Server/core/services/roadnet";
import {
  SHIPMENT_SECONDS_PER_KM,
  SHIPMENT_STRAIGHT_DETOUR_FACTOR,
  SHIPMENT_TIME_SCALE,
  advanceShipments,
  buildShipmentRouteFromGraph,
  completeShipmentsForPo,
  upsertShipmentForPo,
} from "@/modules/Admin/modules/Server/core/services/shipment.service";

/** 手织两段路网：0(0,0) - 1(0.1,0) - 2(0.2,0)（纬度 0.1° ≈ 11.1km/段） */
const ROADS: RoadNetPayload = {
  meta: { source: "test", bbox: "0,0,1,1", classes: ["motorway"], simplifyToleranceDeg: 0.01, coordPrecision: 4, generatedAt: "2026-12-23T00:00:00.000Z" },
  nodes: [
    [0, 0],
    [0.1, 0],
    [0.2, 0],
  ],
  edges: [[0, 1], [1, 2]],
};
const GRAPH = buildRoadGraph(ROADS);

/** 发货点：合肥附近某供应商仓（与工厂直线 ~330km 量级） */
const FROM: GeoAddress = { text: "测试发货点", lng: 117.25, lat: 31.89 };

function makePo(id: string): PurchaseOrder {
  return {
    id,
    supplier: "华东原料",
    shipFrom: FROM,
    lines: [{ materialCode: "A", qty: 10, receivedQty: 0, price: 0 }],
    status: "approved",
    reviewedBy: "U-001",
    approvedAt: 1000,
    deleted: false,
    createdAt: 1000,
    createdBy: "U-001",
    updatedAt: 1000,
  };
}

describe("运货单服务 shipment.service（d9 G4b）", () => {
  it("buildShipmentRouteFromGraph：路网可用 → 最短路折线，totalKm = 路网里程 + 两端接驳", () => {
    // 两点贴着路网端点（snap 偏距极小）：折线应走 0-1-2 三点
    const route = buildShipmentRouteFromGraph(
      GRAPH,
      { text: "a", lat: 0.001, lng: 0.001 },
      { text: "b", lat: 0.199, lng: 0.199 },
    );
    expect(route.points.length).toBeGreaterThanOrEqual(4); // 业务点 + 路网 3 点 + 业务点
    expect(route.points[0]).toEqual([0.001, 0.001]); // 首尾 = 业务点本体（接驳段）
    expect(route.points[route.points.length - 1]).toEqual([0.199, 0.199]);
    expect(route.totalKm).toBeGreaterThan(20); // 两段路网 ≈ 22km+
  });

  it("buildShipmentRouteFromGraph：路网缺失 → 直线两点 × 1.2 绕行系数", () => {
    const route = buildShipmentRouteFromGraph(null, FROM, FACTORY_ADDRESS);
    expect(route.points).toEqual([[FROM.lat, FROM.lng], [FACTORY_ADDRESS.lat, FACTORY_ADDRESS.lng]]);
    const R = 6371;
    const dLat = ((FACTORY_ADDRESS.lat - FROM.lat) * Math.PI) / 180;
    const dLon = ((FACTORY_ADDRESS.lng - FROM.lng) * Math.PI) / 180;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((FROM.lat * Math.PI) / 180) * Math.cos((FACTORY_ADDRESS.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    const straight = 2 * R * Math.asin(Math.sqrt(h));
    expect(route.totalKm).toBeCloseTo(straight * SHIPMENT_STRAIGHT_DETOUR_FACTOR, 6);
  });

  it("buildShipmentRouteFromGraph：图非空但两端不连通（两个孤立分量）→ routePolyline null → 直线 × 1.2 兜底", () => {
    // 两端各自 snap 到不同连通分量（0-1 与 2-3），Dijkstra 不可达返回 null → 与图缺失同一兜底路径
    const disconnected = buildRoadGraph({
      meta: ROADS.meta,
      nodes: [
        [0, 0],
        [0.1, 0],
        [0.5, 0],
        [0.6, 0],
      ],
      edges: [[0, 1], [2, 3]],
    });
    const from: GeoAddress = { text: "分量 A 仓库", lat: 0.001, lng: 0.001 };
    const to: GeoAddress = { text: "分量 B 工厂", lat: 0.599, lng: 0.599 };
    const route = buildShipmentRouteFromGraph(disconnected, from, to);
    expect(route.points).toEqual([[0.001, 0.001], [0.599, 0.599]]); // 直线两点（不走半截路网）
    expect(route.totalKm).toBe(buildShipmentRouteFromGraph(null, from, to).totalKm); // 与图缺失完全同值（×1.2）
  });

  it("upsertShipmentForPo：随审批生成（id 含时刻与单号）；重复 upsert 重置而非叠加（编辑重审语义）", () => {
    const db = buildSeedDb();
    const po = makePo("PO-0001");
    const id1 = upsertShipmentForPo(db, po, 5000, null);
    expect(db.shipments).toHaveLength(1);
    expect(id1).toContain("PO-0001");
    expect(id1.startsWith("SH-")).toBe(true);
    const first = db.shipments[0]!;
    expect(first.status).toBe("in_transit");
    expect(first.progressKm).toBe(0);
    expect(first.departedAt).toBe(5000);
    expect(first.supplier).toBe("华东原料");
    expect(first.createdBy).toBe("U-001"); // own 数据权限字段继承 PO

    // 编辑重审：换供应商 + 新时刻 → 同一张运货单重置（数量不变、路线重算、进度归零）
    const po2 = { ...po, supplier: "吴淞冶金", shipFrom: { text: "上海", lng: 121.49, lat: 31.41 } };
    upsertShipmentForPo(db, po2, 9000, null);
    expect(db.shipments).toHaveLength(1);
    const reset = db.shipments[0]!;
    expect(reset.supplier).toBe("吴淞冶金");
    expect(reset.progressKm).toBe(0);
    expect(reset.departedAt).toBe(9000);
  });

  it("advanceShipments：按真实时差×倍率推进（60s×10=600 模拟秒=10km）；走满转 arrived；completed 跳过；时钟回拨不推进", () => {
    const db = buildSeedDb();
    const po = makePo("PO-0001");
    upsertShipmentForPo(db, po, 0, null);
    const s = db.shipments[0]!;
    s.route = { points: [[0, 0], [0, 1]], totalKm: 20 }; // 总里程 20km → 总模拟时长 1200s
    s.updatedAt = 0;

    // 60s 真实时差 × 10 倍率 = 600 模拟秒 ÷ 60s/km = 10km
    let r = advanceShipments(db, 60_000);
    expect(r.changed).toBe(true);
    expect(r.arrivedCount).toBe(0);
    expect(s.progressKm).toBeCloseTo(10, 6);
    expect(s.status).toBe("in_transit");

    // 再过 120s（+1200 模拟秒 = +20km）→ 超程截断转 arrived
    r = advanceShipments(db, 180_000);
    expect(r.arrivedCount).toBe(1);
    expect(s.status).toBe("arrived");
    expect(s.progressKm).toBe(20);

    // arrived/completed 不再推进；时钟回拨（now < updatedAt）零变化
    s.updatedAt = 200_000;
    r = advanceShipments(db, 100_000);
    expect(r.changed).toBe(false);
    expect(s.updatedAt).toBe(200_000);
  });

  it("completeShipmentsForPo：关联单结单（receive/archive 联动），其他单不受波及", () => {
    const db = buildSeedDb();
    upsertShipmentForPo(db, makePo("PO-0001"), 0, null);
    upsertShipmentForPo(db, makePo("PO-0002"), 0, null);
    completeShipmentsForPo(db, "PO-0001", 123);
    expect(db.shipments[0]!.status).toBe("completed");
    expect(db.shipments[0]!.updatedAt).toBe(123);
    expect(db.shipments[1]!.status).toBe("in_transit"); // 他单不受波及
  });

  it("换算常量契约：1km/分钟 + 10 倍速（用户裁决，动画可调变量）", () => {
    expect(SHIPMENT_SECONDS_PER_KM).toBe(60);
    expect(SHIPMENT_TIME_SCALE).toBe(10);
    expect(SHIPMENT_STRAIGHT_DETOUR_FACTOR).toBe(1.2);
  });
});
