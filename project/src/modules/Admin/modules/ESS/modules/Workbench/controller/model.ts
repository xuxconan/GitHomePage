// 工作台域 Model（MVC，对齐 Txmon 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type {
  Notification,
  ProductionOrder,
  PurchaseOrder,
  SalesOrder,
  UserName,
  WorkOrder,
} from "../../../../Server/core";

type IModelProps = {
  /** 我的通知快照（未读数派生） */
  notifications: Notification[];
  /** 采购单快照 */
  pos: PurchaseOrder[];
  /** 销售单快照 */
  sos: SalesOrder[];
  /** 生产订单快照 */
  mos: ProductionOrder[];
  /** 工单快照 */
  wos: WorkOrder[];
  /** 用户名字典（待办创建人翻名） */
  names: UserName[];
  /** 聚合查询加载态 */
  loading: boolean;
  /** 聚合查询错误文案 */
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
      notifications: [],
      pos: [],
      sos: [],
      mos: [],
      wos: [],
      names: [],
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
