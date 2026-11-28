// 命令总线（架构文档 §4.2）：领域文档 §3.8 七步管线的唯一实现处。
// Phase A 内置 po:create 样例处理器打通全管线；其余命令的守卫/副作用于引擎行为阶段补全。
// 纪律：处理器"先全部校验后统一落账"；任一校验失败本次命令零副作用；
// 非领域异常向上抛给传输层转 500（传输层会回滚到最近持久化态）。
import type { BusinessResult, CommandContext, CommandType } from "../dtos";
import { ok } from "../dtos";
import { ERROR_CODE, fail, isDomainError } from "../domain/error-codes";
import { COMMAND_PERMISSION, hasPermission, type Permission } from "../domain/permissions";
import { AUTO_TRANSITIONS } from "../domain/transitions";
import type { FactoryDb, ProductionOrderStatus } from "../domain/types";
import type { InventoryServiceApi } from "./inventory.service";

type CommandHandler = (ctx: CommandContext, args: unknown, db: FactoryDb) => unknown;

const ACTIVE_WORK_ORDER_STATUSES: readonly string[] = ["created", "picked", "in_progress"];

export function createEngineService(inventory: InventoryServiceApi, now: () => number) {
  /** 处理器注册表：Phase A 仅 po:create 样例；注册缺失 → VALIDATION 兜底（正常不可达） */
  const handlers: Partial<Record<CommandType, CommandHandler>> = {
    "po.create": (ctx, args, db) => {
      const a = (args ?? {}) as { supplier?: unknown; lines?: unknown };
      if (typeof a.supplier !== "string" || a.supplier.trim() === "") {
        fail(ERROR_CODE.VALIDATION, "supplier required");
      }
      if (!Array.isArray(a.lines) || a.lines.length === 0) {
        fail(ERROR_CODE.VALIDATION, "lines must not be empty");
      }
      // 字段级校验先行（§3 create 约定）：引用存在、数量 > 0、物料类型匹配（仅采原料）
      const lines = (a.lines as unknown[]).map((raw) => {
        const line = raw as Record<string, unknown>;
        const materialCode = line["materialCode"];
        const qty = line["qty"];
        if (typeof materialCode !== "string" || typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0) {
          fail(ERROR_CODE.VALIDATION, "line requires materialCode and positive qty");
        }
        const material = db.materials.find((m) => m.code === materialCode);
        if (!material) fail(ERROR_CODE.VALIDATION, `material not found: ${String(materialCode)}`);
        if (material.type !== "raw") fail(ERROR_CODE.VALIDATION, `po accepts raw materials only: ${String(materialCode)}`);
        return { materialCode, qty };
      });
      // 全部校验通过后统一落账（事务性：此处之后无任何可失败步骤）
      db.seq.po += 1;
      const id = `PO-${String(db.seq.po).padStart(4, "0")}`;
      const at = now();
      db.purchaseOrders.push({
        id,
        supplier: a.supplier.trim(),
        lines: lines.map((l) => ({ materialCode: l.materialCode, qty: l.qty, receivedQty: 0, price: 0 })),
        status: "draft",
        createdAt: at,
        createdBy: ctx.user.id,
        updatedAt: at,
      });
      return { id };
    },
  };

  function dispatch(
    db: FactoryDb,
    ctx: CommandContext | undefined,
    method: CommandType,
    args: unknown,
  ): BusinessResult<unknown> {
    try {
      // 防御性兜底：stub 只发已知方法，未登记 → VALIDATION（架构文档 §4.7）
      const permission = (COMMAND_PERMISSION as Record<string, Permission | undefined>)[method];
      if (!permission) fail(ERROR_CODE.VALIDATION, `unknown command: ${method}`);
      // ① 操作者上下文必带（I13）——它同时是单据 createdBy 的来源
      if (!ctx?.user) fail(ERROR_CODE.FORBIDDEN, "no user context");
      // ② 功能权限（拦纵向越权）
      if (!hasPermission(ctx.user, permission)) fail(ERROR_CODE.FORBIDDEN, `missing permission: ${permission}`);
      // ③ 数据权限（拦横向越权）：po:create 无目标单据、落账 createdBy 即登录者本人；
      //    目标型命令的 own/department 校验随 D2 命令接入逐个补全
      // ④ create 分支直达（§3 create 约定）：字段级校验在处理器内
      const handler = handlers[method];
      if (!handler) fail(ERROR_CODE.VALIDATION, `command not implemented yet: ${method}`);
      // ⑤⑥ 守卫 + 副作用（处理器内先校验后落账）→ 【自动】转移检查 → I1 兜底断言
      const data = handler(ctx, args, db);
      applyAutoTransitions(db);
      inventory.assertNoNegativeStock(db);
      return ok(data);
    } catch (e) {
      if (isDomainError(e)) return { code: e.code, data: undefined };
      throw e; // 非领域异常 → 传输层转 500
    }
  }

  /** 【自动】转移：工单 start/report/cancel 事务尾部检查（领域文档 §3.3，一次最多触发一条） */
  function applyAutoTransitions(db: FactoryDb): void {
    for (const rule of AUTO_TRANSITIONS) {
      for (const mo of db.productionOrders) {
        if (!rule.from.includes(mo.status)) continue;
        const workOrders = db.workOrders.filter((w) => w.productionOrderId === mo.id);
        const hasActive = workOrders.some((w) => ACTIVE_WORK_ORDER_STATUSES.includes(w.status));
        const hit =
          rule.when === "any_work_order_in_progress"
            ? workOrders.some((w) => w.status === "in_progress")
            : mo.completedQty >= mo.qty && !hasActive; // production_completed_no_active_work_order（I8）
        if (hit) mo.status = rule.target as ProductionOrderStatus;
      }
    }
  }

  return { dispatch };
}
