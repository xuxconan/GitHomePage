// 工单域 Model（MVC，对齐 ERP 域结构）：reactive 状态 + defineProperty 按大写键暴露。
// 列表 / 新建 / 执行三页共用本 Model（同 ERP 域 List/Create 共用模式）。
import { reactive } from "vue";

import type { Bom, Equipment, InventoryItem, InventoryMovement, ProductionOrder, UserName, WorkOrder } from "../../../../Server/core";

type IModelProps = {
  orders: WorkOrder[];
  loading: boolean;
  /** 工作台/抽屉操作进行中：领料/开工/报工/取消按钮统一禁点防重复请求 */
  acting: boolean;
  error: string;
  /** 引用字典：MO（配额计算/执行页所属单）/ BOM（需料对照）/ 库存（现库存）/ 用户（创建人名字）/ 设备（执行页统计）/ 流水（工单材料台账，D26） */
  productionOrders: ProductionOrder[];
  boms: Bom[];
  inventoryItems: InventoryItem[];
  users: UserName[];
  equipments: Equipment[];
  movements: InventoryMovement[];
  // ── 执行页（工作台）──
  /** 选中工单 id（选中 = 视图态；命令后从重查快照按 id 取最新） */
  selectedId: string;
  // ── 新建表单 ──
  createMoId: string;
  createQty: number;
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
      productionOrders: [],
      boms: [],
      inventoryItems: [],
      users: [],
      equipments: [],
      movements: [],
      selectedId: "",
      createMoId: "",
      createQty: 0,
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
