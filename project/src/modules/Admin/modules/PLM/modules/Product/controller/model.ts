// 产品资料域 Model（MVC，对齐 ERP/MES 域结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Bom, Material } from "../../../../Server/core";

type IModelProps = {
  boms: Bom[];
  loading: boolean;
  error: string;
  /** 物料字典（抽屉明细名称关联） */
  materials: Material[];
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
      boms: [],
      loading: false,
      error: "",
      materials: [],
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
