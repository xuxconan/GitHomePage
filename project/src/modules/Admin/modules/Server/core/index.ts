// Server/core 唯一出口（架构文档 §2 规则④）：外部只允许 import { createCore }，
// core 实例只交给 Admin/stub 客户端桩一次，controller 层拿不到裸实例——加密边界由构造保证。
// 启动加载：空 key → 写入种子；损坏 → 告警后重建种子自愈（非 500，§4.7）。
import type { Envelope, ExchangeResponse } from "./dtos";
import { createOldestHistoryPolicy, type EvictionPolicy } from "./data/eviction";
import { buildSeedDb } from "./data/seed";
import { DB_VERSION, localStorageAdapter, STORAGE_KEYS, type StorageAdapter } from "./data/storage";
import type { FactoryDb } from "./domain/types";
import { createAuthController, type SessionPayload } from "./controllers/auth.controller";
import { createDemoService } from "./services/demo.service";
import { createEngineService } from "./services/engine.service";
import { createInventoryService } from "./services/inventory.service";
import { createMemoryKv } from "./services/kv.service";
import { createQueryService } from "./services/query.service";
import { createSmsService } from "./services/sms.service";
import { createTransportService } from "./services/transport.service";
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
    const okShape =
      parsed !== null && typeof parsed === "object" &&
      typeof parsed.version === "number" &&
      typeof parsed.seq === "object" && parsed.seq !== null &&
      Array.isArray(parsed.materials) && Array.isArray(parsed.users) &&
      Array.isArray(parsed.purchaseOrders) && Array.isArray(parsed.salesOrders) &&
      Array.isArray(parsed.productionOrders) && Array.isArray(parsed.workOrders);
    if (!okShape) {
      console.warn("[core] 持久化数据形状非法（version/关键集合缺失），已重建种子数据");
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
  };

  const loaded = loadDb(d.storage);
  let db: FactoryDb = loaded ?? buildSeedDb();

  // 内部虚拟时钟（demo 生成期间覆盖，结束恢复真时钟）：core 机制，不出公共接口
  let clockOverride: number | null = null;
  const now = () => clockOverride ?? d.now();

  const kv = createMemoryKv(now);
  const inventory = createInventoryService(now);
  // engine 先于 auth 创建：会话吊销钩子延迟绑定（闭包到 dispatch 时才取 auth，避免 engine → auth 的循环依赖）
  const engine = createEngineService(inventory, now, d.random, {
    revokeUserTokens: (userId) => auth.revokeUserTokens(userId),
  });
  const sms = createSmsService(kv, d.random, now);
  const query = createQueryService();
  const demo = createDemoService({
    getDb: () => db,
    engine,
    now,
    random: d.random,
    setClock: (t) => {
      clockOverride = t;
    },
  });
  const auth = createAuthController({ getDb: () => db, storage: d.storage, hash: d.hash, vault: d.vault, sms, kv, random: d.random, now, demo, engine });

  /** 写入管线：序列化 → 超阈值压缩 → 再序列化 → 保存（D18） */
  function persistDb(): void {
    let json = JSON.stringify(db);
    if (d.eviction.shouldEvict(db, json.length)) {
      db = d.eviction.evict(db);
      json = JSON.stringify(db);
    }
    d.storage.set(STORAGE_KEYS.data, json);
  }

  function reloadDb(): void {
    db = loadDb(d.storage) ?? buildSeedDb();
  }

  // 首次加载（空 key 或损坏自愈）都把种子落盘（领域文档 §6；架构文档 §4.7 自愈语义）
  if (loaded === null) {
    persistDb();
  }

  const transport = createTransportService({
    getDb: () => db,
    persistDb,
    reloadDb,
    storage: d.storage,
    algorithm: d.algorithm,
    random: d.random,
    now,
    engine,
    auth,
    sms,
    query,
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

  return {
    exchange: {
      handshake: () => transport.handshake(),
      send: (envelope: Envelope): Promise<ExchangeResponse> => transport.send(envelope),
    },
    session,
  };
}

// ── 公共类型面（深导入禁令下，外部类型引用一律经此转出）──
export type { SessionPayload };
export { FACTORY_ADDRESS } from "./domain/geo"; // 工厂收货点常量（d9 GIS 动线终点，客户端地图直接消费）
export type { MenuNode } from "./data/menus";
export type { PermissionDef, PermissionKind } from "./domain/permissions";
export type {
  Bom,
  BomLine,
  BomStatus,
  DataScope,
  Eco,
  Equipment,
  FactoryDb,
  GeoAddress,
  InventoryItem,
  InventoryMovement,
  Material,
  EmployeeProfile,
  ProductionOrder,
  PurchaseOrder,
  Role,
  SalesOrder,
  SessionUser,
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
