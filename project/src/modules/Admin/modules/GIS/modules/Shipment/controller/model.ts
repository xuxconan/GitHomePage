// 运货单域 Model（MVC，对齐 Purchase 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Shipment } from "../../../../Server/core";

type IModelProps = {
  /** 运货单列表（服务端快照，进入页面/手动刷新/轮询时整体重查） */
  shipments: Shipment[];
  /** 列表查询加载态 */
  loading: boolean;
  /** 列表查询错误文案（业务码 → ERROR_MESSAGES，C14） */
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
