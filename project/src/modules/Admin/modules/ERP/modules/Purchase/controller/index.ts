// 采购域 Controller（MVC，v1.2-r12）：状态读写编排 + 命令动作，业务码 → 文案收口在此。
// 错误提示词一律读 ERROR_MESSAGES（服务端只回码，C14）；命令成功后整体重查列表（本地不改行数据）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Material, PurchaseOrder } from "../../../../Server/core";


import Model from "./model";

import {
  CancelPo,
  ConfirmPo,
  CreatePo,
  QueryMaterials,
  QueryPurchaseOrders,
  ReceivePo,
} from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;
  Supplier = Model.Inst.Supplier;
  Lines = Model.Inst.Lines;
  Submitting = Model.Inst.Submitting;
  CreateError = Model.Inst.CreateError;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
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

  /** 列表查询：整体替换快照；失败置错误文案（保留旧数据展示） */
  async LoadOrders(): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryPurchaseOrders();
      if (result.code === 0) {
        this.Orders = result.data as PurchaseOrder[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      this.Loading = false;
    }
  }

  /** 物料字典（新建页下拉） */
  async LoadMaterials(): Promise<void> {
    const result = await QueryMaterials();
    if (result.code === 0) this.Materials = result.data as Material[];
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
    if (this.Supplier.trim() === "") return "请输入供应商";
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

  /** 提交创建：成功返回 { id }，失败返回错误文案（视图据此 Toast/展示） */
  async Submit(): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const result = await CreatePo({ supplier: this.Supplier.trim(), lines: this.Lines });
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表状态推进（成功后整体重查，返回错误文案供视图 Toast） ──
  async Confirm(id: string): Promise<string> {
    const result = await ConfirmPo(id);
    if (result.code !== 0) return this.MessageOf(result);
    await this.LoadOrders();
    return "";
  }

  async Cancel(id: string): Promise<string> {
    const result = await CancelPo(id);
    if (result.code !== 0) return this.MessageOf(result);
    await this.LoadOrders();
    return "";
  }

  async Receive(id: string, materialCode: string, qty: number): Promise<string> {
    const result = await ReceivePo(id, materialCode, qty);
    if (result.code !== 0) return this.MessageOf(result);
    await this.LoadOrders();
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
