// 库存收发存唯一入口（架构文档 §4.2 步骤 5）：任何库存变化必须经由本服务——
// 出库守卫 I1（恒 ≥ 0）、流水必记 I2（余量 = openingBalance + Σ流水，重放可对账）。
// 函数在命令事务内直接变更传入的 db；调用方纪律是"先全部校验后统一落账"。
import { ERROR_CODE, fail } from "../domain/error-codes";
import type { FactoryDb, MovementRefType } from "../domain/types";

export interface StockLine {
  readonly materialCode: string;
  readonly qty: number;
}

export function createInventoryService(now: () => number) {
  function upsertItem(db: FactoryDb, materialCode: string) {
    let item = db.inventoryItems.find((i) => i.materialCode === materialCode);
    if (!item) {
      item = { materialCode, qty: 0, openingBalance: 0 };
      db.inventoryItems.push(item);
    }
    return item;
  }

  function pushMovement(
    db: FactoryDb,
    materialCode: string,
    qty: number,
    direction: "in" | "out",
    refType: MovementRefType,
    refId: string,
  ): void {
    db.seq.mv += 1;
    const id = `MV-${String(db.seq.mv).padStart(4, "0")}`;
    db.movements.push({ id, at: now(), materialCode, qty, direction, refType, refId });
  }

  return {
    /** 出库守卫：逐行校验，任一行不足即整体失败（先校验后落账） */
    ensureStock(db: FactoryDb, lines: readonly StockLine[]): void {
      for (const line of lines) {
        const available = db.inventoryItems.find((i) => i.materialCode === line.materialCode)?.qty ?? 0;
        if (available < line.qty) {
          fail(
            ERROR_CODE.GUARD_FAILED,
            `insufficient stock: ${line.materialCode} need ${line.qty}, have ${available}`,
            line.materialCode,
          );
        }
      }
    },

    /** 入库（收货 / 成品入库 / 退料） */
    receive(db: FactoryDb, materialCode: string, qty: number, refType: MovementRefType, refId: string): void {
      const item = upsertItem(db, materialCode);
      item.qty += qty;
      pushMovement(db, materialCode, qty, "in", refType, refId);
    },

    /** 出库（领料 / 发货）：守卫 + 落账一体，先校验后出库 */
    issue(db: FactoryDb, materialCode: string, qty: number, refType: MovementRefType, refId: string): void {
      this.ensureStock(db, [{ materialCode, qty }]);
      const item = upsertItem(db, materialCode);
      item.qty -= qty;
      pushMovement(db, materialCode, qty, "out", refType, refId);
    },

    /** I1 终检：持久化前的负库存断言（防御性兜底，正常路径守卫已拦） */
    assertNoNegativeStock(db: FactoryDb): void {
      for (const item of db.inventoryItems) {
        if (item.qty < 0) fail(ERROR_CODE.GUARD_FAILED, `negative stock: ${item.materialCode}`, item.materialCode);
      }
    },
  };
}

/** 库存服务 API 形状（供引擎以类型倒置引用，测试可注入替身） */
export type InventoryServiceApi = ReturnType<typeof createInventoryService>;
