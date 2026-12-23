// 运货单服务（d9 G4b，2026-12-23 用户设计）：随 po.audit(pass) 生成、模拟时钟推进运输进度、
// po.receive/archive 结单。没有实际货物——按里程做假时间（1km/分钟 = 时速 60），倍率可调让动画看得快。
// 纯函数（db 直接读写，与 engine handler 同一事务边界）；进度补偿由 core ticker 与本服务 advanceShipments 完成
//（前端中断无感：进入 Admin 时按 now - updatedAt 一次性补齐 + 未完成继续走表）。
// 通知（到达提醒有收货权限的账户）：无通知系统，本期跳过——到达仅更新自身为 arrived + 动画停止，不影响其他系统。
import { FACTORY_ADDRESS } from "../domain/geo";
import type { FactoryDb, GeoAddress, PurchaseOrder, ShipmentRoute, ShipmentStatus } from "../domain/types";
import { distanceKm, routePolyline, type RoadGraph } from "./roadnet";

/** 真实计时器间隔（ms）：测试系统数据量小，每秒一跳没问题（用户裁决，可调变量） */
export const SHIPMENT_TICK_MS = 1000;
/** 模拟加速倍率：每过一个真实 tick，运输进度推进的模拟秒数（10 = 10 倍速，方便看动画） */
export const SHIPMENT_TIME_SCALE = 10;
/** 里程换算：1 公里 1 分钟（时速 60km/h，用户裁决） */
export const SHIPMENT_SECONDS_PER_KM = 60;
/** 直线兜底绕行系数：路网不可用时直线距离 × 1.2 再换算（公路不可能笔直，用户裁决） */
export const SHIPMENT_STRAIGHT_DETOUR_FACTOR = 1.2;
/** 落盘节流：每 N 个真实 tick 落盘一次进度（状态跃迁不受此限，立即落盘）——避免每秒写 localStorage 的写放大 */
export const SHIPMENT_TICK_PERSIST_EVERY = 10;

/** 模拟总时长 = 里程 × 秒/公里（派生值，不持久化） */
export function shipmentTotalSimSeconds(route: ShipmentRoute): number {
  return route.totalKm * SHIPMENT_SECONDS_PER_KM;
}

/** 由已构建路网图生成路线：路网可用 → 最短路折线（含两端接驳，totalKm = 路网里程 + 接驳段）；
 *  图缺失/不可达/同点 → 直线两点，totalKm = 直线距离 × 1.2 绕行系数 */
export function buildShipmentRouteFromGraph(
  graph: RoadGraph | null,
  from: GeoAddress,
  to: GeoAddress,
): ShipmentRoute {
  const fromPt: [number, number] = [from.lat, from.lng];
  const toPt: [number, number] = [to.lat, to.lng];
  const viaRoad = graph ? routePolyline(graph, fromPt, toPt) : null;
  if (viaRoad) {
    return { points: viaRoad.points, totalKm: viaRoad.roadKm + viaRoad.snapKmFrom + viaRoad.snapKmTo };
  }
  return straightRoute(fromPt, toPt);
}

/** 直线兜底路线：两点直连 × 1.2 绕行系数 */
function straightRoute(fromPt: [number, number], toPt: [number, number]): ShipmentRoute {
  return {
    points: [fromPt, toPt],
    totalKm: distanceKm(fromPt, toPt) * SHIPMENT_STRAIGHT_DETOUR_FACTOR,
  };
}

/**
 * po.audit(pass=true) 时随单生成/重置运货单（用户裁决：审批通过时生成，非创建时）。
 * 幂等语义：同 poId 已存在（编辑重审场景）→ 重置路线/进度/发运时刻（供应商可能已换，路线必重算）。
 */
export function upsertShipmentForPo(
  db: FactoryDb,
  po: PurchaseOrder,
  at: number,
  roadGraph: RoadGraph | null,
): string {
  const route = buildShipmentRouteFromGraph(roadGraph, po.shipFrom, FACTORY_ADDRESS);
  const stamp = new Date(at).toISOString().slice(0, 16).replace(/[-:T]/g, ""); // yyyyMMddHHmm（UTC 口径，演示环境够用）
  const existing = db.shipments.find((s) => s.poId === po.id);
  if (existing) {
    existing.route = route;
    existing.supplier = po.supplier;
    existing.shipFrom = { ...po.shipFrom };
    existing.status = "in_transit";
    existing.departedAt = at;
    existing.progressKm = 0;
    existing.updatedAt = at;
    return existing.id;
  }
  const id = `SH-${stamp}-${po.id}`;
  db.shipments.push({
    id,
    poId: po.id,
    supplier: po.supplier,
    shipFrom: { ...po.shipFrom },
    createdBy: po.createdBy,
    route,
    status: "in_transit",
    departedAt: at,
    progressKm: 0,
    createdAt: at,
    updatedAt: at,
  });
  return id;
}

/** po.receive / po.archive 结单：关联的非 completed 运货单 → completed（GIS 停止绘制，计时自然跳过） */
export function completeShipmentsForPo(db: FactoryDb, poId: string, at: number): void {
  for (const s of db.shipments) {
    if (s.poId === poId && s.status !== "completed") {
      s.status = "completed";
      s.updatedAt = at;
    }
  }
}

export interface AdvanceResult {
  /** 本次推进跨越到 arrived 的运货单数（core ticker 据此立即落盘） */
  arrivedCount: number;
  /** 是否有任何推进发生（节流落盘判断） */
  changed: boolean;
}

/**
 * 模拟时钟推进：把所有 in_transit 运货单按 (now - updatedAt) × 倍率 补偿推进。
 * 前端中断恢复的关键路径：重开页面时 ticker 首跳即用真实时间差补齐进度；超程截断转 arrived。
 */
export function advanceShipments(db: FactoryDb, nowMs: number): AdvanceResult {
  const result: AdvanceResult = { arrivedCount: 0, changed: false };
  for (const s of db.shipments) {
    if (s.status !== "in_transit") continue;
    const simDeltaSec = ((nowMs - s.updatedAt) / 1000) * SHIPMENT_TIME_SCALE;
    if (simDeltaSec <= 0) continue; // 时钟回拨/同拍：不推进
    const elapsedSec = s.progressKm * SHIPMENT_SECONDS_PER_KM + simDeltaSec;
    s.progressKm = Math.min(s.route.totalKm, elapsedSec / SHIPMENT_SECONDS_PER_KM);
    s.updatedAt = nowMs;
    result.changed = true;
    if (s.progressKm >= s.route.totalKm) {
      s.status = "arrived";
      result.arrivedCount += 1;
    }
  }
  return result;
}

/** 运货单状态 → 中文（GIS/后续列表展示用，与 ERROR_MESSAGES 模式一致的唯一映射处） */
export const SHIPMENT_STATUS_LABEL: Readonly<Record<ShipmentStatus, string>> = {
  in_transit: "运输中",
  arrived: "已到达",
  completed: "已完成",
};
