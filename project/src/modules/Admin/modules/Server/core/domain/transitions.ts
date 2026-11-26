// 转移表白名单——领域文档 §3 的纯数据化（架构文档 §4.3）：
// I3/I12 由总线查表结构性保证，非法组合根本不在表里。
// 计数口径：白名单 28 行 + 自动转移 2 条；领域文档的"双目标行"（receive/ship 的部分与收满）
// 拆为两条规则；"非法"行与 ECO"长期挂起"不是规则，不进表。
import type { CommandType } from "../dtos";

export type EntityName = "po" | "so" | "mo" | "wo" | "eco" | "eq";

/** 引擎内部事件：由工单命令在同一事务内触发（occupy/release），不经权限校验（领域文档 §3.8） */
export type EngineEvent = "eq.occupy" | "eq.release";

export interface TransitionRule {
  entity: EntityName;
  from: readonly string[]; // 空数组表示"无"（仅 wo.create 使用）
  event: CommandType | EngineEvent;
  target: string;
}

export const TRANSITIONS: readonly TransitionRule[] = [
  // ── 采购单（5）──
  { entity: "po", from: ["draft"], event: "po.confirm", target: "confirmed" },
  { entity: "po", from: ["draft"], event: "po.cancel", target: "cancelled" },
  { entity: "po", from: ["confirmed"], event: "po.receive", target: "confirmed" }, // 部分收货
  { entity: "po", from: ["confirmed"], event: "po.receive", target: "completed" }, // 全部收满（引擎自动判定）
  { entity: "po", from: ["confirmed"], event: "po.cancel", target: "cancelled" },
  // ── 销售单（5）──
  { entity: "so", from: ["draft"], event: "so.confirm", target: "confirmed" },
  { entity: "so", from: ["draft"], event: "so.cancel", target: "cancelled" },
  { entity: "so", from: ["confirmed"], event: "so.ship", target: "confirmed" }, // 部分发货
  { entity: "so", from: ["confirmed"], event: "so.ship", target: "completed" }, // 全部发满（引擎自动判定）
  { entity: "so", from: ["confirmed"], event: "so.cancel", target: "cancelled" },
  // ── 生产订单（2 条用户事件；另有 2 条自动转移见 AUTO_TRANSITIONS）──
  { entity: "mo", from: ["draft"], event: "mo.release", target: "released" },
  {
    entity: "mo",
    from: ["draft", "released", "in_production"],
    event: "mo.cancel",
    target: "cancelled", // 守卫：无活动工单（级联取消不做，须先逐一取消工单）
  },
  // ── 工单（7，create 单列行：from 为空表示"无"）──
  { entity: "wo", from: [], event: "wo.create", target: "created" },
  { entity: "wo", from: ["created"], event: "wo.pick", target: "picked" },
  { entity: "wo", from: ["created"], event: "wo.cancel", target: "cancelled" },
  { entity: "wo", from: ["picked"], event: "wo.start", target: "in_progress" },
  { entity: "wo", from: ["picked"], event: "wo.cancel", target: "cancelled" },
  { entity: "wo", from: ["in_progress"], event: "wo.report", target: "completed" },
  { entity: "wo", from: ["in_progress"], event: "wo.cancel", target: "cancelled" },
  // ── 设备（4；occupied → maintain 非法故不在表，须先完成/取消工单）──
  { entity: "eq", from: ["idle"], event: "eq.occupy", target: "occupied" }, // 引擎（工单 start）
  { entity: "eq", from: ["occupied"], event: "eq.release", target: "idle" }, // 引擎（工单 report/cancel）
  { entity: "eq", from: ["idle"], event: "eq.maintain", target: "maintenance" },
  { entity: "eq", from: ["maintenance"], event: "eq.resume", target: "idle" },
  // ── 变更单（5）──
  { entity: "eco", from: ["draft"], event: "eco.submit", target: "submitted" },
  { entity: "eco", from: ["draft"], event: "eco.cancel", target: "cancelled" },
  { entity: "eco", from: ["submitted"], event: "eco.approve", target: "approved" },
  { entity: "eco", from: ["submitted"], event: "eco.reject", target: "rejected" },
  { entity: "eco", from: ["approved"], event: "eco.release", target: "released" },
];

export type AutoTrigger = "wo.start" | "wo.report" | "wo.cancel";
export type AutoCondition =
  | "any_work_order_in_progress" // MO：released → in_production（首个工单开工）
  | "production_completed_no_active_work_order"; // MO：in_production → completed（合格入库 ≥ qty 且无活动工单，I8）

export interface AutoTransitionRule {
  entity: EntityName;
  from: readonly string[];
  target: string;
  /** 触发检查的工单事件（领域文档 §3.3：start/report/cancel 事务尾部检查） */
  triggers: readonly AutoTrigger[];
  when: AutoCondition;
}

export const AUTO_TRANSITIONS: readonly AutoTransitionRule[] = [
  {
    entity: "mo",
    from: ["released"],
    target: "in_production",
    triggers: ["wo.start", "wo.report", "wo.cancel"],
    when: "any_work_order_in_progress",
  },
  {
    entity: "mo",
    from: ["in_production"],
    target: "completed",
    triggers: ["wo.start", "wo.report", "wo.cancel"],
    when: "production_completed_no_active_work_order",
  },
];
