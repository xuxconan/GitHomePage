// 数字孪生域 Model(MVC,对齐既有域结构):reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Equipment } from "../../../../Server/core";

type IModelProps = {
  /** prefab 装载/引擎初始化中(Loading 遮罩) */
  loading: boolean;
  /** 引擎不可用(WebGL 降级提示) */
  error: string;
  /** 引擎就绪(场景已可交互) */
  ready: boolean;
  /** 关注栈(节点名链,root 不入栈)——顶部面包屑展示 */
  path: string[];
  /** 设备快照(状态联动;轮询/手动刷新更新) */
  equipments: Equipment[];
}

type IModelExpose = {
  [K in keyof IModelProps as K extends string ? Capitalize<K> : K]: IModelProps[K]
}

class Model {
  static Inst: IModelExpose;
  static inst: IModelExpose;

  private reactive: IModelProps;

  constructor() {
    const _reactive: any = reactive({
      loading: false,
      error: "",
      ready: false,
      path: [],
      equipments: [],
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
