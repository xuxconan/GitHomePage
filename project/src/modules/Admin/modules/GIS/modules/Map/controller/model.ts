// GIS 物流地图 Model（MVC，对齐 Purchase 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { PurchaseOrder, Shipment, Supplier } from "../../../../Server/core";

type IModelProps = {
  /** 供应商字典（发货点坐标，服务端快照查询） */
  suppliers: Supplier[];
  /** 采购单列表（待审核计划线数据源，服务端快照） */
  orders: PurchaseOrder[];
  /** 运货单快照（G4b 动画数据源，视图层每秒重查） */
  shipments: Shipment[];
  /** 数据加载态 */
  loading: boolean;
  /** 查询错误文案（业务码 → ERROR_MESSAGES，C14） */
  error: string;
}

type IModelExpose = {
  [K in keyof IModelProps as K extends string ? Capitalize<K> : K]: IModelProps[K];
}

class Model {
  static Inst: IModelExpose;
  static inst: IModelExpose;

  private reactive: IModelProps;

  constructor() {
    const _reactive: any = reactive({
      suppliers: [],
      orders: [],
      shipments: [],
      loading: false,
      error: "",
    });
    this.reactive = _reactive;

    const self: any = this;
    Object.getOwnPropertyNames(_reactive).forEach((key) => {
      if (!key) return;
      const exposeKey = key[0].toLocaleUpperCase() + key.slice(1);
      if (exposeKey === key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return _reactive[key]; };
      descriptor.set = (val) => { _reactive[key] = val; }
      Object.defineProperty(self, exposeKey, descriptor)
    });
  }
}

Object.defineProperties(Model, {
  Inst: {
    get() {
      if (Model.inst) return Model.inst;
      Model.inst = new Model() as any;
      return Model.inst;
    }
  }
});

export default Model;
