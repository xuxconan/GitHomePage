// 交易监控域 Model（MVC，对齐 Shipment 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type {
  Equipment,
  InventoryItem,
  Material,
  ProductionOrder,
  PurchaseOrder,
  SalesOrder,
  Shipment,
  WorkOrder,
} from "../../../../Server/core";

type IModelProps = {
  /** 采购单快照（进入页面/手动刷新时整体重查） */
  pos: PurchaseOrder[];
  /** 销售单快照 */
  sos: SalesOrder[];
  /** 生产订单快照 */
  mos: ProductionOrder[];
  /** 工单快照 */
  wos: WorkOrder[];
  /** 运货单快照 */
  shipments: Shipment[];
  /** 设备快照 */
  equipments: Equipment[];
  /** 库存快照 */
  inventoryItems: InventoryItem[];
  /** 物料主数据快照 */
  materials: Material[];
  /** 聚合查询加载态（任一资源在途即 true） */
  loading: boolean;
  /** 聚合查询错误文案（首个失败资源） */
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
      pos: [],
      sos: [],
      mos: [],
      wos: [],
      shipments: [],
      equipments: [],
      inventoryItems: [],
      materials: [],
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
      descriptor.get = () => {
        return _reactive[key];
      };
      descriptor.set = (val) => {
        _reactive[key] = val;
      };
      Object.defineProperty(self, exposeKey, descriptor);
    });
  }
}

Object.defineProperties(Model, {
  Inst: {
    get() {
      if (Model.inst) return Model.inst;
      Model.inst = new Model() as any;
      return Model.inst;
    },
  },
});

export default Model;
