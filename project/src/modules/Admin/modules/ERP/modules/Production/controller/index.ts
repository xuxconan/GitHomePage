// 生产域 Controller（MVC，v1.2-r12）：下达/取消 + 新建编排。
// 下达（mo.release）需产品有 active BOM（无则服务端回 MO_NO_ACTIVE_BOM 文案）；
// in_production/completed 由 MES 工单推进，本域只读展示（D5 接管）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Material, ProductionOrder } from "../../../../Server/core";

import Model from "./model";

import { CancelMo, CreateMo, QueryMaterials, QueryProductionOrders, ReleaseMo } from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;
  ProductCode = Model.Inst.ProductCode;
  Qty = Model.Inst.Qty;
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
      const result = await QueryProductionOrders();
      if (result.code === 0) {
        this.Orders = result.data as ProductionOrder[];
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
    this.ProductCode = "";
    this.Qty = 1;
    this.CreateError = "";
  }

  ValidateForm(): string {
    if (!this.ProductCode) return "请选择成品";
    if (!(this.Qty > 0) || !Number.isInteger(this.Qty)) return "数量必须为正整数";
    return "";
  }

  async Submit(): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const result = await CreateMo(this.ProductCode, this.Qty);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表状态推进 ──
  async Release(id: string): Promise<string> {
    const result = await ReleaseMo(id);
    if (result.code !== 0) return this.MessageOf(result);
    await this.LoadOrders();
    return "";
  }

  async Cancel(id: string): Promise<string> {
    const result = await CancelMo(id);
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
