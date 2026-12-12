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
  /** 记住用户名和手机号（v1.2-r19）：读取到有效缓存时自动勾选；登录成功按勾选决定加密存/删 */
  remember: boolean;
  /** 服务端按权限过滤后的菜单树（动态路由数据源，登出/失效时清空） */
  menus: MenuNode[];
  /** 动态路由是否已注册（守卫据此决定拉取菜单并重放导航） */
  routesLoaded: boolean;
  /** 当前用户权限字符串（v-perm 显隐依据；超管含 "*"；登录成功/刷新恢复时装载，登出清空） */
  permissions: string[];
  /** 会话用户昵称（r26 决议 23：NavBar 用户菜单显示名；登录成功/刷新恢复时装载，登出/失效清空）——
   *  必须走响应式 Model 而非 CurrentUser()（读 localStorage 非响应式，computed 首次求值后不重算 → 切换账号昵称残留） */
  displayName: string;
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
      remember: false,
      menus: [],
      routesLoaded: false,
      permissions: [],
      displayName: "",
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