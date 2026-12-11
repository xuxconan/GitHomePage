// 生产域 Model（MVC，对齐采购/销售域结构）：单产品单数量（D6），无行项目编辑器。
import { reactive } from "vue";

import type { Material, ProductionOrder, UserName } from "../../../../Server/core";

type IModelProps = {
  orders: ProductionOrder[];
  loading: boolean;
  /** 抽屉操作进行中（v1.2-r13 验收）：审核/删除/归档等按钮统一禁点防重复请求 */
  acting: boolean;
  error: string;
  materials: Material[];
  /** 用户字典（创建人/审核人名字关联，D20） */
  users: UserName[];
  // ── 新建表单 ──
  productCode: string;
  qty: number;
  submitting: boolean;
  createError: string;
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
      orders: [],
      loading: false,
      acting: false,
      error: "",
      materials: [],
      users: [],
      productCode: "",
      qty: 1,
      submitting: false,
      createError: "",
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
