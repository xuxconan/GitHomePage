// 容量越界压缩策略（D18，架构文档 §5）：接口可注入替换，默认策略写死阈值。
// 默认 OldestHistoryPolicy：循环淘汰最旧"终态"单据及其强关联闭包（MO 的全部工单、
// 被删单据/工单名下全部流水），被删流水带方向净额折入对应物料 openingBalance 保 I2；
// 进行中单据与主数据（ECO/BOM/物料/设备/用户）永不删；每轮上限 50 条防卡顿。
// 边界行为：①循环到底仍超阈值（如全是进行中单据）→ 放弃压缩照常保存 + console.warn；
// ②seq 发号器永不回退，删除不产生 id 复用；③体量估算用 JSON.stringify().length（近似值）。
import type { FactoryDb } from "../domain/types";

const EVICTION_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4MB，写死（相对 ~5MB 配额留余量）
const ROUND_LIMIT = 50;

export interface EvictionPolicy {
  readonly name: string;
  shouldEvict(db: FactoryDb, approxBytes: number): boolean;
  /** 纯函数：返回瘦身后的新库；无可淘汰时原样返回（调用方据引用相等跳过重序列化） */
  evict(db: FactoryDb): FactoryDb;
}

type DocKind = "po" | "so" | "mo";
interface Candidate {
  kind: DocKind;
  id: string;
  updatedAt: number;
}

function isTerminalDoc(status: string): boolean {
  // archived 是无出边终态（transitions.ts：PO/SO/MO archived 无出边）——v1.2-r20 修复漏项（归档单此前永不淘汰）
  return status === "completed" || status === "cancelled" || status === "rejected" || status === "archived";
}

/** 单轮淘汰：选 updatedAt 最旧的一条终态单据（同时间按 id 稳定排序），删除其强关联闭包 */
function evictOneOldest(db: FactoryDb): { next: FactoryDb; removed: boolean } {
  const candidates: Candidate[] = [];
  for (const o of db.purchaseOrders) {
    if (isTerminalDoc(o.status)) candidates.push({ kind: "po", id: o.id, updatedAt: o.updatedAt });
  }
  for (const o of db.salesOrders) {
    if (isTerminalDoc(o.status)) candidates.push({ kind: "so", id: o.id, updatedAt: o.updatedAt });
  }
  for (const mo of db.productionOrders) {
    const allWorkOrdersClosed = db.workOrders
      .filter((w) => w.productionOrderId === mo.id)
      .every((w) => isTerminalDoc(w.status));
    if (isTerminalDoc(mo.status) && allWorkOrdersClosed) {
      candidates.push({ kind: "mo", id: mo.id, updatedAt: mo.updatedAt });
    }
  }
  candidates.sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id));
  const target = candidates[0];
  if (!target) return { next: db, removed: false };

  const removedDocIds = new Set([target.id]);
  const removedWorkOrderIds = new Set(
    db.workOrders.filter((w) => removedDocIds.has(w.productionOrderId)).map((w) => w.id),
  );

  // 被删流水净额折入 openingBalance（in 为正、out 为负），保证 I2 重放对账仍成立
  const fold = new Map<string, number>();
  const movements = db.movements.filter((m) => {
    const attached = removedDocIds.has(m.refId) || removedWorkOrderIds.has(m.refId);
    if (!attached) return true;
    fold.set(m.materialCode, (fold.get(m.materialCode) ?? 0) + (m.direction === "in" ? m.qty : -m.qty));
    return false;
  });

  const next: FactoryDb = {
    ...db,
    purchaseOrders: db.purchaseOrders.filter((o) => !removedDocIds.has(o.id)),
    salesOrders: db.salesOrders.filter((o) => !removedDocIds.has(o.id)),
    productionOrders: db.productionOrders.filter((o) => !removedDocIds.has(o.id)),
    workOrders: db.workOrders.filter((w) => !removedWorkOrderIds.has(w.id)),
    // 运货单随单淘汰（A15）：此前不在闭包内，archived 单的运货单（已结单）永久滞留且总体积压不到阈值下，
    // 长期运行最终走到"放弃压缩照常保存"→ setItem 溢出 → 每秒未捕获异常
    shipments: db.shipments.filter((s) => !removedDocIds.has(s.poId)),
    movements,
    inventoryItems: db.inventoryItems.map((item) => {
      const folded = fold.get(item.materialCode);
      return folded ? { ...item, openingBalance: item.openingBalance + folded } : item;
    }),
  };
  return { next, removed: true };
}

/** 默认策略工厂：阈值参数化仅为测试注入小阈值，运行期统一用 4MB 默认值（"写死"） */
export function createOldestHistoryPolicy(
  thresholdBytes: number = EVICTION_THRESHOLD_BYTES,
): EvictionPolicy {
  return {
    name: "oldest-history",
    shouldEvict: (_db, approxBytes) => approxBytes > thresholdBytes,
    evict(db) {
      let current = db;
      for (let round = 0; round < ROUND_LIMIT; round += 1) {
        if (!this.shouldEvict(current, JSON.stringify(current).length)) break;
        const { next, removed } = evictOneOldest(current);
        if (!removed) {
          // 边界①：无可淘汰（如全是进行中单据）→ 放弃压缩照常保存
          console.warn("[eviction] 数据超阈值但无可淘汰的终态单据，放弃压缩继续保存");
          break;
        }
        current = next;
      }
      return current;
    },
  };
}
