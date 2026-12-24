// 运货单 Controller（MVC，d9 G4b）：快照装载编排 + 展示行派生，只读列表（无命令——用户裁决不做取消/干预）。
// 进度是服务端模拟时钟持续推进的"活数据"：视图层轮询快照，本层只做业务码 → 文案收口与展示映射。
import AdminController from "../../../../../controller";

import { SHIPMENT_STATUS_LABEL, type BusinessResult, type Shipment, type ShipmentStatus } from "../../../../Server/core";

import Model from "./model";

import { QueryShipments } from "../apis";

/** 状态 → 徽标语义色（展示层映射，与 ERROR_MESSAGES 模式一致：映射只此一处） */
export const SHIPMENT_STATUS_META: Readonly<Record<ShipmentStatus, { label: string; type: "info" | "primary" | "success" }>> = {
  in_transit: { label: "运输中", type: "primary" },
  arrived: { label: "已到达", type: "success" },
  completed: { label: "已完成", type: "info" },
};

/** 沿途关键节点（d9，用户裁决：列出路线经过的城镇，区分已经过/还没到并用颜色区分）——
 *  虚构城名 + 真实坐标（与供应商字典/枢纽同一世界观：庐州=合肥古称、吴淞/姑苏/金陵/鸠兹/延陵/采石/明州皆古称，
 *  云湖/宛陵/枫泽为虚构枢纽）。是否"经过"由 deriveRouteStops 按路线垂距筛选，此地不标死。 */
export const ROUTE_LANDMARKS: ReadonlyArray<{ name: string; lat: number; lng: number }> = [
  { name: "庐州", lat: 31.86, lng: 117.28 }, // 工厂所在（终点城）
  { name: "吴淞", lat: 31.41, lng: 121.49 },
  { name: "通州", lat: 31.98, lng: 120.86 },
  { name: "昆山", lat: 31.39, lng: 120.98 },
  { name: "姑苏", lat: 31.32, lng: 120.62 },
  { name: "锡澄", lat: 31.55, lng: 120.37 },
  { name: "云湖", lat: 31.3, lng: 119.85 }, // 宜兴（虚构枢纽）
  { name: "延陵", lat: 32.19, lng: 119.42 }, // 镇江古称
  { name: "金陵", lat: 32.06, lng: 118.78 }, // 南京古称
  { name: "采石", lat: 31.7, lng: 118.5 }, // 马鞍山古称
  { name: "鸠兹", lat: 31.35, lng: 118.38 }, // 芜湖古称
  { name: "宛陵", lat: 30.95, lng: 118.76 }, // 宣城古称（虚构枢纽）
  { name: "枫泽", lat: 30.9, lng: 120.6 }, // 桐乡（虚构枢纽）
  { name: "湖州", lat: 30.87, lng: 120.09 },
  { name: "明州", lat: 29.82, lng: 121.55 }, // 宁波古称
];

/** 沿途节点视图（已过/未到 + 沿程里程） */
export interface RouteStop {
  readonly name: string;
  readonly atKm: number; // 沿程里程（投影点处的累计里程）
  readonly passed: boolean;
}

/** 平面近似度量（km）：经度按中点纬度 cos 收缩，小范围（单个段内）足够准 */
function planarKm(a: [number, number], b: [number, number]): { kmY: number; kmX: number } {
  const kmPerDeg = 111.32;
  const cosLat = Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return { kmY: kmPerDeg, kmX: kmPerDeg * cosLat };
}

function segKmOf(a: [number, number], b: [number, number], kmY: number, kmX: number): number {
  return Math.hypot((b[1] - a[1]) * kmX, (b[0] - a[0]) * kmY);
}

/** 点 P 到段 AB 的垂足投影（t ∈ [0,1] 截断；垂距 km） */
function projectToSegment(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  kmY: number,
  kmX: number,
): { t: number; distKm: number } {
  const bx = (b[1] - a[1]) * kmX;
  const by = (b[0] - a[0]) * kmY;
  const px = (p[1] - a[1]) * kmX;
  const py = (p[0] - a[0]) * kmY;
  const len2 = bx * bx + by * by;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
  return { t, distKm: Math.hypot(px - t * bx, py - t * by) };
}

/**
 * 沿途节点派生（纯函数，d9 用户裁决）：每个地标向路线折线做垂足投影，垂距 ≤ maxDetourKm 才视为"路线经过"；
 * 按沿程里程升序输出，passed = 沿程里程 ≤ progressKm（已走过）。landmarks 可注入（单测用手织集）。
 */
export function deriveRouteStops(
  route: { points: readonly [number, number][]; totalKm: number },
  progressKm: number,
  maxDetourKm = 25,
  landmarks: ReadonlyArray<{ name: string; lat: number; lng: number }> = ROUTE_LANDMARKS,
): RouteStop[] {
  const stops: RouteStop[] = [];
  for (const landmark of landmarks) {
    const p: [number, number] = [landmark.lat, landmark.lng];
    let best: { atKm: number; distKm: number } | null = null;
    let acc = 0;
    for (let i = 1; i < route.points.length; i += 1) {
      const a = route.points[i - 1]!;
      const b = route.points[i]!;
      const { kmY, kmX } = planarKm(a, b);
      const { t, distKm } = projectToSegment(p, a, b, kmY, kmX);
      if (best === null || distKm < best.distKm) {
        best = { atKm: acc + segKmOf(a, b, kmY, kmX) * t, distKm };
      }
      acc += segKmOf(a, b, kmY, kmX);
    }
    if (best !== null && best.distKm <= maxDetourKm) {
      stops.push({ name: landmark.name, atKm: Math.round(best.atKm * 10) / 10, passed: best.atKm <= progressKm });
    }
  }
  return stops.sort((x, y) => x.atKm - y.atKm);
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Shipments = Model.Inst.Shipments;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  /** 最近一次服务端排序（对齐 Purchase v1.2-r20 惯例）：5s 轮询重查保持用户所选排序；私有记账不入 Model */
  private lastSort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" };
  /** 请求序号（A5）：stub 波动下排序点击/轮询交错，旧响应晚到不得覆盖新排序 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "lastSort" || key === "reqSeq") return; // 私有记账字段不转发 Model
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
    this.Shipments = [];
    this.Loading = false;
    this.Error = "";
    this.lastSort = undefined; // 排序记账一并归零（对齐 Purchase）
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序）；服务端排序白名单 createdAt = 发运时刻降序最有用 */
  async LoadShipments(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 保持排序的重查（5s 轮询）：静默刷新（A7）——不动 Loading 交互态，筛选/刷新按钮不被轮询窗口误禁 */
  async Refresh(): Promise<void> {
    await this.reload({ silent: true });
  }

  /** 内部重查（查询入口/轮询共用）：带最近排序；过期响应丢弃（A5） */
  private async reload(opts?: { silent?: boolean }): Promise<void> {
    const seq = ++this.reqSeq;
    if (!opts?.silent) this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryShipments(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Shipments = result.data as Shipment[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq && !opts?.silent) this.Loading = false;
    }
  }

  /** 状态 → 中文文案（SHIPMENT_STATUS_LABEL 单一映射处） */
  StatusLabelOf(status: string): string {
    return SHIPMENT_STATUS_LABEL[status as ShipmentStatus] ?? status;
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
