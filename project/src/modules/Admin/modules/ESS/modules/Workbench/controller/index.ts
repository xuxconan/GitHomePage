// 工作台 Controller（MVC，S4）：个人视图聚合——我的通知/待我审核/我发起的单据。
// 零命令面；"待我审核"语义 = pending 快照 + 视图层按会话审核权限显隐（数据权限由服务端天然过滤：
// own 用户只见自己创建的 pending——职责分离下不可自审，待办自然为空，无需额外判断）。
// 派生函数导出供单测直测（对齐 Txmon 惯例）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Notification, ProductionOrder, PurchaseOrder, SalesOrder, UserName, WorkOrder } from "../../../../Server/core";

import Model from "./model";

import {
  QueryNotifications,
  QueryProductionOrders,
  QueryPurchaseOrders,
  QuerySalesOrders,
  QueryUserNames,
  QueryWorkOrders,
} from "../apis";

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

/** 聚合快照（派生函数入参形状） */
export interface WbSnapshot {
  notifications: Notification[];
  pos: PurchaseOrder[];
  sos: SalesOrder[];
  mos: ProductionOrder[];
  wos: WorkOrder[];
  names: UserName[];
}

/** 待办行（待我审核：pending 单据；kind 供跳转与类别展示） */
export type TodoRow = {
  kind: "po" | "so" | "mo";
  id: string;
  creatorName: string;
  createdAt: number;
};

/** 我发起的行（近 30 天 createdBy = 我 的单据摘要，最近在前） */
export type MineRow = {
  kind: "po" | "so" | "mo" | "wo";
  id: string;
  status: string;
  createdAt: number;
};

const creatorNameOf = (names: UserName[], id: string): string => names.find((n) => n.id === id)?.displayName ?? id;

/** 待我审核派生：三类 pending 单据（po → so → mo 扫描序），创建人翻名 */
export function deriveTodo(s: WbSnapshot): TodoRow[] {
  const rows: TodoRow[] = [];
  for (const o of s.pos) {
    if (o.status === "pending" && !o.deleted) rows.push({ kind: "po", id: o.id, creatorName: creatorNameOf(s.names, o.createdBy), createdAt: o.createdAt });
  }
  for (const o of s.sos) {
    if (o.status === "pending" && !o.deleted) rows.push({ kind: "so", id: o.id, creatorName: creatorNameOf(s.names, o.createdBy), createdAt: o.createdAt });
  }
  for (const o of s.mos) {
    if (o.status === "pending" && !o.deleted) rows.push({ kind: "mo", id: o.id, creatorName: creatorNameOf(s.names, o.createdBy), createdAt: o.createdAt });
  }
  return rows;
}

/** 我发起的派生：近 30 天 createdBy = 我的单据摘要（po/so/mo/wo），最近在前，上限 limit 条 */
export function deriveMine(s: WbSnapshot, userId: string, now: number, limit = 8): MineRow[] {
  const floor = now - MONTH_MS;
  const mine: MineRow[] = [];
  const pick = (docs: Array<{ id: string; status: string; createdAt: number; createdBy: string; deleted?: boolean }>, kind: MineRow["kind"]): void => {
    for (const d of docs) {
      if (d.createdBy !== userId || d.createdAt < floor || d.deleted === true) continue;
      mine.push({ kind, id: d.id, status: d.status, createdAt: d.createdAt });
    }
  };
  pick(s.pos, "po");
  pick(s.sos, "so");
  pick(s.mos, "mo");
  pick(s.wos, "wo");
  return mine.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

/** 统计三项：未读通知 / 待我审核 / 近 30 天我发起 */
export function deriveStats(s: WbSnapshot, userId: string, now: number): { unread: number; todo: number; mine: number } {
  return {
    unread: s.notifications.filter((n) => !n.read).length,
    todo: deriveTodo(s).length,
    mine: deriveMine(s, userId, now, Number.MAX_SAFE_INTEGER).length,
  };
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Notifications = Model.Inst.Notifications;
  Pos = Model.Inst.Pos;
  Sos = Model.Inst.Sos;
  Mos = Model.Inst.Mos;
  Wos = Model.Inst.Wos;
  Names = Model.Inst.Names;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  /** 请求序号（A5） */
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
    this.Notifications = [];
    this.Pos = [];
    this.Sos = [];
    this.Mos = [];
    this.Wos = [];
    this.Names = [];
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

  /** 聚合快照查询：6 资源并发拉取，任一失败整体报错（对齐 Txmon 宁缺毋错） */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const [notifications, pos, sos, mos, wos, names] = await Promise.all([
        QueryNotifications(),
        QueryPurchaseOrders(),
        QuerySalesOrders(),
        QueryProductionOrders(),
        QueryWorkOrders(),
        QueryUserNames(),
      ]);
      if (seq !== this.reqSeq) return;
      const results = [notifications, pos, sos, mos, wos, names];
      const failed = results.find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      this.Notifications = notifications.data as Notification[];
      this.Pos = pos.data as PurchaseOrder[];
      this.Sos = sos.data as SalesOrder[];
      this.Mos = mos.data as ProductionOrder[];
      this.Wos = wos.data as WorkOrder[];
      this.Names = names.data as UserName[];
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 聚合快照（视图派生直接消费；公开理由同 Txmon.snapshot） */
  snapshot(): WbSnapshot {
    return {
      notifications: this.Notifications,
      pos: this.Pos,
      sos: this.Sos,
      mos: this.Mos,
      wos: this.Wos,
      names: this.Names,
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
