// 通知服务（S3，ESS 配套）：站内通知的派生与自助管理——架构文档 §4.9。
// 设计要点：
// ① **规则表数据驱动**（同 TRANSITIONS/COMMAND_PERMISSION 风格）：NOTIFICATION_RULES 按 CommandType
//    声明"哪条命令成功后给谁发什么通知"——挂 transport 后置勾点（写命令成功后、W1 锁内、与命令同盘原子），
//    engine 命令面零感知；规则返回 null = 该次不产生通知。
// ② **只投递直接相关人**：v1 规则集全部投单据创建人（审批结果/状态变更）或目标账户（密码重置）；
//    操作者 = 收件人时跳过（不自我通知）。
// ③ **title 文案派生时一次成型**（快照）：读命令执行后的单据状态组织文案，不随单据后续状态漂移。
// ④ **notif.markRead / notif.markAllRead 免权限点、需登录态**（self-scope，沿 auth.changePassword 先例）：
//    服务端守卫"只许操作自己收件的通知"——他人通知视同不存在（NOT_FOUND，不泄露存在性）；
//    两命令在 transport isWrite 集合内（W1 落盘）。刻意不入 S1 审计面（已读回执属 UI 态，逐条入账会灌爆日志）。
import { ERROR_CODE, fail } from "../domain/error-codes";
import { ok, type BusinessResult, type CommandType } from "../dtos";
import type { FactoryDb, Notification, NotificationKind, SessionUser } from "../domain/types";

/** 通知草稿（规则产出；append 时发号落库） */
export interface NotifyDraft {
  recipientId: string;
  kind: NotificationKind;
  title: string;
  refType?: string;
  refId?: string;
}

/** 通知规则：db 为命令执行后的状态（后置派生读"最新状态"组织文案）；
 *  targetId = args.id（目标型命令）或空串；args 原样传入（如 so.ship 需要行明细文案时用）；
 *  result = 命令结果（D10 emp.audit 起：审批行与关联在裁决时即删，op/提交人经命令结果 data 转出，
 *  驳回入职的员工行也已真删——db 无从读取，须靠 result） */
type NotificationRule = (
  db: FactoryDb,
  targetId: string,
  actor: SessionUser,
  args: unknown,
  result?: { code: number; data?: unknown },
) => NotifyDraft | NotifyDraft[] | null; // D12：支持一次命令派生多条通知（emp.audit → 提交人 + 关联领导）

const docOf = <T extends { id: string }>(list: readonly T[], id: string): T | undefined =>
  list.find((d) => d.id === id);

/**
 * 通知规则表（S3 v1，9 条）：审批结果类（audit 通过/驳回按落账状态分文案）+ 状态变更类（下达/发货/发布）
 * + 账户安全类（密码重置通知目标人）。未收录命令零通知（如 create 类——创建人是操作者本人，自我通知无意义）。
 */
