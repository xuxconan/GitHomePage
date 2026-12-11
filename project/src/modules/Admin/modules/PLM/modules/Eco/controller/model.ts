// 变更域 Model（MVC，对齐 ERP/MES 域结构）：reactive 状态 + defineProperty 按大写键暴露。
// 列表 / 新建两页共用本 Model（同 MES Workorder 多页共用模式）。
import { reactive } from "vue";

import type { Bom, Eco, Material, UserName } from "../../../../Server/core";

/** 新建页行项目草稿（变更后完整明细，非增量 diff） */
export interface EcoLineDraft {
  materialCode: string;
  qty: number;
}

type IModelProps = {
  ecos: Eco[];
  loading: boolean;
  /** 抽屉/弹窗操作进行中（v1.2-r13 验收）：提交/批准/驳回/发布/取消按钮统一禁点防重复请求 */
  acting: boolean;
  error: string;
  /** 引用字典：物料（成品/原料下拉 + 明细名称关联）/ BOM（基线对照① + 发布预览版本号②）/ 用户（创建人名字） */
  materials: Material[];
  boms: Bom[];
  users: UserName[];
  // ── 新建表单 ──
  productCode: string;
  lines: EcoLineDraft[];
  reason: string;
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
      ecos: [],
      loading: false,
      acting: false,
      error: "",
      materials: [],
      boms: [],
      users: [],
      productCode: "",
      lines: [],
      reason: "",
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
