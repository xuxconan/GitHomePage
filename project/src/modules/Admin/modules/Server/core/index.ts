// Server/core 唯一出口（架构文档 §2 规则④）：外部只允许 import { createCore }，
// core 实例只交给 Admin/stub 客户端桩一次，controller 层拿不到裸实例——加密边界由构造保证。
// 启动加载：空 key → 写入种子；损坏 → 告警后重建种子自愈（非 500，§4.7）。
import type { Envelope, ExchangeResponse } from "./dtos";
import { createOldestHistoryPolicy, type EvictionPolicy } from "./data/eviction";
import { buildSeedDb } from "./data/seed";
import { DB_VERSION, localStorageAdapter, STORAGE_KEYS, type StorageAdapter } from "./data/storage";
import type { FactoryDb } from "./domain/types";
import { createAuthController, type SessionPayload } from "./controllers/auth.controller";
import { createAuditService } from "./services/audit.service";
import { createAttendanceService } from "./services/attendance.service";
import { createDemoService } from "./services/demo.service";
import { createEngineService } from "./services/engine.service";
import { createInventoryService } from "./services/inventory.service";
import { createMemoryKv } from "./services/kv.service";
import { createNotificationService } from "./services/notification.service";
import { createQueryService } from "./services/query.service";
import { advanceShipments, SHIPMENT_TICK_MS, SHIPMENT_TICK_PERSIST_EVERY } from "./services/shipment.service";
import { buildRoadGraph, type RoadGraph, type RoadNetPayload } from "./services/roadnet";
import { createSmsService } from "./services/sms.service";
import { createTransportService } from "./services/transport.service";
import { webLocksAdapter, type LockAdapter } from "./locks";
import { aesGcmAlgorithm, type CryptoAlgorithm } from "./security/algorithm";
import { sha256Hash, type HashAlgorithm } from "./security/hash";
import { createPasswordVault, type PasswordVault } from "./security/vault";

export interface CoreDeps {
  storage?: StorageAdapter; // 默认 localStorage；测试注入内存实现
  eviction?: EvictionPolicy; // 默认 OldestHistoryPolicy（D18）
  algorithm?: CryptoAlgorithm; // 可逆传输加密，默认 AES-GCM（C9）
  hash?: HashAlgorithm; // 不可逆凭据散列，默认 SHA-256（C13）
  vault?: PasswordVault; // 密码密文保险库（D39 演示例外），默认 AES-GCM + 独立常量密钥
  random?: () => number; // 默认 crypto 级 CSPRNG；测试注入确定性序列
  now?: () => number; // 默认 Date.now；全部 TTL/时间戳的注入时钟（D9）
  /** 运货单模拟时钟适配器（d9 G4b）：默认 window.setInterval(SHIPMENT_TICK_MS)；测试注入手动 tick（不自动走表） */
  ticker?: { set(cb: () => void): () => void };
  /** 跨标签页写锁适配器（W1）：默认 Web Locks API（不可用降级直通）；测试注入 fake 验证串行化语义 */
  locks?: LockAdapter;
}

export interface Core {
  readonly exchange: {
    handshake(): Promise<{ keyId: string; material: string }>;
    send(envelope: Envelope): Promise<ExchangeResponse>;
  };
  /** 服务端会话访问器（§4.4 装配草图中的 session 位）：供客户端桩读取凭证（{ token, user }）与登出清理 */
  readonly session: {
    read(): SessionPayload | null;
    clear(): void;
  };
  /** 注入真实路网数据（d9 G4b，Admin 顶层加载 public/gis/roads.json 后调用一次）：此后 po.audit 生成的
   *  运货单路线走公路网最短路；未注入（加载失败/未完成）= 直线×1.2 兜底。core 不做 fetch，保持纯逻辑可注入。 */
  setRoadNet(payload: RoadNetPayload): void;
}

/** 默认随机源：crypto 级 CSPRNG（不依赖 Math.random；测试用注入序列获得确定性） */
function cryptoRandom(): number {
  const byte = new Uint8Array(1);
  crypto.getRandomValues(byte);
  return (byte[0] ?? 0) / 256;
}