export const NOTIFICATION_RULES: Partial<Record<CommandType, NotificationRule>> = {
  "po.audit": (db, id) => {
    const doc = docOf(db.purchaseOrders, id);
    if (!doc) return null;
    if (doc.status === "approved") return { recipientId: doc.createdBy, kind: "audit", title: `采购单 ${id} 审核通过`, refType: "po", refId: id };
    if (doc.status === "rejected") return { recipientId: doc.createdBy, kind: "audit", title: `采购单 ${id} 审核驳回`, refType: "po", refId: id };
    return null;
  },
  "so.audit": (db, id) => {
    const doc = docOf(db.salesOrders, id);
    if (!doc) return null;
    if (doc.status === "approved") return { recipientId: doc.createdBy, kind: "audit", title: `销售单 ${id} 审核通过`, refType: "so", refId: id };
    if (doc.status === "rejected") return { recipientId: doc.createdBy, kind: "audit", title: `销售单 ${id} 审核驳回`, refType: "so", refId: id };
    return null;
  },
  "mo.audit": (db, id) => {
    const doc = docOf(db.productionOrders, id);
    if (!doc) return null;
    if (doc.status === "approved") return { recipientId: doc.createdBy, kind: "audit", title: `生产订单 ${id} 审核通过`, refType: "mo", refId: id };
    if (doc.status === "rejected") return { recipientId: doc.createdBy, kind: "audit", title: `生产订单 ${id} 审核驳回`, refType: "mo", refId: id };
    return null;
  },
  "mo.release": (db, id) => {
    const doc = docOf(db.productionOrders, id);
    if (!doc || doc.status !== "released") return null;
    return { recipientId: doc.createdBy, kind: "state", title: `生产订单 ${id} 已下达，可开工工单`, refType: "mo", refId: id };
  },
  "so.ship": (db, id, _actor, args) => {
    const doc = docOf(db.salesOrders, id);
    if (!doc) return null;
    const line = (args as { productCode?: unknown } | undefined)?.productCode;
    const qty = (args as { qty?: unknown } | undefined)?.qty;
    const detail = typeof line === "string" && typeof qty === "number" ? `（${line}×${qty}）` : "";
    return { recipientId: doc.createdBy, kind: "state", title: `销售单 ${id} 已发货${detail}`, refType: "so", refId: id };
  },
  "eco.approve": (db, id) => {
    const doc = docOf(db.ecos, id);
    if (!doc || doc.status !== "approved") return null;
    return { recipientId: doc.createdBy, kind: "audit", title: `变更单 ${id} 已批准，可发布生效`, refType: "eco", refId: id };
  },
  "eco.reject": (db, id) => {
    const doc = docOf(db.ecos, id);
    if (!doc || doc.status !== "rejected") return null;
    return { recipientId: doc.createdBy, kind: "audit", title: `变更单 ${id} 已驳回`, refType: "eco", refId: id };
  },
  "eco.release": (db, id) => {
    const doc = docOf(db.ecos, id);
    if (!doc || doc.status !== "released") return null;
    return { recipientId: doc.createdBy, kind: "state", title: `变更单 ${id} 已发布，新 BOM 版本生效`, refType: "eco", refId: id };
  },
  "user.resetPassword": (db, id) => {
    const doc = docOf(db.users, id);
    if (!doc || doc.deleted) return null;
    return { recipientId: doc.id, kind: "account", title: "您的密码已被管理员重置，请及时登录并修改", refType: "user", refId: doc.id };
  },
  // D12 修订：删除账户 → 若其作为直属领导有 pending 请假单被失效，通知各申请人重新申请
  "user.delete": (_db, _id, _actor, _args, result) => {
    const d = (result?.data ?? {}) as {
      invalidatedLeaderLeaves?: Array<{ employeeId: string; leaveIds: string[] }>;
    };
    const drafts: NotifyDraft[] = [];
    for (const g of d.invalidatedLeaderLeaves ?? []) {
      const emp = docOf(_db.employees, g.employeeId);
      if (!emp?.userId) continue;
      drafts.push({
        recipientId: emp.userId,
        kind: "state",
        title: `您的直属领导账户已停用，原待审批请假单 ${g.leaveIds.join("、")} 已失效，请联系人事调整直属领导后重新提交申请`,
        refType: "leave",
        refId: g.leaveIds[0]!,
      });
    }
    return drafts.length > 0 ? drafts : null;
  },
  // D11 请假（2026-12-27）：提交 → 通知直属领导；审批裁决 → 通知申请人（通过/驳回）
  "leave.apply": (db, _id, _actor, _args, result) => {
    const leaveId = ((result?.data ?? {}) as { id?: string }).id ?? "";
    const row = db.leaveRequests.find((r) => r.id === leaveId);
    if (!row) return null;
    const leader = db.employees.find((e) => e.id === row.leaderId);
    if (!leader?.userId) return null; // 审批领导未关联账户无法接收/审批（应被 8030 拦在提交前）
    return {
      recipientId: leader.userId,
      kind: "audit",
      title: `${row.employeeName} 提交了请假申请（${row.id}），请审批`,
      refType: "leave",
      refId: row.id,
    };
  },
  "leave.audit": (db, id) => {
    const row = db.leaveRequests.find((r) => r.id === id);
    if (!row) return null;
    const applicant = db.employees.find((e) => e.id === row.employeeId);
    if (!applicant?.userId) return null;
    if (row.status === "approved") {
      return { recipientId: applicant.userId, kind: "audit", title: `请假申请（${row.id}）已审批通过`, refType: "leave", refId: row.id };
    }
    if (row.status === "rejected") {
      return { recipientId: applicant.userId, kind: "audit", title: `请假申请（${row.id}）已被驳回`, refType: "leave", refId: row.id };
    }
    return null;
  },
  // D10 人事审批（2026-12-27）：审批结果通知提交人（audit 类，同 po/so 先例）；
  // 裁决后审批行已删（create 驳回员工行亦真删），op/提交人/员工名经命令结果 data 转出（transport 传入 result）
  "emp.audit": (db, _id, _actor, args, result) => {
    const pass = (args as { pass?: unknown } | undefined)?.pass === true;
    const d = (result?.data ?? {}) as {
      op?: string; submittedBy?: string; employeeName?: string; id?: string;
      needAccountLink?: { leaderUserId?: string; employeeId?: string };
      invalidatedLeaveIds?: string[];
      invalidatedLeaderLeaves?: Array<{ employeeId: string; leaveIds: string[] }>;
    };
    if (!d.submittedBy) return null;
    const opText = d.op === "create" ? "入职" : d.op === "dismiss" ? "辞退" : d.op === "update" ? "档案编辑" : "人事变动";
    const drafts: NotifyDraft[] = [{
      recipientId: d.submittedBy,
      kind: "audit",
      title: `${d.employeeName ?? "员工"} ${opText}审批${pass ? "通过" : "驳回"}`,
      refType: "emp",
      refId: d.id,
    }];
    // D12：职位未关联角色 → 追加通知领导建角色并在账户管理关联员工（待办已由 emp.audit 写入 accountLinkRequests）
    const link = d.needAccountLink;
    if (link?.leaderUserId && link.employeeId) {
      const emp = db.employees.find((e) => e.id === link.employeeId);
      const pos = emp ? db.positions.find((p) => p.id === emp.positionId) : undefined;
      drafts.push({
        recipientId: link.leaderUserId,
        kind: "audit",
        title: `新员工 ${emp?.name ?? d.employeeName ?? ""} 的职位「${pos?.name ?? "未分配"}」尚未关联角色，请创建角色并在账户管理中为其创建账号并关联员工`,
        refType: "employeeAccount",
        refId: link.employeeId,
      });
    }
    // D12 修订：直属领导变更 → 通知员工 pending 请假单失效并重新申请（approved 不失效）
    if (d.invalidatedLeaveIds?.length) {
      const emp = d.id ? docOf(db.employees, d.id) : undefined;
      if (emp?.userId) {
        const leader = emp.leaderId !== null ? docOf(db.employees, emp.leaderId) : undefined;
        drafts.push({
          recipientId: emp.userId,
          kind: "state",
          title: `您的直属领导已变更为 ${leader?.name ?? "未设置"}，原待审批请假单 ${d.invalidatedLeaveIds.join("、")} 已失效，请重新提交请假申请`,
          refType: "leave",
          refId: d.invalidatedLeaveIds[0]!,
        });
      }
    }
    // D12 修订：领导离职 → 通知被失效 pending 请假单的申请人
    for (const g of d.invalidatedLeaderLeaves ?? []) {
      const employee = docOf(db.employees, g.employeeId);
      if (!employee?.userId) continue;
      drafts.push({
        recipientId: employee.userId,
        kind: "state",
        title: `您的直属领导已离职，原待审批请假单 ${g.leaveIds.join("、")} 已失效，请联系人事调整直属领导后重新提交申请`,
        refType: "leave",
        refId: g.leaveIds[0]!,
      });
    }
    return drafts;
  },
};

