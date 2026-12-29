// 存储适配（依赖注入六项之一，架构文档 §4.4）：默认 localStorage，测试注入内存实现。
// 双 key：业务数据 / 登录会话（领域文档 §2.11）；数据自带 version 字段预留迁移。

export interface StorageAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export const STORAGE_KEYS = {
  data: "factory-sim:data:v1",
  session: "factory-sim:session:v1",
} as const;

/** 版本号（FactoryDb.version，架构文档 §5）。v2（领域文档 D38）：Role.level、User.deleted 等新字段进入持久化形状；v3（D39）：User.passwordCipher；v4（v2.9/D43）：User.employeeNo、User.workStatus；v5（2026-12-22）：suppliers 供应商字典 + PurchaseOrder.shipFrom 地址快照（d9 GIS 物流数据基座）；v6（2026-12-23）：shipments 运货单（G4b 模拟运输进度）；v10（H3b，2026-12-26）：User.employeeNo/workStatus 过渡字段删除（随雇员实体化归位 Employee）；v11（D10-S2，2026-12-27）：attendances 考勤集合（attendance.service ensure 生成，种子恒空）；v12（D10-S5，2026-12-27）：Employee.approvalId 待审批列 + WorkStatus.resigned + employeeAudits 待审批集合；v13（D11-S1，2026-12-27）：leaveRequests 请假集合 + Employee.annualLeaveDays/leaderId + WorkStatus.rest→leave；v14（D12-S1，2026-12-28）：Employee.pinyin + Position.roleId + accountLinkRequests 待办集合；v15（D12 修订，2026-12-28）：PositionRank 4 档（POS-01 厂长 3→4、超管档）；v16（2026-12-29 审查修复）：种子直属领导链调整（合规新候选范围）、LeaveStatus 增 invalidated；版本不等于当前版本即重建种子，不写迁移 */
export const DB_VERSION = 16;

export const localStorageAdapter: StorageAdapter = {
  get: (key) => window.localStorage.getItem(key),
  set: (key, value) => window.localStorage.setItem(key, value),
  remove: (key) => window.localStorage.removeItem(key),
};

/** 测试/演示用内存实现（不触 DOM，jsdom 之外也可跑） */
export function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => {
      map.set(key, value);
    },
    remove: (key) => {
      map.delete(key);
    },
  };
}
