// 销售域 Controller（MVC，v1.2-r12）：与采购域同构——状态推进（确认/发货/取消）+ 新建编排。
// 发货为行级（so.ship {id, productCode, qty}），库存不足由服务端守卫回码（SO_SHIP_STOCK_SHORT）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Material, SalesOrder } from "../../../../Server/core";

import Model from "./model";

import {
  CancelSo,
  ConfirmSo,
  CreateSo,
  QueryMaterials,
  QuerySalesOrders,
  ShipSo,
} from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;
  Customer = Model.Inst.Customer;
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

  async LoadOrders(): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QuerySalesOrders();
      if (result.code === 0) {
        this.Orders = result.data as SalesOrder[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      this.Loading = false;
    }
  }

  async LoadMaterials(): Promise<void> {
    const result = await QueryMaterials();
    if (result.code === 0) this.Materials = result.data as Material[];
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

  async Submit(): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const result = await CreateSo({ customer: this.Customer.trim(), lines: this.Lines });
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表状态推进 ──
  async Confirm(id: string): Promise<string> {
    const result = await ConfirmSo(id);
    if (result.code !== 0) return this.MessageOf(result);
    await this.LoadOrders();
    return "";
  }

  async Cancel(id: string): Promise<string> {
    const result = await CancelSo(id);
    if (result.code !== 0) return this.MessageOf(result);
    await this.LoadOrders();
    return "";
  }

  async Ship(id: string, productCode: string, qty: number): Promise<string> {
    const result = await ShipSo(id, productCode, qty);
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
