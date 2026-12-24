// 销售域 Controller（MVC，v1.2-r13 审核流）：与采购域同构——状态推进（审核/发货/编辑/删除/归档）+ 新建编排。
// 发货为行级（so.ship {id, productCode, qty}），库存不足由服务端守卫回码（SO_SHIP_STOCK_SHORT）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Material, SalesOrder, UserName } from "../../../../Server/core";

import Model from "./model";

import {
  ArchiveSo,
  AuditSo,
  CreateSo,
  DeleteSo,
  QueryMaterials,
  QuerySalesOrders,
  QueryUsers,
  ShipSo,
  UpdateSo,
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
  Customer = Model.Inst.Customer;
  Lines = Model.Inst.Lines;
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
    this.Customer = "";;
    this.Lines = [];;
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序，取消排序场景）；命令后内部重查走 reload 保持排序 */
  async LoadOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复：原无参重查丢失排序致 UI 指示与数据不符）；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QuerySalesOrders(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Orders = result.data as SalesOrder[];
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
    this.Customer = order.customer;
    this.Lines = order.lines.map((l) => ({ productCode: l.productCode, qty: l.qty }));
    return true;
  }

  // ── 新建表单 ──
  ResetForm(): void {
    this.Customer = "";
    this.Lines = [];
    this.CreateError = "";
  }

  AddLine(): void {
    this.Lines = [...this.Lines, { productCode: "", qty: 1 }];
  }

  RemoveLine(index: number): void {
    this.Lines = this.Lines.filter((_, i) => i !== index);
  }

  ValidateForm(): string {
    if (this.Customer.trim() === "") return "请输入客户";
    if (this.Lines.length === 0) return "请至少添加一行成品";
    const seen = new Set<string>();
    for (const line of this.Lines) {
      if (!line.productCode) return "行项目请选择成品";
      if (!(line.qty > 0) || !Number.isInteger(line.qty)) return "行项目数量必须为正整数";
      if (seen.has(line.productCode)) return "同一成品请合并为一行";
      seen.add(line.productCode);
    }
    return "";
  }

  /** 提交（新建/编辑二合一，D21） */
  async Submit(editId: string | null): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const args = { customer: this.Customer.trim(), lines: this.Lines };
      const result = editId ? await UpdateSo(editId, args) : await CreateSo(args);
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
      const result = await AuditSo(id, pass);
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
      const result = await DeleteSo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 归档（D22） */
  async Archive(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await ArchiveSo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async Ship(id: string, productCode: string, qty: number): Promise<string> {
    const result = await ShipSo(id, productCode, qty);
    if (result.code !== 0) return this.MessageOf(result);
    await this.reload();
    return "";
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
