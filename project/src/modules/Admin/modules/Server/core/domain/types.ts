// 领域实体类型全集 —— 领域文档 §2 的代码化（权威类型处，其余层只能引用不得重定义）。
// 枚举一律 string 字面量联合 + 常量数组；BOM 生效后不可变（I7）→ 全 readonly。

export type MaterialType = "raw" | "finished";
export const MATERIAL_TYPES: readonly MaterialType[] = ["raw", "finished"];

export interface Material {
  readonly code: string; // 主键即编码：原料 A/B，成品 AA/AB/BB
  name: string;
  readonly type: MaterialType;
  readonly unit: string; // 统一"件"，不做换算
  readonly safetyStock: number; // 仅 Dashboard 展示级告警（低于标红）
  readonly price: number; // 原料=基准价 / 成品=固定售价（D16）
}

export type BomStatus = "active" | "superseded";
export interface BomLine {
  readonly materialCode: string;
  readonly qty: number;
}
// BOM 一经 active 全字段不可变（D7/I7）→ 全 readonly，仅允许 active → superseded
export interface Bom {
  readonly id: string; // 形如 BOM-AA-v1
  readonly productCode: string;
  readonly version: number; // 同产品内从 1 递增
  readonly lines: readonly BomLine[];
  readonly status: BomStatus;
  readonly ecoId: string | null; // 产生本版本的变更单；v1 种子为 null
  readonly createdAt: number;
}

export interface InventoryItem {
  materialCode: string;
  qty: number; // 恒 ≥ 0（I1）
  openingBalance: number; // 仅容量压缩写入（D18），日常命令恒不改
}

export type MovementDirection = "in" | "out";
export type MovementRefType =
  | "init"
  | "po_receiving"
  | "so_shipping"
  | "wo_picking"
  | "wo_return"
  | "wo_finished_in";
export interface InventoryMovement {
  readonly id: string; // MV-0001 递增
  readonly at: number;
  readonly materialCode: string;
  readonly qty: number; // 恒为正数
  readonly direction: MovementDirection;
  readonly refType: MovementRefType;
  readonly refId: string; // 来源单据 id
}

/** 单据审计字段（领域文档 §2 前言）：各单据默认携带，操作人 = 登录用户（D12） */
export interface AuditFields {
  createdAt: number;
  createdBy: string;
  updatedAt: number;
}

export type PurchaseOrderStatus = "pending" | "approved" | "rejected" | "completed" | "archived";
export interface PurchaseOrderLine {
  materialCode: string;
  qty: number;
  receivedQty: number;
  price: number; // 待审核期恒为 0，审核通过时按基准价 ±10% 随机生成（D16）
}
export interface PurchaseOrder extends AuditFields {
  readonly id: string; // PO-0001 递增短号
  supplier: string;
  lines: PurchaseOrderLine[];
  status: PurchaseOrderStatus;
  reviewedBy: string | null; // 审核人用户 id（D20）：审核（通过/驳回）时落账，待审核期为 null
  approvedAt: number | null; // 审核通过时间（D24）：audit(pass=true) 落账，驳回/重归待审核清 null
  deleted: boolean; // 软删除标记（D22 修订/D25）：delete 置 true，查询接口恒不返回已删除数据
}

export type SalesOrderStatus = "pending" | "approved" | "rejected" | "completed" | "archived";
export interface SalesOrderLine {
  productCode: string;
  qty: number;
  shippedQty: number;
  price: number; // 审核通过落账成品固定售价（D16）
}
export interface SalesOrder extends AuditFields {
  readonly id: string; // SO-0001
  customer: string;
  lines: SalesOrderLine[];
  status: SalesOrderStatus;
  reviewedBy: string | null; // 审核人用户 id（D20）
  approvedAt: number | null; // 审核通过时间（D24）
  deleted: boolean; // 软删除标记（D22 修订/D25）
}

export type ProductionOrderStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "released"
  | "in_production"
  | "completed"
  | "cancelled"
  | "archived";
export interface ProductionOrder extends AuditFields {
  readonly id: string; // MO-0001
  productCode: string; // 单产品单数量（D6）；v1.8/D21 起可编辑（pending/rejected 阶段）
  qty: number;
  completedQty: number; // 累计合格入库（工单报工累加）
  scrappedQty: number; // 累计报废
  status: ProductionOrderStatus;
  reviewedBy: string | null; // 审核人用户 id（D20）
  approvedAt: number | null; // 审核通过时间（D24）
  deleted: boolean; // 软删除标记（D22 修订/D25）
}

export type WorkOrderStatus = "created" | "picked" | "in_progress" | "completed" | "cancelled";
export interface WorkOrder extends AuditFields {
  readonly id: string; // WO-0001
  readonly productionOrderId: string;
  readonly productCode: string; // 冗余自 MO，便于看板
  readonly qty: number; // 本工单批量
  readonly bomId: string; // 创建时快照（D1），此后领料校验只用它
  pickedQty: Record<string, number>; // 领料占用：物料编码 → 数量，退料清零（D3）
  completedQty: number;
  scrappedQty: number;
  equipmentId: string | null; // 占用的设备（start 自动分配，D8）
  status: WorkOrderStatus;
}

export type EquipmentStatus = "idle" | "occupied" | "maintenance";
export interface Equipment {
  readonly id: string; // EQ-001
  readonly name: string;
  status: EquipmentStatus;
  workOrderId: string | null; // occupied 时指向加工中的工单（I9 双向一致）
}

export type EcoStatus = "draft" | "submitted" | "approved" | "released" | "rejected" | "cancelled";
export interface Eco extends AuditFields {
  readonly id: string; // ECO-0001
  readonly productCode: string; // 被变更的成品
  baseBomId: string; // draft 期为空串，submit 时落账（陈旧检测基线，D7）
  readonly newLines: readonly BomLine[]; // 变更后的完整明细（非增量 diff）
  readonly reason: string;
  newBomId: string | null; // release 后回填
  status: EcoStatus;
}

export interface User {
  readonly id: string; // U-001 递增
  readonly username: string; // 唯一，内置 admin
  readonly passwordHash: string; // 不可逆散列（D15/C13），只比对不还原
  readonly phone: string; // 唯一，短信登录标识（D17）
  readonly displayName: string;
  readonly roleIds: string[];
}

export type DataScope = "all" | "department" | "own";
export interface Role {
  readonly id: string; // 形如 role-superadmin
  readonly name: string;
  readonly permissions: string[]; // ["*"] 表示通配全部
  readonly dataScope: DataScope; // 用户挂多角色时取最宽
}

/** 登录会话快照（领域文档 §2.11）：登录时从角色解析，localStorage 持有 */
export interface SessionUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string; // 展示名（列表显示创建人/审核人名字，D20）
  readonly roleIds: string[];
  readonly permissions: readonly string[]; // 角色并集
  readonly dataScope: DataScope;
}

export type SeqKind = "po" | "so" | "mo" | "wo" | "eco" | "mv" | "u";

/** 全库形状（架构文档 §5）：core 持有的唯一事实源，整体序列化进 localStorage */
export interface FactoryDb {
  readonly version: number; // 存储版本，迁移预留
  seq: Record<SeqKind, number>;
  materials: Material[];
  boms: Bom[];
  inventoryItems: InventoryItem[];
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  salesOrders: SalesOrder[];
  productionOrders: ProductionOrder[];
  workOrders: WorkOrder[];
  equipments: Equipment[];
  ecos: Eco[];
  users: User[];
  roles: Role[];
}
