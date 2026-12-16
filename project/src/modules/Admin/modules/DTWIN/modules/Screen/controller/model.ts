// 数字孪生域 Model(MVC v2,对齐既有域结构):reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Equipment } from "../../../../Server/core";

/** 鼠标位置(UI 跟随组件消费) */
export interface MousePos {
  x: number;
  y: number;
}

/** 悬停标签(showLabel) */
export interface LabelState {
  text: string;
}

/** 设备信息卡(showEquipmentBasic / showEquipmentInfo) */
export interface EquipmentCardState {
  x: number;
  y: number;
  name: string;
  displayName: string;
  status: string;
  /** 详情卡专属:当前工单与生产进度(无工单为 null) */
  workOrderText: string | null;
  productText: string | null;
  progressText: string | null;
}

/** 左侧信息面板(showMaterialInventoryInfo / showProductInventoryInfo / showEmployeeDormitoryInfo) */
export interface LeftPanelState {
  kind: "material" | "product" | "dormitory";
  title: string;
  rows: { name: string; qty: number }[];
  /** 仓库/宿舍容纳上限(领域无此概念,演示常量——将来领域扩展后由接口提供) */
  capacity: number;
}

type IModelProps = {
  /** prefab 装载/引擎初始化中(Loading 遮罩) */
  loading: boolean;
  /** 引擎不可用(WebGL 降级提示) */
  error: string;
  /** 引擎就绪(场景已可交互) */
  ready: boolean;
  /** 关注链(配置组 node_name,root 不入)——顶部面包屑展示 */
  path: string[];
  /** 设备快照(状态联动;轮询/手动刷新更新) */
  equipments: Equipment[];
  /** 实时鼠标位置(信息组件跟随) */
  mousePos: MousePos;
  /** 悬停标签(showLabel;null = 不显示) */
  label: LabelState | null;
  /** 设备简单信息卡(hover;null = 不显示) */
  equipmentBasic: EquipmentCardState | null;
  /** 设备详情卡(click;null = 不显示) */
  equipmentInfo: EquipmentCardState | null;
  /** 左侧信息面板(仓库/宿舍;null = 不显示) */
  leftPanel: LeftPanelState | null;
}

/**
 * 信息组件的直连响应式状态(绕过 controller 代理链):
 * 引擎回调(showLabel/showXxxInfo)高频更新且组件强耦合本模块——直接消费 reactive 单例,
 * 不经 props 传递(工程务实:defineProperty 代理链上的响应式传播存在未定断裂,直连保证生效)。
 */
export const ScreenUi = reactive({
  mousePos: { x: 0, y: 0 } as MousePos,
  label: null as LabelState | null,
  equipmentBasic: null as EquipmentCardState | null,
  equipmentInfo: null as EquipmentCardState | null,
  leftPanel: null as LeftPanelState | null,
});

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
      mousePos: { x: 0, y: 0 },
      label: null,
      equipmentBasic: null,
      equipmentInfo: null,
      leftPanel: null,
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