/** 空数据 → null（由调用方写入种子）；JSON 语法损坏、形状非法或版本不是当前版本 → 告警后按 null 处理（自愈重建，v1.2-r20 / D38） */
function loadDb(storage: StorageAdapter): FactoryDb | null {
  const raw = storage.get(STORAGE_KEYS.data);
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FactoryDb> | null;
    // 版本不等于当前版本：旧形状直接重建种子（不写迁移，领域文档 D38）
    if (parsed !== null && typeof parsed === "object" && parsed.version !== DB_VERSION) {
      console.warn(`[core] 持久化数据版本 ${String(parsed.version)} 与当前版本 ${DB_VERSION} 不一致，已重建种子数据`);
      return null;
    }
    // 形状校验覆盖 FactoryDb 全部 20 字段（A16）：此前只查 8 项——缺 shipments 时 advanceShipments 迭代
    // undefined 每秒抛错、缺 seq 时单号变 "PO-NaN"，均不走种子重建自愈
    const okShape =
      parsed !== null && typeof parsed === "object" &&
      typeof parsed.version === "number" &&
      typeof parsed.seq === "object" && parsed.seq !== null &&
      Array.isArray(parsed.materials) && Array.isArray(parsed.users) && Array.isArray(parsed.roles) &&
      Array.isArray(parsed.suppliers) && Array.isArray(parsed.equipments) &&
      Array.isArray(parsed.boms) && Array.isArray(parsed.ecos) &&
      Array.isArray(parsed.inventoryItems) && Array.isArray(parsed.movements) &&
      Array.isArray(parsed.operationLogs) && Array.isArray(parsed.notifications) &&
      Array.isArray(parsed.departments) && Array.isArray(parsed.positions) && Array.isArray(parsed.employees) &&
      Array.isArray(parsed.attendances) && Array.isArray(parsed.employeeAudits) && Array.isArray(parsed.leaveRequests) &&
      Array.isArray(parsed.accountLinkRequests) &&
      Array.isArray(parsed.shipments) &&
      Array.isArray(parsed.purchaseOrders) && Array.isArray(parsed.salesOrders) &&
      Array.isArray(parsed.productionOrders) && Array.isArray(parsed.workOrders);
    if (!okShape) {
      console.warn("[core] 持久化数据形状非法（version/字段集缺失），已重建种子数据");
      return null;
    }
    return parsed as FactoryDb;
  } catch {
    console.warn("[core] 持久化数据损坏无法解析，已重建种子数据");
    return null;
  }
}

