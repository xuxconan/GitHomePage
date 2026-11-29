/*
 * 反射转发实现说明：公开成员经 Object.defineProperty 动态定义（常量只读/模型可写），
 * 类型面由类体赋值或 IModelExpose 映射提供（使用处可静态点出）；构造器内的 this 别名与 any
 * 是运行时反射的固有形态，无法静态类型化——故本文件局部关闭这两条规则。
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-this-alias */
import { reactive } from "vue";

type IModelProps = {
  username: string;
  password: string;
  phone: string;
  smsCountdown: number;
  smsCDTimer: number;
  smsCode: string;
  smsUuid: string;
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
      username: "",
      password: "",
      phone: "",
      smsCountdown: 0,
      smsCDTimer: 0,
      smsCode: "",
      smsUuid: "",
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