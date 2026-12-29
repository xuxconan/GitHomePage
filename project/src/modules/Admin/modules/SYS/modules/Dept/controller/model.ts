// 部门管理域 Model（MVC，D12）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Department, DeptScope, Position } from "../../../../Server/core";
import type { RoleNameRow } from "../apis";

type IModelProps = {
  departments: Department[];
  positions: Position[];
  roles: RoleNameRow[];
  /** 当前账号操作范围（deptScopes self-scope；未关联职位 hasPosition=false 只读） */
  scope: DeptScope | null;
  loading: boolean;
  acting: boolean;
  error: string;
};

type IModelExpose = {
  [K in keyof IModelProps as K extends string ? Capitalize<K> : K]: IModelProps[K];
}

class Model {
  static Inst: IModelExpose;
  static inst: IModelExpose;

  private reactive: IModelProps;

  constructor() {
    const _reactive: any = reactive({
      departments: [],
      positions: [],
      roles: [],
      scope: null,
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
