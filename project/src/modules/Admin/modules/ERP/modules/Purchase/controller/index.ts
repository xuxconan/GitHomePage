// 采购域 Controller（MVC，v1.2-r12）：状态读写编排 + 命令动作，业务码 → 文案收口在此。
// 错误提示词一律读 ERROR_MESSAGES（服务端只回码，C14）；命令成功后整体重查列表（本地不改行数据）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Material, PurchaseOrder, Supplier, UserName } from "../../../../Server/core";


import Model from "./model";

import {
  ArchivePo,
  AuditPo,
  CreatePo,
  DeletePo,
  QueryMaterials,
  QueryPurchaseOrders,
  QuerySuppliers,
  QueryUsers,
  ReceivePo,
  UpdatePo,
} from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;
  Suppliers = Model.Inst.Suppliers;
  Users = Model.Inst.Users;
  Supplier = Model.Inst.Supplier;
  Lines = Model.Inst.Lines;
  Submitting = Model.Inst.Submitting;
  CreateError = Model.Inst.CreateError;

  /** 最近一次服务端排序（v1.2-r20）：命令后重查保持排序；私有记账不入 Model（defineProperty 转发循环跳过） */
  private lastSort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" };
  /** 请求序号（A5）：stub 波动 200~1500ms 下快速连点排序，旧响应晚到不得覆盖新排序/误关 Loading */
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
    this.Suppliers = [];;
    this.Users = [];;
    this.Supplier = "";;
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序）；命令后内部重查走 reload 保持排序 */
  async LoadOrders(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复）；过期响应丢弃（A5 乱序竞态） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryPurchaseOrders(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新的请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Orders = result.data as PurchaseOrder[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false; // 仅最新请求有权收尾，避免关掉在途新请求的 Loading
    }
  }

  /** 物料字典（新建页下拉） */
  async LoadMaterials(): Promise<void> {
    const result = await QueryMaterials();
    if (result.code === 0) this.Materials = result.data as Material[];
  }

  /** 供应商字典（新建页供应商下拉，2026-12-22）：只读种子数据 */
  async LoadSuppliers(): Promise<void> {
    const result = await QuerySuppliers();
    if (result.code === 0) this.Suppliers = result.data as Supplier[];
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
    this.Supplier = order.supplier;
    this.Lines = order.lines.map((l) => ({ materialCode: l.materialCode, qty: l.qty }));
    return true;
  }

  // ── 新建表单 ──
  ResetForm(): void {
    this.Supplier = "";
    this.Lines = [];
    this.CreateError = "";
  }

  AddLine(): void {
    this.Lines = [...this.Lines, { materialCode: "", qty: 1 }];
  }

  RemoveLine(index: number): void {
    this.Lines = this.Lines.filter((_, i) => i !== index);
  }

  /** 提交前客户端校验（服务端校验为最终防线）；返回错误文案，"" = 通过 */
  ValidateForm(): string {
    if (this.Supplier.trim() === "") return "请选择供应商";
    if (this.Lines.length === 0) return "请至少添加一行物料";
    const seen = new Set<string>();
    for (const line of this.Lines) {
      if (!line.materialCode) return "行项目请选择物料";
      if (!(line.qty > 0) || !Number.isInteger(line.qty)) return "行项目数量必须为正整数";
      if (seen.has(line.materialCode)) return "同一物料请合并为一行";
      seen.add(line.materialCode);
    }
    return "";
  }

  /** 提交（新建/编辑二合一，D21）：有 editId 走 po.update，无则 po.create；成功返回 { id } */
  async Submit(editId: string | null): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const args = { supplier: this.Supplier.trim(), lines: this.Lines };
      const result = editId ? await UpdatePo(editId, args) : await CreatePo(args);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表状态推进（成功后整体重查，返回错误文案供视图 Toast） ──
  /** 审核（D19/D20）：pass=true 通过（落成交价+审核人）/ false 驳回（记审核人） */
  async Audit(id: string, pass: boolean): Promise<string> {
    this.Acting = true;
    try {
      const result = await AuditPo(id, pass);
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
      const result = await DeletePo(id);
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
      const result = await ArchivePo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async Receive(id: string, materialCode: string, qty: number): Promise<string> {
    const result = await ReceivePo(id, materialCode, qty);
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
