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

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Shipments = Model.Inst.Shipments;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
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

  /** 运货单列表重查（服务端排序白名单 createdAt = 发运时刻降序最有用） */
  async LoadShipments(sort?: { field: "createdAt" | "approvedAt"; order: "asc" | "desc" }): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryShipments(sort);
      if (result.code === 0) {
        this.Shipments = result.data as Shipment[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      this.Loading = false;
    }
  }

  /** 状态 → 徽标映射（受控 StatusBadge 契约：映射由使用方传入） */
  StatusMetaOf(status: string): { label: string; type: "info" | "primary" | "success" } {
    return SHIPMENT_STATUS_META[status as ShipmentStatus] ?? { label: status, type: "info" };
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
