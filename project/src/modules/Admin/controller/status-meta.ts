// 前端展示层状态字典收口（D2-2 收敛）：状态 → 中文文案 + 徽标语义色，映射只此一处。
// 徽标映射由使用方传给受控 StatusBadge；语义色与主题无关（语义色 = 组件 BadgeType）。
// PO/SO 两枚举同构（pending/approved/rejected/completed/archived 成员与文案完全一致），共用一份防漂移。
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

/** 采购单/销售单五态共用徽标映射 */
export const ORDER_STATUS_META: Readonly<Record<string, BadgeMeta>> = {
  pending: { label: "待审核", type: "info" },
  approved: { label: "已审核", type: "primary" },
  rejected: { label: "未通过", type: "danger" },
  completed: { label: "已完成", type: "success" },
  archived: { label: "已归档", type: "info" },
};

/** 工作状态（领域 v2.9/D43；D10 扩展；D11 修订）：on_duty 在岗 / leave 请假（请假系统驱动）/ resigned 已离职（辞退审批通过后的归档态） */
export const WORK_STATUS_META: Readonly<Record<string, BadgeMeta>> = {
  on_duty: { label: "在岗", type: "success" },
  leave: { label: "请假", type: "warning" },
  resigned: { label: "已离职", type: "danger" },
};
