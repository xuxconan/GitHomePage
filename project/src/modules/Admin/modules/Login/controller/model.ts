import { reactive } from "vue";
import type { MenuNode } from "../../Server/core";

type IModelProps = {
  username: string;
  password: string;
  phone: string;
  smsCountdown: number;
  smsCDTimer: number;
  smsCode: string;
  smsUuid: string;
  /** 服务端按权限过滤后的菜单树（动态路由数据源，登出/失效时清空） */
  menus: MenuNode[];
  /** 动态路由是否已注册（守卫据此决定拉取菜单并重放导航） */
  routesLoaded: boolean;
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
      menus: [],
      routesLoaded: false,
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