export function createCore(deps: CoreDeps = {}): Core {
  const d = {
    storage: deps.storage ?? localStorageAdapter,
    eviction: deps.eviction ?? createOldestHistoryPolicy(),
    algorithm: deps.algorithm ?? aesGcmAlgorithm,
    hash: deps.hash ?? sha256Hash,
    vault: deps.vault ?? createPasswordVault(),
    random: deps.random ?? cryptoRandom,
    now: deps.now ?? (() => Date.now()),
    ticker: deps.ticker ?? {
      set: (cb) => {
        const handle = window.setInterval(cb, SHIPMENT_TICK_MS);
        return () => window.clearInterval(handle);
      },
    },
    locks: deps.locks ?? webLocksAdapter(),
  };

  const loaded = loadDb(d.storage);
  let db: FactoryDb = loaded ?? buildSeedDb();

  // 内部虚拟时钟（demo 生成期间覆盖，结束恢复真时钟）：core 机制，不出公共接口
  let clockOverride: number | null = null;
  const now = () => clockOverride ?? d.now();

  const kv = createMemoryKv(now);
  const inventory = createInventoryService(now);
  // 路网缓存（d9 G4b）：payload 经 setRoadNet 注入，图构建一次；po.audit 生成运货单路线时经 engine hooks 消费
  let roadGraph: RoadGraph | null = null;

  // engine 先于 auth 创建：会话吊销钩子延迟绑定（闭包到 dispatch 时才取 auth，避免 engine → auth 的循环依赖）
  const engine = createEngineService(inventory, now, d.random, {
    revokeUserTokens: (userId) => auth.revokeUserTokens(userId),
    getRoadNetGraph: () => roadGraph,
  });
  const sms = createSmsService(kv, d.random, now);
  const query = createQueryService();
  const audit = createAuditService({ now });
  const notifications = createNotificationService({ now });
  const demo = createDemoService({
    getDb: () => db,
    engine,
    now,
    realNow: d.now, // 未被虚拟时钟覆盖的真实注入时钟：demo 特调运货单 departedAt 用（G4b）
    random: d.random,
    setClock: (t) => {
      clockOverride = t;
    },
    persistGenerated: persistDb, // 生成成功立即落盘（W1 连带：内存与盘一致，锁内取最新无损）
    notifications, // S3：生成尾部补代表性演示通知
  });
  // 考勤演示数据生成器（D10）：ensure 三态（空→生成 / 跨工作日→重生成 / 新鲜→跳过），
  // 锚定真实时钟 realNow（虚拟时钟只属于 demo 单据生成）；仅展示数据直写集合不经命令总线
  const attendance = createAttendanceService({
    getDb: () => db,
    realNow: d.now,
    random: d.random,
    persistGenerated: persistDb, // 生成成功立即落盘（W1 连带，同 demo）
  });
  const auth = createAuthController({ getDb: () => db, storage: d.storage, hash: d.hash, vault: d.vault, sms, kv, random: d.random, now, demo, attendance, engine });

  /** 本页最近一次落盘的内容快照：锁内"取最新"的判据（W1）——盘上内容与之不一致 = 他页改写过 */
  let lastPersistedJson: string | null = null;

  /** 写入管线：序列化 → 超阈值压缩 → 再序列化 → 保存（D18）。
   *  写入灾难（配额满/存储被禁用）上抛：transport 管线内 → 500 + reloadDb 回滚（§4.7）；
   *  ticker 管线内由调用方兜底捕获（A15：此前未捕获异常每秒刷屏） */
  function persistDb(): void {
    let json = JSON.stringify(db);
    if (d.eviction.shouldEvict(db, json.length)) {
      db = d.eviction.evict(db);
      json = JSON.stringify(db);
    }
    lastPersistedJson = json;
    d.storage.set(STORAGE_KEYS.data, json);
  }

  /** 仅当他页改写了盘上数据时重载内存（W1 锁内"取最新"）：盘上内容 ≠ 本页最近落盘 = 他页写过 → reload；
   *  一致（含本页内存领先于盘的 ticker 节流进度等重算期数据）则保留内存态——无条件 reload 会冲掉未落盘进度，
   *  单标签页下运货单进度几乎不前进（每条写命令都打回盘上旧态）。丢失的进度本质是"重算可恢复"的
   *  （advanceShipments 按 updatedAt 绝对式补偿），真并发冲突时取他页最新优先。 */
  function reloadIfExternalChange(): void {
    const raw = d.storage.get(STORAGE_KEYS.data);
    if (raw !== null && raw !== lastPersistedJson) reloadDb();
  }

  function reloadDb(): void {
    db = loadDb(d.storage) ?? buildSeedDb();
  }

  // ── 多标签页跟随（C2）：他页写 localStorage 时本页内存 db 立即重载——杜绝"陈旧全量盲写"静默覆盖他页新数据。
  // storage 事件由浏览器保证只在本页以外的标签页写入时触发（本页 persistDb 不会自触发）；
  // key 过滤本项目数据键；清除（newValue=null）时 reload 即回种子，与启动自愈同语义。
  // 已知边界：重载只对齐内存 db，UI 快照不自动刷新（GIS 轮询自然恢复，普通列表页重查/导航后一致）；
  // 跨标签页写事务根治方案（Web Locks + 命令级"取最新-改-写回"持锁）见架构文档 §4.7，规划中。
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (e) => {
      if (e.key !== STORAGE_KEYS.data) return;
      reloadDb();
    });
  }

  // 首次加载（空 key 或损坏自愈）都把种子落盘（领域文档 §6；架构文档 §4.7 自愈语义）
  if (loaded === null) {
    persistDb();
  } else {
    lastPersistedJson = d.storage.get(STORAGE_KEYS.data); // 正常启动：当前盘上内容即内存来源（W1 判据基线）
  }

  const transport = createTransportService({
    getDb: () => db,
    persistDb,
    reloadDb,
    reloadIfExternalChange,
    storage: d.storage,
    algorithm: d.algorithm,
    random: d.random,
    now,
    engine,
    auth,
    sms,
    query,
    audit,
    notifications,
    locks: d.locks,
  });

  const session = {
    /** 会话凭证读取：登录后为 { token, user }（v1.2-r8）；无/损坏返回 null */
    read(): SessionPayload | null {
      const raw = d.storage.get(STORAGE_KEYS.session);
      if (raw === null) return null;
      try {
        const payload = JSON.parse(raw) as SessionPayload;
        return typeof payload.token === "string" && payload.user ? payload : null;
      } catch {
        return null; // 会话损坏视为未登录
      }
    },
    clear(): void {
      d.storage.remove(STORAGE_KEYS.session);
    },
  };

  // ── 运货单模拟时钟（d9 G4b）：创建即补偿推进一次（重开页面按 updatedAt 补齐进度），随后周期 tick ──
  // 补偿幂等（同 now 重算结果一致）故创建时不落盘；tick 内节流落盘 + arrived 跃迁立即落盘（写放大控制）。
  advanceShipments(db, now());
  let tickCount = 0;
  d.ticker.set(() => {
    tickCount += 1;
    try {
      const r = advanceShipments(db, now());
      if (r.arrivedCount > 0) {
        persistDb();
        return;
      }
      if (r.changed && tickCount % SHIPMENT_TICK_PERSIST_EVERY === 0) persistDb();
    } catch (e) {
      // 写入灾难兜底（A15）：ticker 不在 transport 管线内，此前 persistDb 上抛会成为未捕获异常每秒刷屏；
      // 内存进度照常推进（丢失的只是本拍落盘），下一拍重试
      console.error("[core] 运货单推进落盘失败（下一拍重试）", e);
    }
  });

  return {
    exchange: {
      handshake: () => transport.handshake(),
      send: (envelope: Envelope): Promise<ExchangeResponse> => transport.send(envelope),
    },
    session,
    setRoadNet(payload: RoadNetPayload): void {
      roadGraph = buildRoadGraph(payload);
    },
  };
}

