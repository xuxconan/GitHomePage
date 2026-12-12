// 权限目录域 Model（MVC，对齐 ERP/MES/PLM 域结构）：reactive 状态 + defineProperty 按大写键暴露。
// 权限查询页只读：状态 = 权限目录 + 筛选态（类别 / 所属系统），无命令、无表单态。
import { reactive } from "vue";

import type { PermissionDef } from "../../../../Server/core";

type IModelProps = {
  /** 权限目录扁平数组（query.list("permissions")，顺序即树的先序） */
  permissions: PermissionDef[];
  /** 查询加载态 */
  loading: boolean;
  /** 查询错误文案（业务码 → ERROR_MESSAGES，C14） */
  error: string;
  /** 筛选态：类别（menu / page / api；"" = 全部） */
  filterKind: string;
  /** 筛选态：所属系统（系统菜单点编码；"" = 全部） */
  filterSystem: string;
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
      permissions: [],
      loading: false,
      error: "",
      filterKind: "",
      filterSystem: "",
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