export function createNotificationService(deps: { now: () => number }) {
  /** 发号落库（append-only；read 初始 false——未读即提醒） */
  function append(db: FactoryDb, draft: NotifyDraft): Notification {
    db.seq.nt += 1;
    const entry: Notification = {
      id: `NT-${String(db.seq.nt).padStart(4, "0")}`,
      recipientId: draft.recipientId,
      kind: draft.kind,
      title: draft.title,
      ...(draft.refType !== undefined ? { refType: draft.refType } : {}),
      ...(draft.refId !== undefined ? { refId: draft.refId } : {}),
      createdAt: deps.now(),
      read: false,
    };
    db.notifications.push(entry);
    return entry;
  }

  /** transport 后置勾点（写命令成功后、W1 锁内调用）：规则命中才派生；操作者 = 收件人时跳过 */
  function fanOut(db: FactoryDb, input: { method: string; args: unknown; user: SessionUser; result?: { code: number; data?: unknown } }): void {
    const rule = NOTIFICATION_RULES[input.method as CommandType];
    if (!rule) return;
    const targetId = typeof (input.args as { id?: unknown } | undefined)?.id === "string"
      ? (input.args as { id: string }).id
      : "";
    const drafts = rule(db, targetId, input.user, input.args, input.result);
    if (!drafts) return;
    for (const draft of Array.isArray(drafts) ? drafts : [drafts]) {
      if (draft.recipientId === input.user.id) continue; // 不自我通知
      append(db, draft);
    }
  }

  /** 标记已读（self-scope）：他人通知/不存在 → NOT_FOUND（不泄露存在性）；幂等（已读重复标仍成功） */
  function markRead(db: FactoryDb, user: SessionUser, args: unknown): BusinessResult<{ id: string }> {
    const id = (args as { id?: unknown } | undefined)?.id;
    const entry = typeof id === "string" ? db.notifications.find((n) => n.id === id) : undefined;
    if (!entry || entry.recipientId !== user.id) fail(ERROR_CODE.NOT_FOUND);
    entry.read = true;
    return ok({ id: entry.id });
  }

  /** 全部已读（self-scope）：只触自己收件的；返回本条命令实际翻转的条数 */
  function markAllRead(db: FactoryDb, user: SessionUser): BusinessResult<{ count: number }> {
    let count = 0;
    for (const entry of db.notifications) {
      if (entry.recipientId === user.id && !entry.read) {
        entry.read = true;
        count += 1;
      }
    }
    return ok({ count });
  }

  return { append, fanOut, markRead, markAllRead };
}