// ── 公共类型面（深导入禁令下，外部类型引用一律经此转出）──
export type { SessionPayload };
export { FACTORY_ADDRESS } from "./domain/geo"; // 工厂收货点常量（d9 GIS 动线终点，客户端地图直接消费）
export { SHIPMENT_TICK_MS, SHIPMENT_TIME_SCALE, SHIPMENT_STATUS_LABEL } from "./services/shipment.service"; // 运货单模拟时钟常量与状态文案（G4b 动画消费）
export type { LockAdapter } from "./locks"; // 跨标签页写锁适配器（W1，测试注入 fake 用）
export type { RoadGraph, RoadNetPayload, RoutePolylineResult } from "./services/roadnet"; // 路网算法类型（G4a/G4b）
export type { MenuNode } from "./data/menus";
export type { PermissionDef, PermissionKind } from "./domain/permissions";
export { LEAVE_TYPES } from "./domain/types"; // D11：请假类型单一事实源（前端下拉消费）
export type {
  AccountLinkRequest,
  AccountLinkRow,
  Bom,
  BomLine,
  BomStatus,
  Attendance,
  DataScope,
  DeptScope,
  LeaveHalf,
  LeaveProfile,
  LeaveRequest,
  LeaveStatus,
  LeaveType,
  Department,
  Eco,
  Equipment,
  FactoryDb,
  GeoAddress,
  InventoryItem,
  InventoryMovement,
  Material,
  Employee,
  EmployeeAudit,
  EmployeeAuditOp,
  EmployeeDraft,
  EmployeeEducation,
  EmployeeGender,
  EmployeeProfile,
  Notification,
  NotificationKind,
  OperationLog,
  Position,
  PositionRank,
  ProductionOrder,
  PurchaseOrder,
  Role,
  SalesOrder,
  SessionUser,
  Shipment,
  ShipmentRoute,
  ShipmentStatus,
  Supplier,
  User,
  UserName,
  WorkOrder,
  WorkStatus,
} from "./domain/types";
export type {
  BusinessResult,
  ChangePasswordArgs,
  CommandType,
  EmpCreateArgs,
  EmpUpdateArgs,
  EmpAuditArgs,
  LeaveApplyArgs,
  LeaveAuditArgs,
  DeptCreateArgs,
  DeptUpdateArgs,
  PosCreateArgs,
  PosUpdateArgs,
  BindRoleArgs,
  BindPositionArgs,
  ExchangeResponse,
  QueryListArgs,
  RoleSaveArgs,
  SmsSendData,
  TransportMethod,
  UserCreateArgs,
  UserRevealPasswordData,
  UserResetPasswordData,
  UserUpdateArgs,
} from "./dtos";
