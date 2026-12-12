// 库存域 Controller（MVC，只读域，v1.2-r12）：三查询一次装载（现存量/流水/物料字典）。
import AdminController from "../../../../../controller";

import type { BusinessResult, InventoryItem, InventoryMovement, Material } from "../../../../Server/core";

import Model from "./model";

import { QueryInventoryItems, QueryMaterials, QueryMovements } from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Items = Model.Inst.Items;
  Movements = Model.Inst.Movements;
  Materials = Model.Inst.Materials;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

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

  /** 会话清理（r26 清理链，决议 22）：Model 数据态归零——登出/会话失效/切换账号时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Items = [];;
    this.Movements = [];;
    this.Materials = [];;
    this.Loading = false;;
    this.Error = "";;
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

  /** 装载全部只读数据（任一失败置错误文案，成功的部分照常展示） */
  async LoadAll(): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const [items, movements, materials] = await Promise.all([
        QueryInventoryItems(),
        QueryMovements(),
        QueryMaterials(),
      ]);
      let error = "";
      if (items.code === 0) this.Items = items.data as InventoryItem[];
      else error = this.MessageOf(items);
      if (movements.code === 0) this.Movements = movements.data as InventoryMovement[];
      else error = error || this.MessageOf(movements);
      if (materials.code === 0) this.Materials = materials.data as Material[];
      else error = error || this.MessageOf(materials);
      this.Error = error;
    } finally {
      this.Loading = false;
    }
  }

  /** 现存量 + 物料字典关联行（视图表格直接消费） */
  RowsWithMaterial(): { materialCode: string; name: string; type: string; qty: number; safetyStock: number }[] {
    return this.Items.map((item) => {
      const m = this.Materials.find((x) => x.code === item.materialCode);
      return {
        materialCode: item.materialCode,
        name: m?.name ?? item.materialCode,
        type: m?.type ?? "",
        qty: item.qty,
        safetyStock: m?.safetyStock ?? 0,
      };
    });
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
