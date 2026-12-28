// 消息通知 Controller（MVC，S4）：self-scope 只读列表 + 已读自助命令编排——
// 命令统一"成功后整体重查"（pull 同步，本地不手改行数据，对齐 Account 惯例）。
// 通知数据服务端恒按收件人过滤（S3 self-scope）；本层只做类别/状态展示映射与命令收口。
import AdminController from "../../../../../controller";

import type { BusinessResult, Notification, NotificationKind } from "../../../../Server/core";

import Model from "./model";

import { MarkAllNotificationsRead, MarkNotificationRead, QueryNotifications } from "../apis";

/** 类别 → 徽标映射（受控组件约定：映射由使用方传入） */
export const NOTIF_KIND_META: Readonly<Record<NotificationKind, { label: string; type: "info" | "primary" | "warning" }>> = {
  audit: { label: "审批", type: "primary" },
  state: { label: "状态", type: "info" },
  account: { label: "账户", type: "warning" },
};

/** 关联对象 → 跳转目标（通知中心抽屉"查看单据"；perm 供 v-perm 显隐——无权限不显示入口） */
export const REF_ROUTES: Readonly<Record<string, { route: string; perm: string; label: string }>> = {
  po: { route: "erp-purchase-list", perm: "po:list", label: "去采购单列表" },
  so: { route: "erp-sales-list", perm: "so:list", label: "去销售单列表" },
  mo: { route: "erp-production-list", perm: "mo:list", label: "去生产订单列表" },
  wo: { route: "mes-workorder-list", perm: "wo:list", label: "去工单列表" },
  eco: { route: "plm-eco-list", perm: "eco:list", label: "去变更单列表" },
  user: { route: "sys-account-list", perm: "user:list", label: "去账户列表" },
  leave: { route: "ess-leave-list", perm: "leave:list", label: "去请假单列表" }, // D11：请假单通知跳转
  employeeAccount: { route: "sys-account-create", perm: "user:create", label: "去新建账户" }, // D12：待关联员工通知跳转
};

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Notifications = Model.Inst.Notifications;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;

  /** 请求序号（A5）：快速连点已读操作时旧响应晚到不得覆盖 */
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
    this.Loading = false;
    this.Acting = false;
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

  /** 列表查询（createdAt 倒序由 apis 固定携带） */
  async LoadNotifications(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryNotifications();
      if (seq !== this.reqSeq) return;
      if (result.code === 0) {
        this.Notifications = result.data as Notification[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 静默重查（S5 NavBar 铃铛轮询/路由切换刷新共用；A7 对齐 Shipment.Refresh）——不动 Loading 交互态，
   *  页内命令后走 MarkRead/MarkAllRead 的 reload；铃铛与通知中心共用同一单例快照（badge 自动随页内已读操作更新）。
   *  后台轮询语义：任何偶发异常静默吞掉（不设 Error/不上抛）——badge 只是提示器，轮询失败等下一拍即可，
   *  上抛会成为未处理 rejection 打断构建（H3c 实测） */
  async Refresh(): Promise<void> {
    const seq = ++this.reqSeq;
    try {
      const result = await QueryNotifications();
      if (seq !== this.reqSeq) return;
      if (result.code === 0) {
        this.Notifications = result.data as Notification[];
      }
    } catch {
      // 静默：后台轮询失败等下一拍
    }
  }

  /** 标记已读：成功后整体重查（pull 同步）；失败返回文案 */
  async MarkRead(id: string): Promise<string> {
    const error = await this.act(MarkNotificationRead(id));
    if (!error) await this.reload();
    return error;
  }

  /** 全部已读：成功后整体重查；失败返回文案 */
  async MarkAllRead(): Promise<string> {
    const error = await this.act(MarkAllNotificationsRead());
    if (!error) await this.reload();
    return error;
  }

  /** 命令收口：acting 态管理 + 业务码 → 文案 */
  private async act(promise: Promise<BusinessResult<unknown>>): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await promise;
      return this.MessageOf(result);
    } finally {
      this.Acting = false;
    }
  }

  /** 内部重查（命令成功后）：静默刷新（A7 对齐）——不动 Loading 交互态 */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Error = "";
    try {
      const result = await QueryNotifications();
      if (seq !== this.reqSeq) return;
      if (result.code === 0) {
        this.Notifications = result.data as Notification[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      void seq;
    }
  }

  /** 类别 → 中文（NOTIF_KIND_META 单一映射处） */
  KindLabelOf(kind: string): string {
    return NOTIF_KIND_META[kind as NotificationKind]?.label ?? kind;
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
