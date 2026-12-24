// 交易监控 Controller（MVC，S2）：跨资源只读快照聚合 + 纯函数派生（统计卡/趋势/异常清单）。
// 零命令面——页面数据全部复用既有 query 资源（与"页面统计由客户端自查询快照派生"的既定口径一致）；
// 派生函数导出供单测直测（不依赖 echarts/组件挂载）。
import AdminController from "../../../../../controller";

import type { BusinessResult } from "../../../../Server/core";
import type {
  Equipment,
  InventoryItem,
  Material,
  ProductionOrder,
  PurchaseOrder,
  SalesOrder,
  Shipment,
  WorkOrder,
} from "../../../../Server/core";

import Model from "./model";

import {
  QueryEquipments,
  QueryInventoryItems,
  QueryMaterials,
  QueryProductionOrders,
  QueryPurchaseOrders,
  QuerySalesOrders,
  QueryShipments,
  QueryWorkOrders,
} from "../apis";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * DAY_MS;

/** 聚合快照（派生函数的入参形状——8 类资源集合） */
export interface TxSnapshot {
  pos: PurchaseOrder[];
  sos: SalesOrder[];
  mos: ProductionOrder[];
  wos: WorkOrder[];
  shipments: Shipment[];
  equipments: Equipment[];
  inventoryItems: InventoryItem[];
  materials: Material[];
}

/** 统计卡八项（全部由快照派生，不落库） */
export interface TxStats {
  pendingPo: number;
  pendingSo: number;
  pendingMo: number;
  activeWo: number; // 在制工单（created/picked/in_progress）
  inTransit: number; // 在途运货单
  maintenance: number; // 维护中设备
  stockAlerts: number; // 低于安全库存的物料数
  monthDone: number; // 月内完结单据（po/so/mo completed|archived 且 updatedAt 在近 30 天）
}

export function deriveStats(s: TxSnapshot, now: number): TxStats {
  const safetyMap = new Map(s.materials.map((m) => [m.code, m.safetyStock]));
  const stockAlerts = s.inventoryItems.filter((item) => {
    const safety = safetyMap.get(item.materialCode) ?? 0;
    return safety > 0 && item.qty < safety;
  }).length;
  const monthFloor = now - MONTH_MS;
  const doneIn = (docs: Array<{ status: string; updatedAt: number }>) =>
    docs.filter((d) => (d.status === "completed" || d.status === "archived") && d.updatedAt >= monthFloor).length;
  return {
    pendingPo: s.pos.filter((o) => o.status === "pending").length,
    pendingSo: s.sos.filter((o) => o.status === "pending").length,
    pendingMo: s.mos.filter((o) => o.status === "pending").length,
    activeWo: s.wos.filter((w) => w.status === "created" || w.status === "picked" || w.status === "in_progress").length,
    inTransit: s.shipments.filter((sh) => sh.status === "in_transit").length,
    maintenance: s.equipments.filter((e) => e.status === "maintenance").length,
    stockAlerts,
    monthDone: doneIn(s.pos) + doneIn(s.sos) + doneIn(s.mos),
  };
}

/** 趋势数据：近 days 天单据创建量按日分桶（po/so/mo 三系列，oldest → newest；窗口外不计） */
export interface TrendData {
  labels: string[];
  po: number[];
  so: number[];
  mo: number[];
}

export function deriveTrend(s: TxSnapshot, now: number, days = 30): TrendData {
  const start = now - (days - 1) * DAY_MS;
  // 当日 0 点对齐分桶（本地时区：演示态观感一致即可）
  const startDay = new Date(start);
  startDay.setHours(0, 0, 0, 0);
  const day0 = startDay.getTime();
  const buckets = days;
  const labels: string[] = [];
  for (let i = 0; i < buckets; i += 1) {
    const d = new Date(day0 + i * DAY_MS);
    labels.push(`${d.getMonth() + 1}/${d.getDate()}`);
  }
  const empty = (): number[] => Array.from({ length: buckets }, () => 0);
  const out: TrendData = { labels, po: empty(), so: empty(), mo: empty() };
  const bucketOf = (ts: number): number => {
    const idx = Math.floor((ts - day0) / DAY_MS);
    return idx >= 0 && idx < buckets ? idx : -1;
  };
  const count = (docs: Array<{ createdAt: number }>, series: number[]): void => {
    for (const doc of docs) {
      const idx = bucketOf(doc.createdAt);
      if (idx >= 0) series[idx] += 1;
    }
  };
  count(s.pos, out.po);
  count(s.sos, out.so);
  count(s.mos, out.mo);
  return out;
}

/** 异常清单项（severity 降序：danger 库存告警 > warning 超时未审 > info 维护中设备）。
 *  type alias 而非 interface：DataTable rows 需要 Record<string, unknown> 隐式索引签名 */
export type TxException = {
  severity: "danger" | "warning" | "info";
  kind: string;
  text: string;
  refId: string;
}

const SEVERITY_ORDER: Record<TxException["severity"], number> = { danger: 0, warning: 1, info: 2 };

