// 消息通知域 Model（MVC，对齐 Shipment 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Notification } from "../../../../Server/core";

type IModelProps = {
  /** 我的通知列表（服务端 self-scope 快照，进入页面/命令后整体重查） */
  notifications: Notification[];
  /** 列表查询加载态 */
  loading: boolean;
  /** 已读操作进行中（标已读/全部已读按钮禁点） */
  acting: boolean;
  /** 列表查询/命令错误文案（业务码 → ERROR_MESSAGES，C14） */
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
      loading: false,
      acting: false,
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
