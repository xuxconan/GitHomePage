// 操作日志 Controller（MVC，S2）：只读审计列表编排——查询 + 服务端排序收口 + 展示映射（无命令）。
// 审计语义在服务端（S1 勾点：写命令全集 + 身份事件，失败也记）；本层只做 method → 中文标签单一映射
// 与类别前缀派生（筛选键），呈现层不改业务数据。
import AdminController from "../../../../../controller";

import type { BusinessResult, OperationLog } from "../../../../Server/core";

import Model from "./model";

import { QueryOperationLogs } from "../apis";

/** 传输层方法 → 中文操作名（单一映射处；未收录方法原样展示——审计数据永不说谎） */
export const METHOD_META: Readonly<Record<string, string>> = {
  "auth.login": "登录",
  "auth.logout": "登出",
  "auth.changePassword": "修改密码",
  "po.create": "新建采购单",
  "po.update": "编辑采购单",
  "po.audit": "审核采购单",
  "po.delete": "删除采购单",
  "po.receive": "采购收货",
  "po.archive": "归档采购单",
  "so.create": "新建销售单",
  "so.update": "编辑销售单",
  "so.audit": "审核销售单",
  "so.delete": "删除销售单",
  "so.ship": "销售发货",
  "so.archive": "归档销售单",
  "mo.create": "新建生产订单",
  "mo.update": "编辑生产订单",
  "mo.audit": "审核生产订单",
  "mo.delete": "删除生产订单",
  "mo.release": "下达生产订单",
  "mo.cancel": "取消生产订单",
  "mo.archive": "归档生产订单",
  "wo.create": "新建工单",
  "wo.pick": "工单领料",
  "wo.start": "工单开工",
  "wo.report": "工单报工",
  "wo.cancel": "取消工单",
  "eco.create": "新建变更单",
  "eco.submit": "提交变更单",
  "eco.approve": "批准变更单",
  "eco.reject": "驳回变更单",
  "eco.release": "发布变更单",
  "eco.cancel": "取消变更单",
  "eq.maintain": "设备维护",
  "eq.resume": "维护恢复",
  "sys.reset": "重置演示数据",
  "user.create": "新建账户",
  "user.update": "编辑账户",
  "user.resetPassword": "重置密码",
  "user.delete": "删除账户",
  "user.revealPassword": "查看密码",
  "role.create": "新建角色",
  "role.update": "编辑角色",
  "role.delete": "删除角色",
  "role.bindPosition": "角色关联职位",
  "emp.create": "录入员工",
  "emp.update": "编辑员工",
  "emp.dismiss": "辞退员工",
  "emp.audit": "审核人事变动",
  "leave.apply": "请假申请",
  "leave.audit": "审批请假",
  "dept.create": "新建部门",
  "dept.update": "编辑部门",
  "dept.delete": "删除部门",
  "pos.create": "新建职位",
  "pos.update": "编辑职位",
  "pos.delete": "删除职位",
  "pos.bindRole": "职位关联角色",
};

/** 方法名 → 类别前缀（筛选键；点号前第一段，auth 归"身份"展示） */
export function kindOf(method: string): string {
  const prefix = method.split(".")[0] ?? method;
  return prefix === "auth" ? "身份" : prefix;
}

/** 类别筛选选项（auth 中文、其余原样前缀） */
export const KIND_OPTIONS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "采购", value: "po" },
  { label: "销售", value: "so" },
  { label: "生产", value: "mo" },
  { label: "工单", value: "wo" },
  { label: "变更", value: "eco" },
  { label: "设备", value: "eq" },
  { label: "账户", value: "user" },
  { label: "角色", value: "role" },
  { label: "员工", value: "emp" },
  { label: "请假", value: "leave" },
  { label: "部门", value: "dept" },
  { label: "职位", value: "pos" },
  { label: "系统", value: "sys" },
  { label: "身份", value: "身份" },
];

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Logs = Model.Inst.Logs;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  /** 最近一次服务端排序：进入页面默认时间倒序（审计最新在前）；排序变化重查保持（对齐 Shipment 惯例） */
  private lastSort?: { field: "at"; order: "asc" | "desc" };
  /** 请求序号（A5）：排序点击交错时旧响应晚到不得覆盖 */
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
    this.Logs = [];
    this.Loading = false;
    this.Error = "";
    this.lastSort = undefined;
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

  /** 列表查询入口：缺省时间倒序（审计最新在前）；排序变化时传显式值，取消排序回到缺省倒序 */
  async LoadLogs(sort?: { field: "at"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort ?? { field: "at", order: "desc" };
    await this.reload();
  }

  /** 内部重查：带最近排序；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryOperationLogs(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Logs = result.data as OperationLog[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 方法名 → 中文操作名（METHOD_META 单一映射处；未收录原样展示） */
  LabelOf(method: string): string {
    return METHOD_META[method] ?? method;
  }

  /** 返回码 → 结果文案（0 = 成功；失败走 ERROR_MESSAGES 统一文案，code 原样随抽屉展示） */
  CodeTextOf(code: number): string {
    if (code === 0) return "成功";
    // 审计日志的 code 是历史快照，可能是任何历史码值——索引放宽到 number，缺键兜底
    const messages = AdminController.Inst.ERROR_MESSAGES as Readonly<Record<number, string>>;
    return `${messages[code] ?? "业务失败"}（code ${code}）`;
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
