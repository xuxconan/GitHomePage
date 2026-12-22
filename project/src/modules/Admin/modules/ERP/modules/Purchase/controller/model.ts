// 采购域 Model（MVC，对齐 Login 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Material, PurchaseOrder, Supplier, UserName } from "../../../../Server/core";

/** 新建页行项目草稿 */
export interface PoLineDraft {
  materialCode: string;
  qty: number;
}

type IModelProps = {
  /** 列表页数据（服务端快照，命令成功后整体重查） */
  orders: PurchaseOrder[];
  /** 列表查询加载态 */
  loading: boolean;
  /** 抽屉操作进行中（v1.2-r13 验收）：审核/删除/归档等按钮统一禁点防重复请求 */
  acting: boolean;
  /** 列表查询/命令错误文案（业务码 → ERROR_MESSAGES，C14） */
  error: string;
  /** 物料字典（新建页下拉） */
  materials: Material[];
  /** 供应商字典（新建页供应商下拉，2026-12-22）：只读种子数据 */
  suppliers: Supplier[];
  /** 用户字典（列表创建人/审核人名字关联，D20） */
  users: UserName[];
  // ── 新建表单 ──
  supplier: string;
  lines: PoLineDraft[];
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
      suppliers: [],
      users: [],
      supplier: "",
      lines: [],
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
