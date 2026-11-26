// 初始种子数据（领域文档 §6）：从零起步，完整演示"采购→生产→销售"全链路。
// admin 密码固定为 88888888（演示），以下常量为其 SHA-256 hex（D15/C13）——
// 散列算法与种子强耦合：更换 hash 注入必须用同算法重算本常量（单测把守一致性）。
// 生产环境应加盐慢哈希（bcrypt/argon2），属真实后端职责。
import type { FactoryDb } from "../domain/types";
import { DB_VERSION } from "./storage";

export const ADMIN_PASSWORD_HASH =
  "615ed7fb1504b0c724a296d7a69e6c7b2f9ea2c57c1d8206c5afdf392ebdfd25"; // sha256("88888888")

const NOW = 0; // 种子统一时间戳 0：真实时间只在运行期命令里产生（D9）

export function buildSeedDb(): FactoryDb {
  return {
    version: DB_VERSION,
    seq: { po: 0, so: 0, mo: 0, wo: 0, eco: 0, mv: 0, u: 1 }, // u=1：admin 已占用 U-001
    materials: [
      { code: "A", name: "原材料 A", type: "raw", unit: "件", safetyStock: 50, price: 10 },
      { code: "B", name: "原材料 B", type: "raw", unit: "件", safetyStock: 50, price: 25 },
      { code: "AA", name: "成品 AA", type: "finished", unit: "件", safetyStock: 0, price: 80 },
      { code: "AB", name: "成品 AB", type: "finished", unit: "件", safetyStock: 0, price: 70 },
      { code: "BB", name: "成品 BB", type: "finished", unit: "件", safetyStock: 0, price: 60 },
    ],
    boms: [
      {
        id: "BOM-AA-v1", productCode: "AA", version: 1,
        lines: [{ materialCode: "A", qty: 2 }],
        status: "active", ecoId: null, createdAt: NOW,
      },
      {
        id: "BOM-AB-v1", productCode: "AB", version: 1,
        lines: [
          { materialCode: "A", qty: 1 },
          { materialCode: "B", qty: 1 },
        ],
        status: "active", ecoId: null, createdAt: NOW,
      },
      {
        id: "BOM-BB-v1", productCode: "BB", version: 1,
        lines: [{ materialCode: "B", qty: 2 }],
        status: "active", ecoId: null, createdAt: NOW,
      },
    ],
    inventoryItems: [
      // 全部 0 开局（领域文档 §6）：余量恒等式为 openingBalance + Σ流水
      { materialCode: "A", qty: 0, openingBalance: 0 },
      { materialCode: "B", qty: 0, openingBalance: 0 },
      { materialCode: "AA", qty: 0, openingBalance: 0 },
      { materialCode: "AB", qty: 0, openingBalance: 0 },
      { materialCode: "BB", qty: 0, openingBalance: 0 },
    ],
    movements: [],
    purchaseOrders: [],
    salesOrders: [],
    productionOrders: [],
    workOrders: [],
    equipments: [
      { id: "EQ-001", name: "CNC-01", status: "idle", workOrderId: null },
      { id: "EQ-002", name: "CNC-02", status: "idle", workOrderId: null },
      { id: "EQ-003", name: "ASM-01", status: "idle", workOrderId: null },
    ],
    ecos: [],
    users: [
      {
        id: "U-001",
        username: "admin",
        passwordHash: ADMIN_PASSWORD_HASH,
        phone: "18500000000",
        displayName: "超级管理员",
        roleIds: ["role-superadmin"],
      },
    ],
    roles: [
      {
        id: "role-superadmin",
        name: "超级管理员",
        permissions: ["*"],
        dataScope: "all",
      },
      // 仅预留命名（D13），本次不建对应账户
      { id: "role-erp-clerk", name: "ERP 专员", permissions: [], dataScope: "all" },
      { id: "role-mes-operator", name: "MES 操作员", permissions: [], dataScope: "own" },
      { id: "role-plm-engineer", name: "PLM 工程师", permissions: [], dataScope: "own" },
    ],
  };
}