export function deriveExceptions(s: TxSnapshot, now: number, staleHours = 48): TxException[] {
  const out: TxException[] = [];
  // 库存告警（danger）
  const safetyMap = new Map(s.materials.map((m) => [m.code, { safety: m.safetyStock, name: m.name }]));
  for (const item of s.inventoryItems) {
    const meta = safetyMap.get(item.materialCode);
    if (!meta || meta.safety <= 0 || item.qty >= meta.safety) continue;
    out.push({
      severity: "danger",
      kind: "库存告警",
      text: `物料 ${meta.name}（${item.materialCode}）低于安全库存 ${item.qty}/${meta.safety}`,
      refId: item.materialCode,
    });
  }
  // 超时未审（warning）：pending 且创建时间超过阈值
  const staleFloor = now - staleHours * 60 * 60 * 1000;
  const stalePending = (docs: Array<{ id: string; status: string; createdAt: number }>, label: string): void => {
    for (const doc of docs) {
      if (doc.status === "pending" && doc.createdAt <= staleFloor) {
        out.push({ severity: "warning", kind: "超时未审", text: `${label} ${doc.id} 待审超 ${staleHours} 小时`, refId: doc.id });
      }
    }
  };
  stalePending(s.pos, "采购单");
  stalePending(s.sos, "销售单");
  stalePending(s.mos, "生产订单");
  // 维护中设备（info）
  for (const eq of s.equipments) {
    if (eq.status === "maintenance") {
      out.push({ severity: "info", kind: "设备维护", text: `设备 ${eq.name}（${eq.id}）维护中`, refId: eq.id });
    }
  }
  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/** 趋势图 echarts option（视图层映射单一处；调色板显式声明——单据类型与子系统主题无对应关系） */
const TREND_PALETTE = { po: "#508db9", so: "#4dba87", mo: "#b98550" } as const;

export function buildTrendOption(trend: TrendData): Record<string, unknown> {
  return {
    tooltip: { trigger: "axis" },
    legend: { data: ["采购单", "销售单", "生产订单"], bottom: 0 },
    grid: { left: 40, right: 16, top: 24, bottom: 48 },
    xAxis: { type: "category", data: trend.labels, boundaryGap: false },
    yAxis: { type: "value", minInterval: 1 },
    series: [
      { name: "采购单", type: "line", data: trend.po, itemStyle: { color: TREND_PALETTE.po }, smooth: true },
      { name: "销售单", type: "line", data: trend.so, itemStyle: { color: TREND_PALETTE.so }, smooth: true },
      { name: "生产订单", type: "line", data: trend.mo, itemStyle: { color: TREND_PALETTE.mo }, smooth: true },
    ],
  };
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Pos = Model.Inst.Pos;
  Sos = Model.Inst.Sos;
  Mos = Model.Inst.Mos;
  Wos = Model.Inst.Wos;
  Shipments = Model.Inst.Shipments;
  Equipments = Model.Inst.Equipments;
  InventoryItems = Model.Inst.InventoryItems;
  Materials = Model.Inst.Materials;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  /** 请求序号（A5）：刷新连点时旧响应晚到不得覆盖新快照 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => {
        return model[key];
      };
      descriptor.set = (val) => {
        model[key] = val;
      };
      Object.defineProperty(self, key, descriptor);
    });
  }

  /** 会话清理（r26 清理链）：Model 数据态归零——登出/会话失效时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Pos = [];
    this.Sos = [];
    this.Mos = [];
    this.Wos = [];
    this.Shipments = [];
    this.Equipments = [];
    this.InventoryItems = [];
    this.Materials = [];
    this.Loading = false;
    this.Error = "";
    this.reqSeq = 0;
  }

  /** 业务结果 → 用户文案（0 = 无错误） */
  MessageOf(result: BusinessResult<unknown>): string {
    if (result.code === 0) return "";
    return (
      AdminController.Inst.ERROR_MESSAGES[result.code]
      ?? AdminController.Inst.STATUS_MESSAGES[500]
      ?? "操作失败"
    );
  }

  /** 聚合快照查询：8 资源并发拉取，任一失败即整体报错（监控页宁缺毋错——半截快照的统计会误导） */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const [pos, sos, mos, wos, shipments, equipments, inventoryItems, materials] = await Promise.all([
        QueryPurchaseOrders(),
        QuerySalesOrders(),
        QueryProductionOrders(),
        QueryWorkOrders(),
        QueryShipments(),
        QueryEquipments(),
        QueryInventoryItems(),
        QueryMaterials(),
      ]);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      const results = [pos, sos, mos, wos, shipments, equipments, inventoryItems, materials];
      const failed = results.find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      this.Pos = pos.data as PurchaseOrder[];
      this.Sos = sos.data as SalesOrder[];
      this.Mos = mos.data as ProductionOrder[];
      this.Wos = wos.data as WorkOrder[];
      this.Shipments = shipments.data as Shipment[];
      this.Equipments = equipments.data as Equipment[];
      this.InventoryItems = inventoryItems.data as InventoryItem[];
      this.Materials = materials.data as Material[];
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 统计卡数据（视图直接消费） */
  Stats(now: number): TxStats {
    return deriveStats(this.snapshot(), now);
  }

  /** 聚合快照（视图派生趋势/异常清单直接消费；公开——派生在视图层组合，编排仍在本层） */
  snapshot(): TxSnapshot {
    return {
      pos: this.Pos,
      sos: this.Sos,
      mos: this.Mos,
      wos: this.Wos,
      shipments: this.Shipments,
      equipments: this.Equipments,
      inventoryItems: this.InventoryItems,
      materials: this.Materials,
    };
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    },
  },
});

export default Controller;
