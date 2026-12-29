// 数字孪生域 Model(MVC v2.1):**reactive 单例直暴露**——controller 直接读写、组件直接 import 消费。
// v2.0 的 defineProperty 代理链(Model 实例 exposeKey 转发)存在未定断裂:
// 运行期对部分字段(Path/MousePos/Label/Error)的更新不触发 Screen 重渲染(Loading/Ready 正常,规律不明),
// 信息组件已先行直连 ScreenUi 验证可靠——本版统一全部状态走同一 reactive 单例,代理链废弃。
import { reactive } from "vue";

import type { Equipment } from "../../../../Server/core";

/** 鼠标位置(UI 跟随组件消费) */
export interface MousePos {
  x: number;
  y: number;
}

/** 悬停标签(showLabel;文本支持 \n 多行) */
export interface LabelState {
  text: string;
}

/** 材料详情卡(showMaterialInfo;页面左侧固定——情况窗口右侧,v4 详情改版不再跟随鼠标;
 *  price null = 实例槽未命中数据的兜底形态,只显示名称) */
export interface MaterialDetailState {
  name: string;
  price: number | null;
}

/** 成品详情卡(showProductInfo;页面左侧固定,price null = 兜底只显示名称) */
export interface ProductDetailState {
  name: string;
  price: number | null;
}

/** 雇员详情卡(showEmployeeInfo;页面左侧固定,v2.9/D43 起带工号) */
export interface EmployeeDetailState {
  name: string;
  employeeNo: string;
  deptName: string; // H2:部门翻名（待分配档案 → 待分配）
  positionName: string; // H2:职位翻名（待分配档案 → —）
  genderAge: string; // H2:"男 · 32 岁"
  education: string; // H2:学历
  workStatusText: string; // D11:在岗/请假/已离职
}

/** 设备信息卡(showEquipmentBasic 简卡 / showEquipmentInfo 详情卡;跟随坐标由组件取 mousePos) */
export interface EquipmentCardState {
  name: string;
  displayName: string;
  status: string;
  /** 详情卡专属:当前工单与生产进度(无工单为 null) */
  workOrderText: string | null;
  productText: string | null;
  progressText: string | null;
}

/** 左侧信息面板(showMaterialInventoryInfo / showProductInventoryInfo / showEmployeeDormitoryInfo)。
 *  rows.qty 为仓库行的数量;宿舍层(v2.9/D43)不显示数量(人不可能有多个)——行带 status(工作状态
 *  原始枚举 on_duty/rest,由组件映射中文) */
export interface LeftPanelState {
  kind: "material" | "product" | "dormitory";
  title: string;
  rows: { name: string; qty: number; status?: string }[];
  /** 仓库/宿舍容纳上限(领域无此概念,演示常量——将来领域扩展后由接口提供) */
  capacity: number;
}

/** 页面主状态单例(reactive 直暴露) */
export const ModelState = reactive({
  /** prefab 装载/引擎初始化中(Loading 遮罩,菊花) */
  loading: false,
  /** 引擎不可用(WebGL 降级提示)或装载失败 */
  error: "",
  /** 引擎就绪(场景已可交互) */
  ready: false,
  /** 关注链(配置组 layer_name,root 不入)——顶部面包屑展示 */
  path: [] as string[],
  /** 设备快照(状态联动;轮询/手动刷新更新) */
  equipments: [] as Equipment[],
  /** 实时鼠标位置(信息组件跟随) */
  mousePos: { x: 0, y: 0 } as MousePos,
  /** 悬停标签(showLabel;null = 不显示) */
  label: null as LabelState | null,
  /** 材料详情卡(材料仓库层点击;null = 不显示) */
  materialDetail: null as MaterialDetailState | null,
  /** 成品详情卡(成品仓库层点击;null = 不显示) */
  productDetail: null as ProductDetailState | null,
  /** 雇员详情卡(宿舍层点击;null = 不显示) */
  employeeDetail: null as EmployeeDetailState | null,
  /** 设备简单信息卡(hover;null = 不显示) */
  equipmentBasic: null as EquipmentCardState | null,
  /** 设备详情卡(click;null = 不显示) */
  equipmentInfo: null as EquipmentCardState | null,
  /** 左侧信息面板(仓库/宿舍;null = 不显示) */
  leftPanel: null as LeftPanelState | null,
});
