// 生产域 Controller（MVC，v1.2-r12）：下达/取消 + 新建编排。
// 下达（mo.release）需产品有 active BOM（无则服务端回 MO_NO_ACTIVE_BOM 文案）；
// in_production/completed 由 MES 工单推进，本域只读展示（D5 接管）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Material, ProductionOrder, UserName } from "../../../../Server/core";

import Model from "./model";

import {
  ArchiveMo,
  AuditMo,
  CancelMo,
  CreateMo,
  DeleteMo,
  QueryMaterials,
  QueryProductionOrders,
  QueryUsers,
  ReleaseMo,
  UpdateMo,
} from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;
  Users = Model.Inst.Users;
  ProductCode = Model.Inst.ProductCode;
  Qty = Model.Inst.Qty;
  Submitting = Model.Inst.Submitting;
  CreateError = Model.Inst.CreateError;

  /** 最近一次服务端排序（v1.2-r20）：命令后重查保持排序；私有记账不入 Model（defineProperty 转发循环跳过） */
  private lastSort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" };
  /** 请求序号（A5）：stub 波动下快速连点排序，旧响应晚到不得覆盖新排序 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "lastSort" || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  /** 会话清理（r26 清理链，决议 22）：Model 数据态归零——登出/会话失效/切换账号时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Orders = [];;
    this.Loading = false;;
    this.Acting = false;;
    this.Error = "";;
    this.Materials = [];;
    this.Users = [];;
    this.ProductCode = "";;
    this.Qty = 1;;
    this.Submitting = false;;
    this.CreateError = "";;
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序）；命令后内部重查走 reload 保持排序 */
  async LoadOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复）；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryProductionOrders(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Orders = result.data as ProductionOrder[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  async LoadMaterials(): Promise<void> {
    const result = await QueryMaterials();
    if (result.code === 0) this.Materials = result.data as Material[];
  }

  /** 用户字典（创建人/审核人名字关联，D20） */
  async LoadUsers(): Promise<void> {
    const result = await QueryUsers();
    if (result.code === 0) this.Users = result.data as UserName[];
  }

  /** id → displayName（未装载/未命中回退 id） */
  NameOf(id: string | null): string {
    if (!id) return "—";
    return this.Users.find((u) => u.id === id)?.displayName ?? id;
  }

  /** 编辑模式装载：拉单据回填表单（Create 页 query.id，D21） */
  FillFrom(id: string): boolean {
    const order = this.Orders.find((o) => o.id === id);
    if (!order) return false;
    this.ProductCode = order.productCode;
    this.Qty = order.qty;
    return true;
  }

  // ── 新建表单 ──
  ResetForm(): void {
    this.ProductCode = "";
    this.Qty = 1;
    this.CreateError = "";
  }

  ValidateForm(): string {
    if (!this.ProductCode) return "请选择成品";
    if (!(this.Qty > 0) || !Number.isInteger(this.Qty)) return "数量必须为正整数";
    return "";
  }

  /** 提交（新建/编辑二合一，D21） */
  async Submit(editId: string | null): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const result = editId ? await UpdateMo(editId, this.ProductCode, this.Qty) : await CreateMo(this.ProductCode, this.Qty);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表状态推进 ──
  /** 审核（D19/D20） */
  async Audit(id: string, pass: boolean): Promise<string> {
    this.Acting = true;
    try {
      const result = await AuditMo(id, pass);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 删除（D22 修订：软删除，pending/rejected 专用） */
  async Delete(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await DeleteMo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 归档（D22：approved/completed → archived） */
  async Archive(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await ArchiveMo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async Release(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await ReleaseMo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async Cancel(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await CancelMo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    }
  }
});

export default Controller;
