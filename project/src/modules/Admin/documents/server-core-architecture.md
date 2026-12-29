# Server/core 架构方案 · v1.2（已冻结）

> 工厂模拟系统"模拟服务端"的实现方案。领域规则的唯一依据是已冻结的 [domain-state-machine.md](./domain-state-machine.md) v1.3（下称"领域文档"）；本文档只回答**怎么实现**：分层、目录、核心抽象、可测试性机制。
>
> **状态：已冻结（v1.2，2026-11-26）。** C1~C14 裁决已评审通过；此后架构变更必须先改本文档（变更记录登记）再改码。实施按 §11 切分执行。

## 目录

1. [目标与实施范围](#1-目标与实施范围)
2. [分层与依赖方向](#2-分层与依赖方向)
3. [目录结构与职责](#3-目录结构与职责)
4. [核心抽象](#4-核心抽象)
5. [数据与持久化](#5-数据与持久化)
6. [Admin/controller 层约定与登录页接线](#6-admincontroller-层约定与登录页接线)
7. [服务端组成对照表](#7-服务端组成对照表)
8. [测试规划](#8-测试规划)
9. [裁决记录](#9-裁决记录)
10. [明确不做](#10-明确不做)
11. [实施清单与提交切分](#11-实施清单与提交切分)

---

## 1. 目标与实施范围

领域文档 v1.2 新增了登录/短信验证码（D17）与库存历史压缩（D18），本方案对应扩展为两个实施阶段：

- **Phase A（本轮，服务端件）**：core 目录骨架 + 全量领域类型 + 纯数据模块（权限映射、转移表、种子、存储、压缩策略、**错误码表**）+ 命令总线 `dispatch` 管线贯通（`po:create` 样例端到端）+ 传输加密与短信验证码服务 + 烟测。
- **Phase B（随后，客户端接线）**：登录页 UI（双通道：账密 / 手机验证码，验证码回显"模拟发送"）、`Admin/stub` 客户端桩、路由守卫（未登录重定向登录页）、controller/ESLint 边界落地。
- **不含（后续 D2/D4~D6）**：其余命令的守卫/副作用全量实现与领域行为单测、各业务页面。

## 2. 分层与依赖方向

```mermaid
flowchart TD
    V[views<br>modules/*/views + 登录页] --> C[Admin/controller/*<br>编排 + Pinia model]
    C --> T[Admin/stub<br>客户端桩：持密钥加解密]
    T -->|"Envelope 加密报文"| API[core 传输层<br>handshake / send]
    API --> E[core/services<br>engine 总线 / inventory / query / sms / kv]
    E --> D[core/domain<br>types / transitions / permissions / error-codes]
    E --> S[core/data<br>storage / seed / 压缩策略]
    S --> LS[(localStorage)]
```

规则：

1. **依赖只许向内**：传输层 → services → domain/data；domain 零依赖（纯数据与纯函数，零 Vue/Pinia/DOM）。
2. **core 是框架无关的普通 TS**：不 import vue、pinia、vue-router——领域可被 vitest 裸测，这是"模拟服务端"的正当性（服务端本就不该知道 UI 框架）。
3. **加密/散列算法只有一份**：`core/security/`（`algorithm.ts` 可逆传输加密 + `hash.ts` 不可逆凭据散列 + `vault.ts` 密码密文——D39 演示例外，v1.2-r24）同时被服务端传输层与客户端桩 import——"前端引用一个前端文件，该文件引用加密文件来中转"（同进程模拟，天然免维护两套实现）。
4. **唯一出口**：外部只允许 `import { createCore } from ".../core"` 与 `import { transportStub } from "@/modules/Admin/stub"`；core 实例只交给客户端桩（stub）一次，controller 拿不到裸 core——加密边界由构造保证。ESLint `no-restricted-imports` 固化禁深导入（C2）。
5. **stub 只做连接**（C15，v1.2-r5）：stub 是传输层的模拟（= 真实项目的 HTTP client + 加密通道），只提供**通用加密请求** `request(method, args)`（含透明重握手重放）与**会话存储透传** `session.read()/clear()`（会话凭证由服务端签发落盘、客户端经此通道读取——core 实例仅在 stub，此透传是客户端读会话的唯一合法路径）。**业务语义封装（login/smsSend/queryList 等）归客户端各模块 apis 层，uuid/登录态等客户端状态归模块 controller/model（MVC）**——真实项目中 stub 相当于不存在，故 stub 内不得出现任何客户端或服务端业务逻辑。

## 3. 目录结构与职责

在用户既有 `controllers/ dtos/ services/` 之上补齐 `domain/ data/ security/`，并删除空占位 `controllers/model.ts`（数据模型归 `domain/types.ts`，依据冻结文档 §9；裁决 C5）：

```
Server/core/
├── index.ts                  # createCore() 装配 + 公共 API/类型唯一出口
├── domain/                   # 领域层：纯数据与纯函数
│   ├── types.ts              # 领域文档 §2 全部实体、状态枚举、FactoryDb 形状（权威类型处）
│   ├── error-codes.ts        # 业务错误码（0=成功，自 1001 起）+ 提示词——单一文件，前后端共用（C14）
│   ├── permissions.ts        # 权限点常量、COMMAND_PERMISSION 映射、hasPermission()/resolveDataScope()
│   └── transitions.ts        # 领域文档 §3 转移表白名单（纯数据表）
├── data/
│   ├── storage.ts            # StorageAdapter 接口 + localStorage 默认实现 + key/版本常量
│   ├── eviction.ts           # EvictionPolicy 接口 + 默认 OldestHistoryPolicy（D18）
│   └── seed.ts               # 领域文档 §6 种子（admin hash 预计算常量、phone）
├── security/
│   ├── algorithm.ts          # 可逆：CryptoAlgorithm 接口 + 默认 AES-GCM + XOR 演示实现（替换示例）
│   ├── hash.ts               # 不可逆：HashAlgorithm 接口 + 默认 SHA-256（凭据只比对不还原，C13）
│   └── vault.ts              # 密码保险库（D39 演示例外，v1.2-r24）：独立密钥的 AES-GCM 密文 seal/open，仅供超管查看密码
├── services/
│   ├── engine.service.ts     # dispatch 命令总线（§3.8 七步流程唯一实现处）
│   ├── inventory.service.ts  # 库存收发存唯一入口（出库守卫 I1、流水必记 I2）
│   ├── query.service.ts      # 查询/聚合（dataScope 过滤；本步交付通用 list）
│   ├── kv.service.ts         # 内存 KV：TTL + 惰性过期（Redis 语义模拟，§4.6）
│   ├── sms.service.ts        # 验证码：生成/TTL 5min/一次性/5 次尝试/60s 冷却（D17）
│   └── transport.service.ts  # 动态密钥握手 + Envelope 加解密路由（§4.5）
├── controllers/              # API 面：按资源分文件，薄壳（参数绑定 → dispatch）
│   ├── auth.controller.ts    # login（四要素）/ logout / currentUser（免权限点）；密码散列前置与加解密（createUser / resetPassword / revealPassword / changePassword，D39/D41）
│   ├── po.controller.ts      # 采购单命令入口（本步 po:create 端到端样例）
│   ├── so / mo / wo / eco / eq / sys.controller.ts   # 骨架空壳（TODO：引擎行为阶段补全守卫/副作用）
│   └── index.ts              # 汇总导出 api 对象
└── dtos/
    └── index.ts              # CommandContext / BusinessResult / CommandType / TransportMethod / Envelope / ExchangeResponse / 查询参数

Admin/
├── stub/
│   └── index.ts              # 客户端桩=纯连接层（C15）：通用加密 request（重握手重放）+ 会话存储透传 + 错误类型；无业务语义
├── controller/
│   ├── index.ts              # Controller 基类（defineProperty 转发：常量只读/模型可写）
│   └── error-codes.ts        # "客户端也存在的错误码对照文件"：re-export 自 stub（服务端同名单文件，免双维护）
├── modules/Login/            # 登录域（标准模块结构，登录路由 /admin/login 为 Admin 子路由）
│   ├── apis/index.ts         # 业务 API 封装：经 transportStub.request 调 auth.login（四要素+uuid）/sms.send/auth.logout
│   ├── controller/index.ts   # C：预填/手机号前置校验/发送验证码（uuid 落 model）/倒计时/登录/登出清 uuid/会话判定
│   ├── controller/model.ts   # M：reactive 表单态 + smsUuid（验证码绑定发送会话，内存态刷新失效）
│   ├── router/index.ts       # /admin/login 子路由
│   └── views/index.vue       # 登录页 V：只经 controller 读写
└── utils/                   # 共享工具层：format.ts（时间格式化）——Request 空占位已删（v1.2-r20）
```

## 4. 核心抽象

### 4.1 命令与上下文（dtos）

```ts
// §3.8 操作者上下文：登录后由会话快照构造
interface CommandContext { user: SessionUser }
// SessionUser = { id, username, roleIds, permissions, dataScope }（登录时从角色解析快照）

// 业务命令类型与权限点一一对应（auth.* / sms.send 免权限，不入本联合，分级见 §4.7 免权限清单）
type CommandType =
  | "po.create" | "po.confirm" | "po.receive" | "po.cancel"
  | "so.create" | "so.confirm" | "so.ship" | "so.cancel"
  | "mo.create" | "mo.release" | "mo.cancel"
  | "wo.create" | "wo.pick" | "wo.start" | "wo.report" | "wo.cancel"
  | "eco.create" | "eco.submit" | "eco.approve" | "eco.reject" | "eco.release" | "eco.cancel"
  | "eq.maintain" | "eq.resume"
  | "sys.reset";
// COMMAND_PERMISSION 以 satisfies Record<CommandType, Permission> 声明——
// 新增命令漏配权限点直接编译报错，"权限清单零遗漏"由类型系统保证（D13 的落地机制）。

// 统一返回：不用异常做控制流（C1）。业务码 0=成功、错误自 1001 起算（C14），
// 服务端只回错误码，提示词由前端读 error-codes.ts 显示（§4.7）
type BusinessResult<T> = { code: 0; data: T } | { code: BusinessErrorCode };

// 传输层走名：业务命令 + 免权限命令（auth.* / sms.*，分级见 §4.7 免权限清单）
type TransportMethod =
  | CommandType
  | "auth.login" | "auth.logout" | "auth.currentUser"
  | "sms.send"
  | "query.list";   // 查询路由（C10：查询同样走加密信封，免权限点但需登录态）
```

### 4.2 命令总线（engine.service.dispatch）

领域文档 §3.8 + §3 白名单的代码化，**七步固定管线**（传输层按方法路由：`auth.* / sms.*` → 对应 controller 免权限处理；其余 → dispatch）：

```
1 解析命令描述符（commandType → 资源/事件/权限点）
2 权限三查：ctx 必带 → hasPermission（纵向）→ dataScope 目标单据校验（横向）
3 create 分支（§3 create 约定：字段级校验直达）｜其余查转移表，未命中 → INVALID_TRANSITION（I3/I12）
4 守卫链（业务守卫：数量、库存、配额……GUARD_FAILED）
5 副作用执行（一律经 inventory.service 触碰库存；字段落账）
6 状态落账 + 【自动】转移检查（§3.3）
7 持久化（含压缩检查，§5）+ 返回 BusinessResult
```

任一步失败即中断返回 error，**不回滚也无法回滚**——副作用函数必须"先全部校验后统一落账"，引擎层在持久化前再断言一次 I1（负库存）兜底。失败一律映射为业务错误码（§4.7 全表），**不携带提示词**——服务端只回码，前端读 error-codes.ts 显示；持久化环节的写入灾难（配额满/存储被禁用）不上抛为业务码，由传输层转网络状态 500（§4.7）。

### 4.3 转移表数据化（transitions.ts）

§3 的六张转移表写成**纯数据**：

```ts
type TransitionRule = { entity: EntityName; from: EntityStatus[]; event: CommandType; target: EntityStatus };
export const TRANSITIONS: readonly TransitionRule[] = [ /* 与冻结文档 §3.1~§3.6 逐行对应 */ ];
```

- I3/I12 由总线查表结构性保证，不靠各命令自觉。
- **meta-test**：断言白名单 **28 行 + 自动转移 2 条 = 30**，与冻结文档逐行对应（PO 5 / SO 5 / MO 2+2自动 / WO 7 / EQ 4 / ECO 5）且无重复键。计数口径：领域文档中"双目标行"（receive/ship 的部分与收满）拆为两条规则；"非法"行与"长期挂起"不是规则，不进表；MO 的两条【自动】转移单独放在 `AUTO_TRANSITIONS`。

### 4.4 依赖注入（可测试性的根）

```ts
interface CoreDeps {
  storage?: StorageAdapter;          // 默认 localStorage；测试注入内存实现
  eviction?: EvictionPolicy;         // 默认 OldestHistoryPolicy；可替换（D18）
  algorithm?: CryptoAlgorithm;       // 可逆传输加密，默认 AES-GCM；可替换（C9）
  hash?: HashAlgorithm;              // 不可逆凭据散列，默认 SHA-256；可替换（C13）
  random?: () => number;             // 默认 Math.random；D16 成交价/D17 验证码注入固定序列
  now?: () => number;                // 默认 Date.now；D9 时间戳与全部 TTL 注入固定时钟
}
export function createCore(deps?: CoreDeps): Core   // Core = { exchange, session, ... }
```

六条可变外部性（存储、压缩、传输算法、散列算法、随机、时钟）全部可注入 → D2 领域单测完全确定性。

### 4.5 传输与加密（transport.service + security/algorithm.ts）

对"页面↔服务端报文加密、算法可替换、动态密钥"的实现：

```ts
// 算法接口（可注入替换，C9）；全异步，与 crypto.subtle 对齐
interface CryptoAlgorithm {
  name: string;
  generateKey(random: () => number): Promise<CryptoKeyMaterial>;   // 密钥材料（导出为 string 传输）
  encrypt(plain: string, key: CryptoKeyMaterial): Promise<string>; // 密文（base64）
  decrypt(cipher: string, key: CryptoKeyMaterial): Promise<string>;
}
// 默认实现 AES-GCM（crypto.subtle，随机 IV 前置密文）；另附 XOR+base64 演示实现，
// 作为"算法可替换"的活例与单测夹具——真实强度不构成安全边界，边界是权限校验（§4.2）。

// 报文信封：请求与响应两类
interface Envelope { keyId: string; payload: string }               // 请求：payload = 算法输出(JSON 报文)
interface ExchangeResponse { status: 200 | 401 | 500; body?: { code: number; data?: unknown } }
// 401/500 时 body 缺省（401 为明文信封，500 见 §4.7）
```

流程（对应你给的加密流程）：

1. 客户端桩启动后调 `exchange.handshake()`（**唯一明文端点**，类比 TLS 握手）→ 服务端生成动态密钥：`keyId` + 密钥材料，**内存 KV 持有（TTL 30 分钟）**，材料随握手响应下发；客户端桩内存持有，**不落 localStorage**（刷新页面即重新握手，密钥短命是常态）。
2. 此后所有命令/查询：桩用密钥加密 JSON 报文 → `exchange.send(envelope)` → 服务端按 `keyId` 取密钥解密 → 路由到 dispatch/query → 结果加密回传 → 桩解密。
3. 密钥过期/不识别/**解密失败**（密文被篡改同属此类）→ 服务端无法解密报文，响应也不能用该密钥加密——以**明文信封**返回网络状态 `401`（无业务码）；客户端桩据此重新握手并**重放原请求一次**（重放安全：解密失败发生在 dispatch 之前，服务端零副作用；**重放仍 401 则原样返回错误**，防死循环），对调用方透明。
4. 服务端不维护第二套算法：两端 import 同一份 `security/`（同进程模拟的本质便利）。

**算法二分类**（C13）：可逆 `CryptoAlgorithm`（`security/algorithm.ts`，传输报文加解密）与不可逆 `HashAlgorithm`（`security/hash.ts`，凭据散列：只落摘要、只比对、从不还原）分属两个接口两份文件——即使可逆算法被破译，密码仍不泄露（领域文档 D15）：

```ts
interface HashAlgorithm { name: string; digest(input: string): Promise<string> }   // 无解密接口——类型上表达"不可逆"
```

注意：种子里的 admin hash 常量与默认散列算法**强耦合**，更换 `hash` 注入须同步重算种子常量（单测把守一致性）。

**演示例外——密码可查看**（v1.2-r24 / 领域文档 D39，用户裁决）：为了能用员工账号登录测试，账户另存一份可逆加密的**密码密文** `User.passwordCipher`，供超管"查看密码"时解密显示。

- **密码保险库** `security/vault.ts`：`PasswordVault { seal(plain) → cipher; open(cipher) → plain }`，默认实现复用 `CryptoAlgorithm` 的 AES-256-GCM 原语，但**密钥独立**——保险库密钥是代码常量，与传输加密的动态会话密钥分钥，传输密钥被破译不影响密文，反之亦然。
- **密钥为何只能是常量**：种子是同步纯函数，种子账户的密文必须预计算成常量（与 admin hash 常量同理，单测把守一致性）；而模拟服务端运行在浏览器里，密钥对客户端本就不可保密——这是模拟架构的固有局限。**该密文的真实强度同样不构成安全边界**（同传输加密口径）；真实系统的密码不可逆，任何角色都查看不了，本能力仅用于演示环境。
- **加密前置 / 解密后置**：加密与散列一样是异步运算，命令总线是同步的。`user.create` 与 `user.resetPassword` 的密码在认证控制器里先散列、再加密，handler 同时落 `passwordHash` 与 `passwordCipher`；`user.revealPassword` 方向相反——命令总线完成权限点与管理范围校验并取回密文，认证控制器解密后才返回明文，密文不出服务端边界。
- **登录链路不变**：`auth.login` 仍只比对 `passwordHash`；`query.list` 的 `accounts` 资源恒剔除散列与密文，明文只能经 `user.revealPassword` 单条取回。

### 4.6 内存 KV 与短信验证码（kv.service + sms.service）——Redis 语义模拟

```ts
interface MemoryKv { set(key, value, ttlMs?): void; get(key): unknown | undefined; delete(key): void }
```

- **惰性过期**：读取时判 TTL，到期即视为不存在（事件驱动系统无时钟，惰性清理是正统做法，不是妥协）。
- `sms.service` 基于内存 KV 实现 D17 v1.5 全语义：`send(phone)` → 60s 冷却检查（业务码 1006）→ 生成 6 位码 + **随机 uuid**（注入随机）→ 存 `sms:code:{phone}`（TTL 5 分钟，附 uuid/尝试计数）→ **响应 data 直接回显验证码与 uuid**：`{ smsCode, uuid, expiresAt, cooldownSeconds, simulated: true }`，客户端界面标注"模拟发送"；`verify(phone, smsCode, uuid)`（由四要素 auth.login 调用）→ 校验 uuid 匹配/存在/未过期/未消费/匹配（业务码 1007），失败 5 次作废，通过即消费。**uuid 绑定发送会话**：由发起发送的页面内存持有（不落盘），登录时随请求回传——无 uuid/不匹配均判验证码错误，防截获验证码后在他人页面登录。
- 手机号未注册：demo 直接报 `VALIDATION "手机号未绑定账户"`；真实系统应"返回成功但静默不发"防枚举——话术要点写进演示脚本。
- 内存态重启即失效（验证码/密钥/冷却全清）——与 Redis 重启丢数据同语义，是特性不是缺陷。

### 4.7 错误码、提示词与网络状态码（error-codes.ts 单文件）

业务错误码**单文件**定义（`core/domain/error-codes.ts`），前后端共用：服务端只回错误码，前端读同一文件取提示词显示——提示词只维护一处。`0 = 业务成功`；错误码**四位分段制**（v1.2-r6，用户裁决）：**千位 = 业务域**，段内自 001 递增，每域至多 999；**新业务错误必须创建新码，禁止复用他码**：

| 业务码 | 名称 | 域 | 触发场景 |
|---|---|---|---|
| 0 | OK | — | 成功（`data` 携带结果） |
| 1001 | FORBIDDEN | 1 通用引擎 | 纵向/横向越权、无登录态（I13；UI 侧会话缺失/过期时回登录页） |
| 1002 | INVALID_TRANSITION | 1 通用引擎 | 状态机白名单未命中（I3/I12） |
| 1003 | GUARD_FAILED | 1 通用引擎 | 业务守卫不满足（库存不足、配额超限、数量不守恒等，细节走 detail） |
| 1004 | NOT_FOUND | 1 通用引擎 | 目标单据/实体不存在 |
| 1005 | VALIDATION | 1 通用引擎 | 通用参数校验兜底 |
| 1006 | UNKNOWN_COMMAND | 1 通用引擎 | 未登记命令（防御性兜底，正常不可达） |
| 1007 | NOT_IMPLEMENTED | 1 通用引擎 | 命令已登记未实现（引擎行为阶段交付前） |
| 2001~2005 | PO_* | 2 采购 | D2 采购命令落地时分配（供应商/行/物料校验等） |
| 3xxx / 4xxx / 5xxx / 6xxx / 7xxx | — | 销售/生产/工单/变更/设备 | 各域预留，命令落地时按域分配新码 |
| 8001 | AUTH_FAILED | 8 认证会话 | 登录信息不匹配（账号/密码/手机号，统一文案防枚举） |
| 8002 | LOGIN_FIELDS_INCOMPLETE | 8 认证会话 | 登录四要素字段不完整（服务端兜底） |
| 8003 | PHONE_FORMAT_INVALID | 8 认证会话 | 手机号格式不正确（服务端兜底） |
| 8004 | NO_SESSION | 8 认证会话 | 【已退役】v1.2-r8 起无会话统一 1001 FORBIDDEN；码位保留防复用 |
| 8005 | UNKNOWN_RESOURCE | 8 认证会话 | query.list 未知资源名 |
| 8006~8022 | USER_* / ROLE_* / PASSWORD_POLICY / PERMISSION_UNKNOWN | 8 认证与权限 | v1.2-r23 账户与角色管理（领域文档 §3.9，逐项见 `error-codes.ts`） |
| 8023 | PASSWORD_CIPHER_UNREADABLE | 8 认证与权限 | 查看密码时密码密文无法解读（密钥或密文损坏，v1.2-r24 / 领域文档 D39） |
| 9001 | SMS_COOLDOWN | 9 短信 | 验证码发送冷却中（60s） |
| 9002 | SMS_INVALID | 9 短信 | 验证码错误/过期/已消费/尝试超限/uuid 不匹配 |
| 9003 | PHONE_NOT_BOUND | 9 短信 | 手机号未绑定账户（真实系统应静默防枚举，demo 明确报错） |
| 9004 | PHONE_REQUIRED | 9 短信 | sms.send 缺手机号参数 |

**网络状态码**与业务码**分层**（信封顶层 `status` 字段）——本项目无真实网络，仅在**基础设施级**意外时启用：

| status | 场景 | 响应体 |
|---|---|---|
| 200 | 一切正常（**含业务失败**——失败信息在 body 业务码里） | `{ code, data? }` |
| 401 | 传输密钥无效/过期/解密失败（明文信封） | 空 |
| 500 | 模拟服务端未知错误：**存储适配器写入抛错**（配额满、存储被浏览器禁用）等基础设施灾难 | 空 |

两条精确化：①**localStorage 被清空 ≠ 500**——下次 `load()` 见空 key 自动重建种子（200 语义）；②**启动时数据损坏无法解析 ≠ 500**——`console.warn` 后重建种子自愈（损坏数据已不可读，重建是唯一出路且不构成"丢失可读数据"）。真正触发 500 的是"想写写不进"（运行期写入灾难）。想现场演示 500：浏览器设置里禁用站点存储再操作即可观察到写入失败。提示词文件兼收 status 层文案（如 500 → "模拟服务端未知错误，请重置演示数据"），保持提示词只在一处。

**错误提示分离与优先级**（D17 v1.5/v1.6）：登录场景两类错误分开提示——登录信息（账号/密码/手机号）不匹配 → **8001**；验证码（uuid/码/时效）不通过 → **9002**；**两类都对不上时优先提示验证码错误（9002 先验）**。登录信息错误**不消费验证码、不计尝试次数**（改对密码即可用原码重试，码 TTL 5 分钟兜底）。

**免权限三级清单**（与领域文档 §2.11 对应）：①免登录——handshake、auth.login（四要素：账号+密码+手机号+验证码）、sms.send；②免权限点但需登录态——auth.logout、auth.currentUser、query.list（无会话时 auth.currentUser 幂等返回 `code 0, data: null`）；③业务命令（CommandType 全集）——功能权限 + 数据权限全查。

**页面权限点只把守菜单与按钮，不把守查询接口**（C6 成文契约，2026-12-24 裁决）：`po:list` 等 11 个页面权限点的边界是**菜单可见性 + 按钮显隐（v-perm）**；接口层 `query.list` 对 12 类资源仅要求**登录态**，配合 `dataScope=own` 按 `createdBy` 收窄单据数据（materials/suppliers 等主数据不受限）。这是有意设计而非遗漏——跨模块查询依赖"任意登录账户可查"（例：GIS 地图 controller 拉 `purchaseOrders` 作计划线数据源，无 `po:list` 的用户也可见计划线，信息卡采购单分区才按权限分流，d9 G3 裁决）。已知例外：`movements` 无 `createdBy` 字段，own 数据范围对收发存台账不生效（own 用户可见全局流水）。若未来要收紧接口面，须先逐资源梳理跨模块查询依赖。

**多标签页跟随与跨标签页写事务**（C2 + W1，2026-12-24）：每个标签页持有独立内存 db，两层机制：①**写事务锁（W1）**——写命令（persistDb 条件全集：COMMAND_PERMISSION + auth.changePassword）经 `deps.locks.write` 持独占锁（Web Locks API `navigator.locks`，锁名 `factory-sim:data`，`core/locks.ts` 可注入）执行"**检测他页改写 → 取最新 → 执行 → 成功才落盘**"事务：锁由浏览器保证同源跨标签页互斥、持有者关闭自动释放。锁内重载用 `lastPersistedJson` 判据（盘上内容 ≠ 本页最近落盘 = 他页写过）**仅在必要时 reload**——无条件 reload 是错的：会冲掉本页内存领先态（ticker 节流的运货单进度等重算期数据），单标签页下进度每条命令都打回旧态。`navigator.locks` 不可用（极旧浏览器/非安全上下文）降级直通 + warn。手写 localStorage 锁已评估否决：检查/获取两步间 TOCTOU 竞态（两标签页同毫秒各自 getItem 均见"无锁"）、持有者死亡无恢复、读写锁在本场景无收益。②**storage 事件跟随（C2 兜底）**——他页落盘触发本页 `reloadDb()` 对齐查询面（数据键被清除时 reload 即回种子，与启动自愈同语义）；W1 落地后写命令自带他页改写检测，此通道主要服务查询感知与降级模式。连带决策：**demo 生成成功立即落盘**（此前只在内存：login 免权限不触发 persistDb——刷新即丢、重登重复生成，且与锁内取最新语义冲突）。已知边界：重载只对齐内存 db，**UI 快照不自动刷新**（GIS 1s/5s 轮询自然恢复，普通列表页重查/导航后一致）。

### 4.8 操作日志审计勾点（S1，2026-12-24）

**审计面**：`services/audit.service.ts` 的 `record` 由 transport 在 route 之后统一调用（唯一勾点，engine 命令面零感知）——命中清单才落账：业务命令全集（COMMAND_PERMISSION 键，含 user.create/resetPassword/revealPassword 等经认证控制器前置处理的命令）+ 身份事件（auth.login / auth.logout / auth.changePassword）。不记：query.list 与 sms.send（噪音）、demo 生成（demo.service 直调 engine 不经勾点，月度重建不灌合成日志——设计意图，勿"修复"）。

**记录即落盘**：业务失败在 route 内以 DomainError 抛出（fail()），send 的 `runRoute` 先把它转为 `{ code, data }` 结果再交勾点——**失败也记**（驳回/越权/校验失败/登录失败正是审计价值）。落盘条件由"成功"放宽为"**成功或已落账**"：写命令在 W1 锁内"执行 → 记日志 → 落盘"原子完成（失败命令零副作用，落盘只多日志行）；登录/登出在非写路径补落盘（登录成功的 demo 落盘仍由 route 内 persist 承担）。无效 token（1001）与登录失败记匿名（userId 空）。

**条目与查询**：`OperationLog { id LOG-xxxx, at, userId, displayName(快照), method, targetId(args.id 优先，缺省取成功结果 id), code }`——append-only 不删不改。查询资源 `operationLogs` 由 `log:list` 把守（**仅超管**：组点 `menu:sys-log` 与页面点双双超管专属，角色授予面拿不到——用户裁决）；排序白名单增 `at`。

## 5. 数据与持久化

- **DB 形状**（`domain/types.ts`）：`FactoryDb = { version, seq, materials, suppliers, shipments, boms, inventoryItems, movements, operationLogs, purchaseOrders, salesOrders, productionOrders, workOrders, equipments, ecos, users, roles }`；`seq` 为 PO/SO/MO/WO/ECO/MV/LOG/U/ROLE 九序列发号器；`inventoryItems[].openingBalance` 默认 0（D18 压缩折算用）。
- **双 key**（领域文档 §2.11）：数据 `factory-sim:data:v1`、会话 `factory-sim:session:v1`；`version` 字段预留迁移。
- **写入管线**：命令事务尾部 → 序列化 → 超阈值触发压缩 → 再序列化 → 保存。
- **容量越界压缩**（D18，`data/eviction.ts`）：

```ts
interface EvictionPolicy {
  name: string;
  shouldEvict(db: FactoryDb, approxBytes: number): boolean;
  evict(db: FactoryDb): FactoryDb;   // 纯函数：返回瘦身后的新 db
}
```

默认 `OldestHistoryPolicy`（阈值 4MB 写死，策略对象可注入替换）：循环淘汰直至低于阈值或无可淘汰——每轮选 `updatedAt` 最旧的**终态**采购/销售/生产单（生产单要求全部工单终态），删除该单及其**强关联闭包**（定义：以单据 id 为根的引用闭包——MO 的全部工单、被删单据与工单名下的全部流水），被删流水带方向净额折入对应物料 `openingBalance`；进行中单据、ECO/BOM/物料/设备/用户**永不删**；每轮上限 50 条防卡顿，`updatedAt` 相同时按 id 稳定排序（保证淘汰顺序确定、可复现）。三条边界行为：①循环到底仍超阈值（例如全是进行中单据）→ **放弃压缩照常保存** + `console.warn` 降级（数据完整性优先于容量）；②`seq` 发号器永不回退，删除不产生 id 复用；③体量估算用 `JSON.stringify(db).length`（近似值，阈值 4MB 相对约 5MB 的配额留有余量）。压缩后 I2 重放对账仍成立（领域文档 v1.3 已更新口径；触发/对账/保护名单/边界①②均有单测）。

## 6. Admin/controller 层约定与登录页接线

```
Admin/controller/<Module>/{controller.ts, model.ts}    # ERP/MES/PLM/SYS 同构
Admin/stub/index.ts                                    # 客户端桩（唯一持有 core 实例的模块）
Admin/views/login/...                                  # 登录页（Phase B）
```

- **controller.ts**：模块逻辑 = 经 transportStub 调命令 + 查询 + 映射视图模型；不碰 localStorage、不深导入 core、拿不到裸 core 实例。
- **model.ts**：Pinia store——state 为查询缓存 + loading/error；actions = 命令后**重新拉取查询**（pull 同步）；跨系统联动（L1~L5）零代码——所有视图读同一份 core 数据。
- **登录页（Phase B，v1.2-r3 交互定稿；v1.2-r5 模块化落地）**：登录域独立为 `modules/Login/`（标准模块结构，`/admin/login` 为 Admin 子路由）。分层：**views 只经 LoginController 读写**（表单态 reactive 于 model，smsUuid 存 model——验证码绑定发送会话、内存态刷新失效）；**apis 经 transportStub.request 调服务端**（连接层一般化请求，无业务封装）；会话判定 `HasSession()` 在 Login controller（读 session 透传，守卫复用）。交互规则不变："使用测试账号"一键预填；发送前置手机号格式本地拦截（不发请求）；验证码提示置于输入框上方；登录失败清空提示；60s 倒计时（UX 层，服务端冷却为准）。登录成功 → 跳转 /admin。路由守卫：未登录访问 /admin 子树（除 /admin/login）→ 重定向登录页；401 → 透明重握手；500 → status 文案提示。

## 7. 服务端组成对照表

回答"一般服务端有哪些部分、我们能模拟哪些"——真实后端组件与我们模拟件的映射（也是面试叙事素材）：

| 真实服务端组成 | 职责 | 我们的模拟 | 程度 |
|---|---|---|---|
| 接入层（Nginx/LB）+ TLS | 终止连接、传输加密 | `exchange` 信封加密 + handshake 动态密钥 | 语义模拟（无真网络/证书） |
| 应用层（controllers/services/domain） | 业务逻辑 | core 三层 + Admin/controller | **结构等价** |
| 数据库（MySQL/PG） | 持久化、事务、约束 | localStorage + "先校验后落账"事务性 + 种子/版本 | 语义模拟 |
| 缓存（Redis） | 会话、验证码、动态密钥、TTL、冷却 | `kv.service` 内存 KV：TTL + 惰性过期；验证码/密钥/冷却全放内存 | **语义等价**（重启失效同 Redis；无独立部署/共享/持久化） |
| 消息队列（MQ） | 异步任务、领域事件分发 | 暂以 pull 同步替代（命令后拉查询已满足联动可见性） | 未模拟，列为可选项 |
| 定时任务（cron） | 过期清理 | 惰性过期（读时判 TTL）——事件驱动系统无时钟的正统做法 | 语义模拟 |
| 认证授权中心（JWT/OAuth） | 登录、会话、权限 | auth.controller + 会话 + RBAC 命令面校验 | 语义模拟 |
| 网关限流/防重 | 防刷、防重放 | sms 冷却 60s、验证码 5 次尝试上限（服务端强制） | 语义模拟 |
| 对象存储/微服务治理/可观测性 | 文件、注册发现、日志指标 | 不模拟（console 日志仅此） | 不做 |

结论：**Redis 恰好是模拟性价比最高的组件**——它的典型用途（验证码、会话、密钥、冷却）本质是"带 TTL 的服务端内存态"，单进程内一个 Map + 惰性过期即语义等价；而独立部署、多实例共享、持久化这些部署属性不属于语义，不模拟。

## 8. 测试规划

单测目录镜像 src，落 `tests/unit/modules/Admin/Server/`：

| spec | 用例要点 |
|---|---|
| `core/seed.spec.ts` | §6 全量结构：5 物料及价格、3 BOM v1、3 设备 idle、admin（hash/phone/超管角色）、库存全 0 |
| `core/storage.spec.ts` | 内存适配器 roundtrip、空 key 自动种子、version、双 key 隔离、启动时损坏自愈（warn + 重建种子，非 500） |
| `core/permissions.spec.ts` | `["*"]` 通配、缺权拒绝、COMMAND_PERMISSION 与 CommandType 全覆盖（satisfies + 运行期断言） |
| `core/transitions.spec.ts` | 34 行与冻结文档 §3 逐实体对齐、无重复键、状态值合法 |
| `core/dispatch.spec.ts` | po:create 端到端：无 ctx 拒绝（I13 → 业务码 1001）、缺权拒绝、成功发号 `PO-0001`、失败零副作用 |
| `core/error-codes.spec.ts` | 业务码自 1001 连续无重号、每个码都有非空提示词、status 层文案齐备（401/500） |
| `core/sms.spec.ts` | 回显验证码、60s 冷却、TTL 过期（注入时钟）、一次性消费、5 次尝试作废、未注册手机号 |
| `core/crypto.spec.ts` | AES-GCM roundtrip、错误密钥解密失败、换 XOR 算法仍 roundtrip（替换性验证）、密钥 TTL 过期 → 401 → 重握手；SHA-256 散列不可逆（无解密接口）、种子 hash 常量与默认散列一致 |
| `core/eviction.spec.ts` | 注入小阈值触发压缩、openingBalance 折算后 I2 重放对账、进行中单据不被删、强关联闭包（子工单/流水）同删、循环到底仍超阈值时降级保存（边界①） |

Phase B：`stub.spec.ts`（handshake→加密往返、透明重握手）+ 登录页组件测试（双通道、倒计时、回显标注）。

## 9. 裁决记录

| # | 议题 | 结论 | 理由与备选 |
|---|---|---|---|
| C1 | 错误传递风格 | **Result 判别联合**（不 throw） | views 无需 try/catch 包裹一切，单测断言直观；错误 code 与领域文档 §3.8"领域错误"对应。备选 throw 贴近真实后端，但异常控制流在前端编排里噪音大 |
| C2 | core 封装边界 | 顶层 `index.ts` 唯一出口禁深导入 + **core 实例只交给客户端桩（Admin/stub）**，ESLint 固化 | 加密边界由构造保证（controller 拿不到裸 core），比纯约定可靠 |
| C3 | 转移表形态 | **纯数据表 + 总线查表**，meta-test 与冻结文档行数对齐 | I3/I12 结构性成立；文档↔代码一致性有测试兜底（作品集亮点） |
| C4 | id 类型 | 普通 string + 引擎统一发号，branded type 不做 | 本规模下转型噪音大于收益；发号器集中保证前缀。可选项，如需要可加 |
| C5 | 占位文件处置 | 删除空占位 `controllers/model.ts`，数据模型归 `domain/types.ts` | 冻结文档 §9 权威；用户三目录 controllers/dtos/services 全保留扩展 |
| C6 | 实施切分 | **Phase A 服务端件 / Phase B 登录页接线**，各自提交 | 服务端件独立可测；UI 接线涉及路由守卫，单独一笔便于回滚 |
| C7 | admin 凭据存储 | seed 内预计算 SHA-256 hex 常量（注释注明原文/算法） | 种子保持同步构建；备选运行时异步计算，多一条初始化路径不值 |
| C8 | 登录通道与验证码 | 双通道（账密/短信）；验证码假通道**服务端生成直接回显**，TTL 5min、一次性、5 次尝试、60s 冷却（全服务端强制）；会话存 localStorage，验证码/密钥/冷却存内存 KV | 你的需求原文落地；验证码/密钥是短命敏感态，落内存才有"Redis 重启失效"的正确语义；持久化它们反而制造安全假象 |
| C9 | 可逆传输加密与密钥 | `CryptoAlgorithm`（可逆）接口可注入：默认 AES-GCM，附 XOR 演示实现证明替换性；动态密钥握手发放、内存 TTL 30min、不落盘；密钥失效以**明文 401** 信封返回，客户端自动重握手并**重放原请求一次**（安全：解密失败发生在 dispatch 前，服务端零副作用）；握手是唯一明文端点 | 与你给的加密流程一致；真实强度不构成安全边界（边界是 §4.2 权限校验），文档如实标注——面试时这是加分话术而非遮掩点 |
| C10 | 加密覆盖范围 | **全部命令与查询报文**（除 handshake 外）经 Envelope 加密 | 你要求"上送和下发报文"全加密；数据量小，性能无虞 |
| C11 | 容量越界策略 | 接口 `EvictionPolicy` 可注入；默认 `OldestHistoryPolicy` 阈值 4MB 写死：删最旧终态单据 + 强关联（子工单/流水），净额折 `openingBalance` 保 I2；进行中单据与主数据永不删 | 你的需求原文落地；openingBalance 折算是"删审计流水不破坏对账"的正统解（领域文档 I2 已同步 openingBalance 口径） |
| C12 | Redis 语义模拟范围 | 模拟**语义**：TTL 内存 KV（验证码/密钥/冷却）+ 惰性过期；不模拟部署属性（独立实例/共享/持久化）；MQ 暂不做（pull 同步替代） | 见 §7 对照表；"无时钟下惰性过期是正统做法"是可讲的设计点 |
| C13 | 算法二分类（可逆/不可逆） | **凭据散列独立为 `HashAlgorithm`**（`security/hash.ts`，默认 SHA-256）：密码只落摘要、只比对、从不还原，与可逆传输加密分属两个接口两份文件——即使可逆算法被破译也不泄露密码；种子 hash 常量与默认散列强耦合，更换 `hash` 注入须同步重算（单测把守） | 你的需求原文落地；领域文档 D15 已同步修订（v1.3）。备选"一个接口带 optional decrypt"在类型上不诚实，否决。**v1.2-r24 修订（领域文档 D39，用户裁决）**：演示环境为超管另开"查看密码"能力——账户另存可逆加密的密码密文（`security/vault.ts`，密钥与传输加密分钥），仅经超管专属命令 `user.revealPassword` 解密返回；散列接口本身仍无解密方法、登录仍只比对散列，"从不还原"由绝对约束收窄为"鉴权链路从不还原"（§4.5 演示例外） |
| C14 | 错误码体系 | **单文件** `core/domain/error-codes.ts` 存业务码 + 提示词；`0 = 业务成功`、错误自 **1001** 起算（1001 FORBIDDEN / 1002 INVALID_TRANSITION / 1003 GUARD_FAILED / 1004 NOT_FOUND / 1005 VALIDATION / 1006 SMS_COOLDOWN / 1007 SMS_INVALID / 1008 INVALID_KEY / 1009 AUTH_FAILED）；服务端只回码不回提示词，前端读同文件显示；与网络状态码**分层**（200 业务信封 / 401 密钥失效明文 / 500 基础设施未知错误），提示词文件兼收 status 层文案。**v1.2-r5 结构化强化**：服务端 `fail(code, detail?, refId?)` 的用户提示词**自动取自 ERROR_MESSAGES[code]**——服务端代码禁止出现面向用户的提示词字符串字面量（结构上保证"提示词只在一处"）；动态上下文走 `detail`（调试/日志/单测用，不出服务端边界） | 你的需求原文落地；提示词只维护一处；500 语义精确化——清空 localStorage 与启动时损坏均自愈重建种子，仅**运行期写入灾难**（配额满/存储禁用）触发 500 |
| C15 | stub 分层纪律（v1.2-r5，用户裁决） | **stub 只做连接**：= 真实项目的传输层（HTTP client + 加密通道），仅提供通用加密 `request(method, args)`（透明重握手重放）与会话存储透传 `session.read()/clear()`；**业务语义封装（login/smsSend/queryList 等）归客户端各模块 apis 层**（经 request 调服务端）；**客户端状态（uuid/会话判定/表单态）归模块 controller/model（MVC）**——真实项目中 stub 相当于不存在，stub 内不得出现任何客户端或服务端业务逻辑；服务端逻辑一律留 Server/core。登录域示范落地：`modules/Login/{apis,controller,views,router}` + `Admin/controller`（Controller 基类 + error-codes 客户端桥） | 三条用户意见的结构化：①服务端/客户端逻辑不进 stub ②uuid 归客户端 MVC（Login model）③真实项目心智模型（删掉 stub 系统仍成立）。备选"stub 保留便捷方法当 SDK"会让业务渗入传输层，否决 |

## 10. 明确不做

MQ/领域事件流（pull 同步替代，列为可选后续）、HTTPS/真实证书与网络传输、多实例与服务发现、登录失败锁定/图形验证码（列为"规划中"角标）、持久化迁移工具（version 仅预留）、真实短信通道。

## 11. 实施清单与提交切分

| 阶段 | 内容 | 提交 |
|---|---|---|
| 0 | 两份文档冻结（领域 v1.3 + 架构 v1.2） | `docs: 领域文档 v1.3（算法二分类/错误码体系）与 core 架构方案 v1.2` |
| A1 | `domain/`（types/error-codes/permissions/transitions）+ `data/`（storage/eviction/seed）+ `security/`（algorithm/hash）+ `dtos/` | 与 A2 合并 |
| A2 | `services/`（engine 七步管线含 po:create 样例 / inventory / query / kv / sms / transport）+ `controllers/` 八件 + `index.ts` 装配 | `feat: Server/core 骨架与领域类型定义` |
| A3 | §8 的 9 个烟测 spec + `npm run test` + `type-check` 全绿 | 并入 A2 提交 |
| B1 | `Admin/stub` 桩 + 登录页 + 路由守卫 + controller 目录骨架 + ESLint 边界规则 | `feat: 登录页与加密传输接线` |
| C1 | 演示数据生成器（v1.2-r7 定稿）：`core/services/demo.service.ts` 经引擎命令面（登录用户上下文）按主链路串联 24 步命令生成演示数据集；**ensure 语义**——无单据 → 生成；有单据但最新时间早于一个月前 → 清除（就地重建种子）后重新生成；有单据且月内 → 跳过。**触发时机 = 登录成功后服务端同步执行**（auth.login 成功 → ensureDemoData → 返回会话，生成结束才返回登录成功）；生成失败仅 `console.error` 不阻断登录 | 用户需求落地；经命令面保证状态机/流水/配额合法（数据可直接重放对账）；时间用**预算制虚拟时钟**（core 内部 `clockOverride`）保证后流程时间不早于前流程 |

---

## 变更记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-29 | v1.2-r49 | **全仓审查修复批**：①P1-1 新增登录态 `roleNames` 查询（部门页角色名不依赖角色管理范围/role:list）；超管 `roles` 查询含 `role-superadmin`（角色页隐藏其编辑/删除，仅留关联职位）；账户页可管理角色数排除超管角色②P1-2 `pos.bindRole`/`role.bindPosition` 增 `canManageRole` 校验③P2-1 `LeaveStatus` 增 `invalidated`：直属领导变更/领导离职/账户删除时 pending 单失效并聚合通知，approved 永不失效；`leave.audit` 拒绝已离职审批人④P2-2/P3-3.1 统一有效账户校验（`domain/leader.ts`）；`user.delete` 清关联员工 userId、失效领导 pending 请假、待办改派超管、禁止删超管账户；辞退通过停用非超管关联账户并清 userId/吊销 token，超管账户豁免⑤P2-3 员工档案为主：编辑通过同步账户 displayName/phone（用户名/密码/角色不变，审批前重查手机号冲突）；`user.create(employeeId)` 强取员工档案；`user.update` 已关联员工拒绝改姓名/手机号（8045）⑥P2-4 HRM 员工页补超管档徽标/筛选/统计⑦P3-1 待审批审计提案引用部门/职位禁止删除（8036/8039）⑧P3-2 Oplog 补新命令标签与类别⑨P3-3.2 `dept.update`/`pos.update` 拒绝移动（8044）⑩P3-3.3/4 直属领导新规则：非 rank4 必选、候选=本部门/直属上级部门 rank>=2 在职有效账户且持 leave:approve、禁选自己下级（防环）、HRM 选部门后启用、种子 8 处 leader 修正、DB_VERSION 16⑪共享常量 RANK_TEXT/LEAVE_HALF_TEXT/WORK_STATUS_META 收口、ESLint 清零；门禁 89 文件 731 用例全绿 + type-check/eslint 零 |
| 2026-12-28 | v1.2-r48 | **D12 修订：超管档 4 档 + 部门管理树状重构 + 超管账号/关联收紧**（用户裁决）：①**超管档**——`PositionRank 1\|2\|3\|4`（4=超管），种子 `POS-01 厂长 rank4`，`DB_VERSION 14→15`；4 档不可新建/不可升档（仅种子厂长持有）；受保护职位档位锁定 4；超管 `deptScopeOf` 恒为全部门 + 全职位（`maxRank=4`），不随关联职位收缩②**关联约束**——`role.bindPosition`：`role-superadmin` 只能绑定 4 档职位且仅超管本人可切换、不可取消；普通角色不可绑定 4 档；`pos.bindRole` 4 档不可从职位侧改关联；新增 8043 `SUPERADMIN_POLICY_VIOLATION`③**账号**——`emp.audit` create 遇到 4 档/超管关联职位不自动建号、不写待办、不发领导建号通知、跳过手机号自动建号预检；`user.create` 含 superadmin 角色拒绝、`user.update` 超管角色成员不可变、`createAutoAccount` 防御拒绝；前端账户页不提供超管角色选项④**前端**——Dept 页统一树（部门可展开收起、职位叶子无新增、弹窗去掉上级/所属部门选择、新增只挂部门行；移动改为删除重建，非空删除显示 8036/8039）；Role 关联职位候选按 4 档分流；HRM/Dept `RANK_TEXT` 增 4；`page.scss .doc-list__receive-field` 增 select 样式统一下拉框⑤测试：org/account-link/seed/employee/Dept/RoleLink/Account specs 更新；门禁 89 文件 719 用例全绿 + type-check 零 |
| 2026-12-28 | v1.2-r47 | **D12 部门职位管理、角色关联与员工账号联动实施收官**（S0~S4 五笔至 e0b7d7b）：①**数据**——`Employee.pinyin/leaderId`、`Position.roleId`、`AccountLinkRequest` 集合 + `AccountLinkRow/DeptScope` 类型、seq `dep/pos/al`、`DB_VERSION 14`、种子 18 员工拼音 + 11 角色↔职位关联（POS-08/11/12 留空演示待办）+ 超管 EE-0001 `leaderId=null`、错误码 8033~8042、权限 +3（`menu:sys-dept`/`dept:list`/`dept:manage`，入 SYS_MANAGEMENT）、菜单 32→33 页②**服务端**——`domain/org.ts`（deptSubtreeIds / protectedPositionIdOf / deptScopeOf：未关联职位只读、部门子树、rank 严格小于、超管含自身受保护职位特例）、`org.service`（部门/职位 CRUD 与删除守卫、员工/职位占用 8036/8039；`pos.bindRole`/`role.bindPosition` 双向 1:1 原子、占用 8040；删除角色/职位清理关联；超管关联保护 8041；根部门仅改名 `parentId=null` 合法）、`auth.menus` 无直属领导隐藏 `leave:apply`（超管亦生效）+ `filterMenus hidden`、`account-link.service`（`uniqueUsernameOf` 拼音+冲突序号、`hasSysAccountAdmin`、`resolveAccountLinkLeaderUserId` 沿 leaderId 链找有账号且持 `user:create`+`role:create` 或通配者兜底超管、`createAutoAccount`、`appendAccountLinkRequest` 去重、`completeAccountLink`）、`emp.audit` 通过入职：职位已关联角色→自动建号回写 userId；未关联→写领导待办 + 通知（`NotifyDraft[]` 多条扩展）；`user.create(employeeId)` 关联并移除待办、不生成待分配行；员工手机号与账户冲突校验 8008；`accountLinkRequests`/`deptScopes` self-scope 查询③**前端**——SYS 部门管理页（部门树/职位表/范围只读提示/部门·职位 CRUD/关联角色弹窗/受保护标签）、角色页「关联职位」列+弹窗（超管角色不可取消关联）、账户新建页「关联员工」下拉（待办自范围、自动回填姓名手机号、提交带 employeeId）、通知 `employeeAccount` → 新建账户页、ESS 请假列表无领导隐藏发起按钮、Login 清理链增 DeptController④**测试**——org.spec 9 + account-link.spec 5 + Dept.spec 5 + RoleLink.spec 2 + AccountLink.spec 2 + 存量适配；门禁 89 文件 717 用例全绿 + type-check 零；上线待用户确认 |
| 2026-12-28 | v1.2-r46 | **D12 部门职位管理、角色关联与账号联动设计立项**（d12-org-role-account.md 冻结）：SYS 部门管理（部门/职位动态 CRUD + 范围严格小于 + 超管自身关联特例）、职位↔角色 1:1 关联（Position.roleId + 双向命令）、员工姓名拼音字段（自动建号用户名取拼音+冲突序号）、员工入职账号联动（职位已关联角色自动建号 / 未关联则领导链查找 + accountLinkRequests 待办 + 通知）、DEPT_IN_USE 等 8033~8042、无领导隐藏请假申请、DB_VERSION 14 规划；按 S0~S5 实施 |
| 2026-12-27 | v1.2-r45 | **D11 ESS 请假系统实施收官**（S0~S4 六笔至 404aa1f）：①**数据模型**——WorkStatus rest→leave、`Employee.annualLeaveDays(10)/leaderId`、`LeaveRequest`/`LEAVE_TYPES`（扩展9类）/`seq.lv`/`leaveRequests`、`DB_VERSION 12→13`、种子直属领导映射②**服务端**——`domain/leave.ts` 半天格纯函数（09–12/13–17 跳周末、重叠格集合、活跃段、nextBoundaryAt、递归下级）、`leave.service`（`leave.apply` 字段/员工/领导/重叠校验；`leave.audit` 单级直属领导审批+年假扣减 max0；`syncLeaveWorkStatuses`）、传输方法 `leave.sync`（免权限点写方法不进审计）、`leaveRequests`（self+递归下级）/`leaveProfiles`（self 年假+领导）查询、通知规则 leave.apply/leave.audit、错误码 8028~8032、权限 +4 点（menu:portal-leave/leave:apply/list/approve，menu:portal dependsOn 同步）、菜单 29→32 页③**HRM/DTWIN 适配**——员工表单直属领导下拉（候选=在职有账户员工，排除本人）、移除在岗状态编辑（emp.update 不再收 workStatus）、状态/文案改 在岗/请假/已离职、HRM 年假列与详情④**ESS 请假三页**——Apply/List/Approve（剩余年假、直属领导审批留空占位、可审批行进审批页/其余详情抽屉、通过/驳回确认）⑤**同步调度**——Admin 壳挂载/登录成功/请假操作后触发 leave.sync + nextBoundaryAt 定时器，Reset 清理⑥测试 84 文件 693 用例全绿 |
| 2026-12-27 | v1.2-r44 | **D11 ESS 请假系统设计立项**（d11-ess-leave-system.md 冻结）：ESS 请假三页（申请/列表/审批）+ 服务端请假域（LeaveRequest/leave.apply/leave.audit 单级直属领导审批/leaveRequests·leaveProfiles 查询/leave.sync 在岗状态同步）+ 员工表新字段（annualLeaveDays/leaderId，HRM 表单可选直属领导）+ WorkStatus rest→leave 且撤销 HRM 编辑在岗状态 + DB_VERSION 13 规划；按 S0~S6 实施 |
| 2026-12-27 | v1.2-r43 | **D10 审核 UI 修订（用户裁决，S6 返工）**：①审核入口从列表上方独立面板移入员工详情抽屉（对齐 ERP 审核风格）：待审批条目留在列表（待审批·入职/编辑/辞退徽标），点开详情看审核内容，底部统一 审核通过/审核驳回（emp:audit + CanAudit；裁决后收起抽屉）②**新建改空壳行**：emp.create 员工表只建 `id + approvalId`（其余占位空值），提案全量在 employeeAudits；employees 查询投影对 op=create 行以提案数据覆盖展示并附 pendingOp=create；**DTWIN 3D 雇员层与宿舍面板同步过滤 pendingOp=create**（待审批入职不出现）③**编辑**：审批人持 audits 快照时详情展示提案值、变更字段高亮（原值删除线 → 新值警示色），非审批人看员工行原值④**辞退**：详情显示员工表信息（无 diff）⑤测试：hr.spec 空壳行/投影改写 + Emp.spec 详情审核 4 例 + DTWIN pendingOp 过滤；门禁 81 文件 668 用例全绿 |
| 2026-12-27 | v1.2-r42 | **D10 考勤两页 + 员工编辑/辞退 + 人事审批流**（d10-hrm-attendance-approval.md 落地，S2~S7 六笔至 f1e17c1）：①**考勤**——Attendance 实体（employeeId + 编号/姓名/at 快照，seq.att）+ attendance.service ensure 三态（登录触发、锚定真实时钟、最近 10 个完整工作日跳过双休不含今天、迟到/早退/漏卡/误刷四类异常随机注入；直写集合不经命令总线/审计勾点）②**权限菜单**——att:list/att:status + menu:hrm-att 考勤管理组（菜单 27→29 页，att:list 把守 attendances 资源；顺带去重 QUERY_RESOURCES 重复 employees）③**审批流**——employeeAudits 集合 + Employee.approvalId + WorkStatus.resigned；emp.create 改待审批、emp.update/emp.dismiss 提案（员工行保持原值）、emp.audit 裁决（通过覆盖/置已离职、驳回清关联、create 驳回真删）；守卫 8025/8026/8027（8xxx 段名扩「人事」）；employees 投影剔除待审批 create 行 + pendingOp 徽标字段；employeeAudits 资源（emp:audit 把守）；通知规则 emp.audit（fanOut 增 result 入参）；user.create 同步行 approvalId null 直建不入审批流④**职责分离**（用户决议）——emp:edit/emp:dismiss 归人事管理员、emp:audit 归业务经理（种子按排除集拆分；业务经理不再覆盖人事管理员，其角色/账户归超管直管）⑤**前端**——moment 依赖 + FilterBar date 扩展 + HRM/modules/Att 两页（记录页筛选 / 状态页 deriveDayStatus 纯函数复合状态显示）+ Emp 档案页编辑/辞退/审批面板/徽标/在岗状态筛选；DTWIN 宿舍/雇员层过滤 resigned + 文案三态 ⑥`DB_VERSION 10→11→12`⑦测试：attendance.spec 9 + hr.spec 审批 5 + Att.spec 14 + Emp.spec 12 + meta 同步，81 文件 665 用例全绿 |
| 2026-12-26 | v1.2-r41 | **方案 B 双写过渡完结：User 过渡字段删除**（H3b 批，DTWIN 已随 r38 资源切换消费真实体并稳定）：①`User.employeeNo/workStatus` 字段删除（工号与在岗状态是"人"的属性，归属雇员主档 Employee；User.phone/displayName 为登录凭据与字典用途不可删）②种子 `user()` 助手与 `user.create` handler 同步收敛——雇员行工号随雇员 id（EE 序号）生成，与种子口径一致（连带修复：H1 同步行工号误用 U 账户 id 序号，由本批断言当场拦截）③Account 账户管理页删"工号/工作状态"两列与抽屉对应行（WORK_STATUS_META 消费移除；信息完整版在 HRM 员工档案页）④`DB_VERSION 9→10`⑤测试：employee.spec 种子工号用例切雇员主档 + "账户侧不再携带"断言、permissions.spec User 字面量、Account.spec 表头断言、storage/eviction 版本与计数 |
| 2026-12-26 | v1.2-r40 | **DTWIN 宿舍/雇员卡信息增强**（H3a 批，用户裁决"员工信息显示更多信息"；employees 真实体投影全字段就绪后免费解锁）：①**雇员详情卡扩展**——姓名+工号（D43 原有两行）外增部门/职位（经部门/职位字典翻名，字典未及装载时回显 id 兜底）/性别·年龄（"男 · 32 岁"）/学历/在岗状态五类信息；**不含薪水/住址**（大屏观感与隐私，虽有 employee:list 准入收口）②**宿舍行部门后缀**——宿舍行从"姓名 + 工作状态"扩为"姓名（部门）+ 工作状态"③**数据面**——`EmployeeProfile` 契约升格为 `Employee & { displayName }`（真实体全字段，r30 窄投影退役）；DTWIN apis 增 departments/positions 字典查询（域内自治 C15），雇员装载/宿舍面板展开前 `EnsureDicts` 拉取一次（失败静默、翻名兜底回显 id）④DTWIN controller.spec 两处 employeeDetail 断言适配（含字典兜底路径） |
| 2026-12-25 | v1.2-r39 | **HRM 员工档案页落地 + 占位页退役**（H2 批，页面实施；H1 服务端见 r38）：①**菜单/权限**——menu:hrm-home 组名改"员工管理"，员工档案页（`emp:list`，路由 `hrm/emp/list`，组件 `HRM/modules/Emp/views/List.vue`）替换占位页；`hr:view` 权限点删除、menu:hrm/menu:hrm-home dependsOn 切 `emp:list`（依赖封闭同 menu:dtwin）；S0 占位页组件删除（菜单 27 页不变，一退一进）②**员工档案页**——全员主档列表：部门/档位双筛选（待分配以哨兵值 `__pending__` 支持独立筛选项）、首字头像占位（photo 占位字段恒空串）、stats 四卡（总数/管理档/主任档/基层档）、FormDialog 录入（**全字段人工填写**——姓名/电话/部门/职位/住址/年龄/性别/薪水/学历人工输入、证书顿号分隔可选；职位级联只列所选部门 + 客户端预检拦截；H2 修订：随机生成仅属于种子初始数据，业务录入零随机——emp.create 随机逻辑与证书池/薪水带常量删除）+ DetailDrawer 完整档案（住址/证书/在岗状态/工号）③**清理链**增 EmpController；架构文档变更记录 v1.2-r39 |
| 2026-12-25 | v1.2-r38 | **HRM 实体化服务端基建：部门/职位/雇员三实体落地**（H1 批，用户裁决；菜单/页面随 H2）：①**数据**——`Department { id DEP-xx, name, parentId }` 静态部门树（8 部门，v1 无 CRUD）、`Position { id POS-xx, name, deptId, rank }` 静态职位 14 个（rank：1 基层/2 主任/3 管理员；职位恒叶子）、`Employee` 雇员主档 18 行（EE-xxxx 发号；name/phone/photo 占位字段/deptId/positionId/address(供应商世界观地址池快照)/age 18~50/gender/salary(档位基准带)/certificates(按职位档位证书池)/education(基层专科\|本科随机、主任以上本科\|硕士随机)/userId(工人 null)/workStatus/employeeNo）（DB_VERSION 8→9）②**准入规则落地（用户裁决）**——员工数据归人事部：`menu:hrm` 子树（含 employee:list 自 menu:sys 归队 + 新增 emp:list/emp:create 管理类两权限点）仅"更上级的管理员"（业务经理 level 3）+ 人事管理员持有，三部门管理员收回；种子增 role-hr-admin/role-hr-assistant 两角色 + U-010 何敏/U-011 苏晓两账户（11 账户）③**命令**——`emp.create`（人事录入：姓名/电话/部门/职位人工填，随机展示字段服务端生成——地址取供应商池/年龄 18~50/性别/薪水档位基准带/证书按池概率（操作工 40%、质检员必有、主任/管理员 60%）/学历按档位；userId 恒 null）；`user.create` 同步生成"待分配"雇员行（deptId/positionId 空串、salary 0，方案 B：账号↔雇员 id 关联，User.employeeNo/workStatus 双写过渡、DTWIN 切换稳定后删）④**查询**——`employees` 资源切换真实体全字段投影（附 displayName 兼容字段，DTWIN 宿舍零改动；含薪水故 employee:list 把守、准入随 HRM 收口）；新增 `departments/positions` 登录态资源（表单下拉用）⑤人事部两层（用户裁决）：人事管理员（有账户）+ 人事专员（基层可接触系统，v1 仅 ESS）——区别于车间工人（无账户）⑥新增 hr.spec（9 用例）：校验矩阵/随机规则采样/档位差异/W1 原子/准入收口/user.create 同步/查询面；meta 断言同步（ALL_COMMANDS/noTarget/管理类分域 I17 重写/seq/users/roles 计数） |
| 2026-12-25 | v1.2-r37 | **全子系统主题色无例外化**（S5.5 批，用户裁决：主题色=子系统记忆点，规则一致不存例外）：①**规则修订**——主题色硬约束从"任意两主题距离 ≥40°"放宽为"**每个子系统 vs 主界面 ≥40°**（记忆点）+ **子系统两两 ≥25°**（同族可近，防重色下限）"，themes.spec 断言口径同步 ②**色板 4→8 键**——ESS 青绿 90°（#85b950/#add08a）、DTWIN 金 60°（#b9b950/#d0d08a，大屏黑金工业感）、GIS 朱红 5°（#b95950/#d0938a，物流动线红）、HRM 品红 300°（#b950b9/#d08ad0，占位页即配、真 HR 落地继承）；`:export` 增 16 键（8×4），theme-<sys> class 由 App.vue 按 sysPath 自动生效，组件零改动 ③连带：两处 HSL→RGB 通道换算错值由数学断言当场拦截修正（ESS 初值 #50b985 实为 150° 与主界面撞色、HRM 初值通道错位）——同基调异色相的数学断言正是这类人工换算错误的防线 |
| 2026-12-25 | v1.2-r36 | **NavBar 通知铃铛**（S5 批，用户裁决要做；S3 服务端见 r34 / S4 页面见 r35）：①**展示**——用户区昵称左侧铃铛（🔔 emoji + 主题色药丸徽标，99+ 封顶），未读数 = NotifController.Notifications 未读计数；显隐 = 会话有效 && 持 notif:view（全员种子角色均持有；无 ESS 权限会话不渲染）②**数据面**——与通知中心共用 NotifController 单例快照：页内标已读/全部已读后 badge 自动跟上（同一响应式快照，零额外联动代码）；新增 `Refresh()` 静默重查（A7 对齐 Shipment.Refresh，不动页内 Loading）③**轮询**——会话有效期间 30s 静默拉取（登出/失效停表；ResetAll 清快照 badge 归零）；**路由切换即刷新**（通知页标已读后返回其他页面 badge 立即跟上；通知中心页路径豁免防双拉——页面自身有装载查询）④点击铃铛跳通知中心（ess-notif-center，路由由菜单表驱动注册，有权限必有路由） |
| 2026-12-25 | v1.2-r35 | **ESS 个人工作台 + 通知中心两页落地**（S4 批，页面实施；S3 服务端见 r34）：①**菜单/入口**——MENU_TREE 增 ESS 子树（工作台 → `ess/workbench`、消息通知 → `ess/notif/center`，菜单 25 → 27 页）；壳页入口 ESS 插**最前位**（用户裁决），入口顺序 ESS→ERP→MES→PLM→HRM 占位→DTWIN→GIS→SYS ②**Notif 通知中心**——self-scope 列表（默认只看未读，FILTER_INITIAL）+ 全部已读（全已读自动禁用）+ 行点击即计已读（未读行触发 markRead 并整体重查，已读行零请求）+ 详情抽屉关联单据跳转（REF_ROUTES 六类映射 po/so/mo/wo/eco/user，v-perm 按目标列表权限显隐）③**Workbench 个人工作台**——问候区（会话昵称）+ 三统计卡（未读/待我审核/近 30 天我发起）+ 待办段（pending 快照 + 会话审核权限显隐分段；创建人经名字字典翻名；无任一审核权限整段隐藏）+ 我发起（createdBy=CurrentUser().id 收窄，PO/SO/MO/WO 四类合并最近 8 条）+ 快捷入口按钮组（审批/发起/工单执行/通知中心按权限过滤）；派生纯函数导出直测（deriveTodo/deriveMine/deriveStats）④会话清理链增 EssWorkbench/EssNotif 两 controller；CurrentUserId 取 CurrentUser()（非响应式但派生以 reactive 快照为依赖，装载/清理链触发重算时读到的都是当次会话，NavBar 昵称残留问题在此不成立） |
| 2026-12-25 | v1.2-r34 | **ESS 站内通知服务端基建**（S3 批，用户裁决 ESS=Employee Self-Service 全员可见；菜单/入口随 S4 页面同批登记）：①**数据**——`Notification { id NT-xxxx, recipientId, kind(audit/state/account), title(快照一次成型), refType?, refId?, createdAt, read(唯一可变) }` + `notifications` 集合 + `seq.nt`（DB_VERSION 7→8）②**通知服务**——新增 `services/notification.service.ts`：`NOTIFICATION_RULES` 规则表数据驱动（v1 共 9 条：po/so/mo.audit 通过驳回按落账状态分文案、mo.release、so.ship 行明细文案、eco.approve/reject/release、user.resetPassword 通知目标人），transport 后置勾点**仅成功命令** fanOut（驳回类通知由规则读落账状态产生——audit(pass=false) 本身是成功命令；W1 锁内与命令同盘原子）；操作者=收件人跳过（不自我通知）；title 派生时一次成型不随单据漂移 ③**命令面**——`notif.markRead`/`notif.markAllRead` 免权限点、需登录态（self-scope 沿 auth.changePassword 先例）：他人通知视同不存在（NOT_FOUND 1004 不泄露存在性）、markAllRead 只触自己收件；两命令入 transport isWrite 集合；**刻意不入 S1 审计面**（已读回执属 UI 态，逐条入账会灌爆日志）④**查询**——资源 `notifications` 免权限点需登录态，恒按 recipientId=当前会话过滤（self-scope 特判，不走 dataScope——收件人语义优先于 createdBy 惯例），排序沿用 createdAt 白名单 ⑤**权限**——`menu:portal`/`menu:portal-workbench`/`workbench:view`/`menu:portal-notif`/`notif:view` 五点全员（非管理类非超管专属，种子 PORTAL_SHOWCASE=subtreeOf 授予全部 8 个非超管角色，同 DTWIN/GIS 先例）；通知数据接口与 notif.* 命令免权限点（self-scope 恒按会话身份收窄）⑥**demo**——生成尾部补 4 条代表性通知（3 未读+1 已读，直走 append——demo 直调引擎不经勾点，与"事件只来自真实命令"语义不冲突；重建分支随种子清空重补） |
| 2026-12-25 | v1.2-r33 | **SYS 交易监控/操作日志两页落地**（S2 批，页面实施；S1 服务端见 r32）：①**菜单树**——SYS 增两组两页：交易监控（`menu:sys-tx`，管理类）→ 交易总览（`tx:view`，路由 `sys/tx/overview`）、操作日志（`menu:sys-log`，超管专属）→ 日志查询（`log:list`，路由 `sys/log/list`）；菜单 23 → 25 页 ②**Oplog**——只读审计列表：方法中文映射单一处（METHOD_META，未收录方法原样展示）、操作人/类别/结果三筛选（ListView 客户端过滤）、`at` 倒序服务端排序、详情抽屉（code → ERROR_MESSAGES 文案；匿名与失败行完整可读）③**Txmon**——跨资源只读监控：8 资源快照聚合（任一失败整体报错，宁缺毋错）+ 派生纯函数导出直测（统计八项/近 30 天单据趋势分桶/异常清单严重度排序——库存告警 > 超时未审 > 维护设备）；**BaseChart 预留组件首个业务消费方**（echarts SVG renderer）④会话清理链增 Txmon/Oplog 两 controller || 2026-12-24 | v1.2-r32 | **HRM 更名 SYS + 占位 HRM + 操作日志审计**（S0/S1 批，用户裁决）：①**S0 更名**——原 HRM（账户/角色/权限，本质系统管理）整系统更名 SYS 移入口末位：目录 `modules/HRM`→`modules/SYS`、菜单点 `menu:hrm*`→`menu:sys*`（资源点 user:*/role:*/permission:list 编码不变）、路由 `sys/*`、主题键 hrm→sys（玫红 335° 由 SYS 继承）；原位留占位 HRM 单页"规划中"（路由/菜单/权限全登记——空系统无页面时 registry 不注册路由、入口点击落 403；`menu:hrm` 维持管理类，种子 `HRM_PLACEHOLDER=subtreeOf("menu:hrm")` 续授同批 4 管理角色，可见群体不变）；`sys:reset`/`employee:list` parent 归位 menu:sys ②**S1 操作日志**——`OperationLog` 实体 + `operationLogs` 集合 + `seq.log`（DB_VERSION 6→7）；新增 `services/audit.service.ts`：transport 后置勾点（审计面=COMMAND_PERMISSION 全集+auth.login/logout/changePassword；查询/短信/demo 生成不记）；**记录即落盘**——业务失败经 DomainError 转结果后勾点可见（失败也记），落盘条件由"成功"放宽为"成功或已落账"，写命令日志与命令同锁同盘（W1 原子），无效 token 记匿名；query 资源 `operationLogs` 由 `log:list` 把守、排序白名单增 `at` ③**S1 权限**——交易监控 `menu:sys-tx`/`tx:view` 管理类（管理员以上，种子经 SYS_MANAGEMENT）；操作日志 `menu:sys-log`/`log:list` 双双超管专属（仅超管可见，用户裁决）；菜单树两新组随 S2 页面同批登记（保持"菜单表声明的页面必须存在"不变量） |
| 2026-12-20 | v1.2-r31 | **账号工号与工作状态**(领域 v2.9/D43,用户裁决):①`User` 增 `employeeNo`(工号,`user.create` 时生成:`EMP{yyyymmdd(createdAt)}{id 序号 4 位}`,随 id 唯一、不可修改、不参与登录)与 `workStatus`(`"on_duty" | "rest"`,默认 `on_duty`,本期无修改命令入口仅展示);权限清单与 COMMAND_PERMISSION 不变 ②`query.list` 的 `employees` 投影(r30)扩为 `{id, displayName, employeeNo, workStatus}`(数字孪生宿舍情况窗口显示姓名+工作状态、雇员详情卡显示姓名+工号);`accounts` 投影剔除清单不含新字段自然携带(HRM 账号管理列表加工号/工作状态列) ③种子 9 账户按同规则生成工号(`createdAt = 0` → `EMP197001010001` 起,规则一致性优先,1970 观感与创建时间列同批处理) + 全部 `on_duty` ④存储版本 `DB_VERSION` 3 → 4(版本不等即重建种子,沿用自愈语义) |
| 2026-12-16 | v1.2-r30 | **employees 查询资源 + employee:list 权限点**(d8 数字孪生宿舍展示的数据接口，用户裁决：暂用账户数据，将来会有真正的雇员实体，接口与权限随迁)：①**权限目录**——`employee:list`（api 类，parent `menu:hrm`，独立于 `user:list`；不标管理类，清单 73 → 74）②**查询服务**——`QUERY_RESOURCES` 增 `employees`（需 `employee:list`）：投影**未删除账户**的 `{ id, displayName }`（雇员 = 在职账户），**不做管理范围过滤**（宿舍展示公司全员，区别于 accounts 的 D32 全覆盖过滤）③**第三批要求页面访问点的资源**：accounts/roles/permissions/employees——employee:list 当前无人持有（超管通配除外），普通角色经孪生大屏访问报 1003，由前端 click 守卫"报错不进层"承接（见 d8-twin-pages.md §6.1） |
| 2026-12-13 | v1.2-r29 | **数字孪生大屏落地**(d8-twin-pages.md 步骤②~⑤,Server/core 零变更):①**引擎分层**——`DTWIN/modules/Screen/engine/` 纯 TS(不 import vue/pinia):types(配置校验+归一化)/scene-locator(BFS 按名查找)/focus(关注状态机+三态可见性)/camera-rig(OrbitControls 缓动+滑轨限制)/picker(raycast+名单注册表)/highlight(背面壳膨胀描边 shader)/callback-expr(回调表达式 `|` 并行 `&` 顺序 括号组)/bindings(状态→材质决策)/animator(履带方块循环+维护慢闪)/loader(prefab 分发+实例材质独立克隆)/world(装配单例,WebGL 不可用降级 null)——引擎经 `getCallback` 注册表与 controller 解耦(依赖倒置)②**配置驱动**——assets/setting(关注梯度配置)+assets/prefabs(模型文件,演示资产由 scripts/gen-twin-prefabs.mjs 生成 ObjectLoader JSON)③**动态装载**——车间/设备 init_func 经配置回调调 controller(loadFactory/loadEquipments/loadMaterials),读服务端 query.list 实例化并**运行期注册动态名单**(零配置即可关注);状态联动 10s 轮询 + 手动刷新 + 装载即同步④**清理链接线**——TwinController.Reset() 入 ResetAll 链(r26):Unmount 销毁引擎/清轮询/场景态归零(重进重载),快照数据态归零⑤测试——engine 纯逻辑 vitest 裸测(callback-expr/focus 三态/scene-locator/types/bindings+animator),Screen.vue 依赖 WebGL 降级路径保障 jsdom 安全;页面设计详见 `documents/d8-twin-pages.md` v1.1 |
| 2026-12-13 | v1.2-r28 | **DTWIN / GIS 双系统菜单登记**（d8-twin-pages.md 步骤①，用户裁决）：①**权限目录**——新增 6 点：`menu:dtwin`（dependsOn dtwin:view）/`menu:dtwin-screen`/`dtwin:view`（page）、`menu:gis`/`menu:gis-map`/`gis:view`（page）——均非管理类、非超管专属；无新增命令，COMMAND_PERMISSION 不变（清单 67 → 73）②**菜单树**——新增两个顶层系统：`DTWIN · 数字孪生`（数字孪生 → 数字孪生大屏，路由 `dtwin/screen`、组件 `DTWIN/modules/Screen/views/Screen.vue`）与 `GIS · 物流展示`（物流展示 → 物流地图，路由 `gis/map`、组件 `GIS/modules/Map/views/Map.vue`）；三层结构与 ModuleLayout 渲染约定一致，registry/布局零改动 ③**壳页入口**——ALL_ENTRIES 增 DTWIN/GIS 两按钮（按 `menu:<sys>` 权限过滤，同 r25 机制）④**种子**——`SHOWCASE` 常量（两系统 subtreeOf 子树）追加至全部 8 个非超管角色（能力展示大屏全员可见，用户裁决）；超管经 ["*"] 通配天然可见 ⑤**占位页**——两域 views 占位（GIS 保留至 d9 立项；DTWIN 步骤②替换为 Three.js 大屏），页面设计见 `documents/d8-twin-pages.md` |
| 2026-12-12 | v1.2-r26 | **自助修改密码 + 会话清理链**（领域 v2.7 / D41，用户裁决）：①**auth.changePassword**（免权限分级②：免权限点、需登录态）——transport 特判路由到认证控制器，校验（旧密码 digest 比对 → 8024 PASSWORD_WRONG；新密码策略 → 8011）、散列与加密前置、**直接落库**（免权限命令不经 dispatch，同查询服务直读 db 模式；auth deps 增注入 now 落 updatedAt）并吊销该账户全部会话——改密后本人重新登录；I19 第四写入点 ②**会话清理链**（用户裁决的逐级调用结构）——每个业务域 controller 增 `Reset()`（Model 数据态归零，含私有 lastSort 记账），`LoginController.ResetAll()` 作为最上层入口逐级调用全部业务域 controller（Login 为会话属主；项目控制器为 Login + 11 业务域平铺，无系统级中间层）；触发点 = Logout / LoadMenus 失败（会话失效）/ 登录成功（切换账号防御）——修"切换账号后 HRM 列表残留上户数据" ③**修改密码页**——`Admin/modules/Password/{apis,controller,views,router}`（模块结构同 Login），`/admin/password` 经 subRouters 中心登记静态注册（自助页无菜单点、不进菜单表，守卫登录要求天然生效）；NavBar 登出按钮改为用户昵称下拉（修改密码 / 登出），页面居中卡片风格同登录页 |
| 2026-12-12 | v1.2-r25 | **HRM 菜单点归管理类 + 壳页入口按权限显隐 + 权限树编辑器混合树**（领域 v2.6 / D40，用户实测反馈，d7 决议 17~20）：①**权限目录**——`menu:hrm` 标 management（管理类 10 → 11 项，授予守卫自动覆盖"员工角色不可有 HRM 菜单点"）；种子 `HRM_MANAGEMENT` 常量加 `menu:hrm`（种子矩阵零变化，I17 meta 把守）②**壳页**——`Admin/views` 四个子模块入口按会话权限过滤（持有 `menu:<sys>` 才显示对应入口；此前写死四入口，ERP 管理员能看到 MES/PLM 入口、点开 404）③**权限树编辑器**（客户端呈现层）——节点子内容 = 父子树 ∪ 依赖树（X dependsOn Y ⇒ Y 显示在 X 的子树，无父子关系时带"依赖"标识；同一权限多处出现勾选天然同步——本质同一编码）；不可授予的节点（操作者没有 / 超管专属 / 管理类且层级 < 2）整枝不渲染，**父节点自身可授予但子内容剪枝后全不可见的同样隐藏、取消联动后悬空的父节点自动取消**（d7 决议 21）；不再显示权限编码与管理类/超管专属标记 ④**权限查询页**——依赖权限列超链接样式，点击高亮并滚动到目标行，点击页面其它位置取消；角色列表抽屉的权限清单只显示名称并装入框内滚动容器（决议 21） |
| 2026-12-12 | v1.2-r24 | **密码可查看**（领域 v2.5 / D39，用户裁决，仅演示环境）：①**密码保险库**——新增 `security/vault.ts`（`PasswordVault`：seal / open，复用 AES-256-GCM 原语，密钥为独立常量、与传输加密的动态会话密钥分钥；种子密文为预计算常量，单测把守其与散列常量一致，即不变式 I19）；`User` 增 `passwordCipher`，登录仍只比对 `passwordHash` ②**加密前置 / 解密后置**——认证控制器在 `createUser` / `resetPassword` 里散列的同时加密并交 handler 落库；新增 `revealPassword`：命令总线完成权限与管理范围校验并取回密文，控制器解密后返回明文（密文不出服务端边界），密文无法解读 → 新码 8023 ③**命令面与权限目录**——`user.revealPassword` 进 `COMMAND_PERMISSION`，权限点 `user:reveal`（超管专属，由目录数据标出，清单 66 → 67）；`TARGET_RESOURCE` 登记（noTransition + manage: user）④**查询服务**——`accounts` 投影同时剔除 `passwordHash` 与 `passwordCipher` ⑤**存储**——`DB_VERSION` 2 → 3 ⑥**客户端**——账户列表加"密码"列（仅会话持有 `user:reveal` 时渲染；默认掩码，行内眼睛点击经 `user.revealPassword` 单条取回），见 `documents/d7-hrm-pages.md` 决议 16 / §4.1。C13 增补修订说明：这是"密码从不还原"的显式演示例外，真实系统无此能力 |
| 2026-12-10 | v1.2-r23 | **D7 HRM（账户/角色/权限管理）领域 v2.4 落地登记**（D32~D38，用户裁决）：①**权限目录**——`domain/permissions.ts` 的 `PERMISSIONS` 升级为权限目录 `PERMISSION_CATALOG`（仍是扁平数组，每项含编码/名称/`parent`/类别/管理类/超管专属/依赖权限 `dependsOn`；单一事实源，每个权限点有且只有一个上级；超管专属由数据标出，守卫不写死清单），`Permission` 类型与码表由目录派生；权限树是目录按 `parent` 组装的展示结构，由客户端组装；`COMMAND_PERMISSION` 增 `user.create/update/delete/resetPassword`、`role.create/update/delete`（`satisfies` 锁定，清单 56 → 66 项）②**命令总线**——7 个管理命令的 handler 全部在 `engine.service`，不占转移表（主数据无状态机，meta-test 37+2 不变）；`TARGET_RESOURCE` 登记 `user.update/resetPassword/delete`、`role.update/delete`（noTransition），dispatch 在目标定位后统一执行管理范围校验（领域 §2.11/§3.9 全覆盖规则）与克隆拦截、权限依赖校验；**密码散列前置**——总线同步而散列异步，`user.create` 与 `user.resetPassword` 的密码（后者为认证控制器生成的随机 6 位数字，明文只随响应返回一次）经认证控制器在进入 dispatch 前完成散列，handler 只收 `passwordHash` ③**认证控制器**——`login`/`verifyToken`/`sms.send` 拒绝已软删除账户；**token 索引与吊销**——KV 增按账户的 token 索引，`revokeUserTokens(userId)` 由 `user.update/resetPassword/delete` 与 `role.update`（权限、层级或数据范围变化时吊销全部持有者，仅改名不吊销）调用，engine 经注入的吊销钩子访问（避免 engine → auth 循环依赖）④**查询服务**——`QUERY_RESOURCES` 增 `accounts`（需 `user:list`，管理范围过滤，带派生的账户层级）/`roles`（需 `role:list`，管理范围过滤）/`permissions`（权限目录，需 `permission:list`）——该资源不读 `db`，直接返回 `PERMISSION_CATALOG` 扁平数组；`users` 收紧为名字字典 `{ id, displayName }` 且包含已删除账户（领域 D25 成文例外）——**契约变更**：这三个管理类资源是 `query.list` 中首批要求页面访问点的资源 ⑤**存储**——`DB_VERSION` 1 → 2，`loadDb` 版本不等于当前版本即告警重建种子（不写迁移）⑥**种子**——9 角色 / 9 账户（领域 D37），`seq` 增 `role` 序列 ⑦**客户端**——HRM 菜单重排为账户管理/角色管理/权限管理 5 页（菜单 15 → 19 页），角色编辑器与权限查询页经 `query.list` 取权限目录、在客户端按 `parent` 组装成树（权限数据不内置在客户端），存量 5 域的用户字典类型 `User` → `UserName`；`documents/d7-hrm-pages.md` 为本阶段页面实施依据；用户自助修改密码页列下期 |
| 2026-12-03 | v1.2-r22 | **领域 v2.3 落地登记**（D30~D31，用户实测指正）：①`eco.approve`/`eco.release` 增自动失效副作用——同产品同基线其他在途单 → `obsolete`（已失效终态，新不变式 I15，批准即排他；原"先后 release 均合法、后发者胜"经实测否决）②**修复 `eco.release` 的 I6 违例**——原替代 `baseBomId` 在基线漂移时留双 active（`activeBomOf` 取首致新版本不生效，用户复现），改为替代当前 active + 6004 防御守卫 ③`eco.create` 增 6003 无实质变更拦截（原仅 submit 拦）+ 客户端 ValidateForm 预检（d6 决议③）。转移表/权限点/错误码表零新增（6003/6004 语义复用；自动失效为 handler 副作用不进 TRANSITIONS，meta-test 37+2 口径不变）；客户端 Eco List 加已失效徽标/筛选、Create 加预检；测试补 invariants（I6 回归+I15）/dispatch（四用例）/PLM Eco.spec |
| 2026-12-03 | v1.2-r21 | D6 PLM 页面阶段登记（d6-plm-pages.md 两项裁决：①变更新建页载入现 BOM 为初始明细+基线对照 ②release/cancel 确认弹窗（release 预览 NextBomIdOf）、submit/approve/reject 直接按钮）。服务端零改动（eco 六命令/6xxx/权限点/菜单/演示数据 D2 起全就绪）；PLM 三占位页替换为 Eco 域（List/Create）+ Product 域（BomList 只读）全链路 MVC，模式照 ERP D4/MES D5；`documents/d6-plm-pages.md` 为本阶段实施依据 |
| 2026-12-02 | v1.2-r20 | 全项目审查修复批：①**query.list 泄露修复**（安全）——`users` 资源投影剔除 `passwordHash`（任何登录账户此前可拉密码哈希，违背 C13"只比对不还原"），其余资源整行返回不变 ②**容量压缩终态白名单补 `archived`**（D18 bug fix——archived 本是无出边终态，漏项致归档单永不淘汰）③**demo 生成立固定超管上下文**——不再依赖登录者权限集（防未来普通角色登录时 ensure 半途失败留脏数据）④**loadDb 形状校验**——`version` 字段与关键集合缺失/非法时按损坏自愈重建种子（兑现 §4.7"损坏→自愈"承诺，此前只挡语法损坏）⑤客户端——四域 controller 记忆 `lastSort`（命令后重查保持服务端排序）；Login 登出清计时器/验证码/账密残留；MO 待审核态补取消按钮（领域允许 pending→cancelled，UI 此前无入口）；MES 新建页 MO 下拉滤配额 0；BaseChart loading 缺 immediate ⑥冗余清理——死导出（`UNAUTHENTICATED_METHODS` 改由 transport 实际采用消重、`SESSION_METHODS`/`MATERIAL_TYPES`/`err()`/`EVICTION_THRESHOLD_BYTES` 导出/`countdown` 死 setter（dismissToast 有 showToast 内部调用方保留）/`harness.forgetToken`/`void OK`）与 `Admin/utils/Request` 空占位文件删除；`wo.create` 转移行保留（领域文档 §3.4 create 单列行的代码化，meta-test 依赖）⑦测试补缺——ERP 三域审核/删除/归档交互用例 + MES 开工用例（原 mock 配置未触发） |
| 2026-11-26 | v1.0-draft | 初稿（骨架 + 类型 + dispatch 管线） |
| 2026-11-26 | v1.1-draft | 需求增补：登录页提前实施（双通道 + 短信验证码假通道回显，C8）、可替换加密算法与动态密钥传输层（C9/C10）、容量越界压缩策略（C11，openingBalance 保 I2）、内存 KV 与服务端组成对照表（C12，§7）；依赖注入扩为五项（storage/eviction/algorithm/random/now）；实施切分 Phase A/B；领域文档同步 v1.2（User.phone、§2.12 运行时对象、I2 口径、D17/D18） |
| 2026-11-26 | v1.2-draft | 需求增补：①算法二分类——新增不可逆 `HashAlgorithm`（security/hash.ts，默认 SHA-256，凭据只比对不还原），与可逆 `CryptoAlgorithm` 分属两个接口两份文件（C13，领域文档 D15 同步 v1.3）②错误码体系——error-codes.ts 单文件存业务码 + 提示词，0=成功、错误自 1001 起（C14，§4.7 全表），服务端只回码；网络状态码分层 200/401/500，401 明文信封触发重握手重放、500 限基础设施错误（清空 storage 自动种子非 500）；依赖注入扩为六项（+hash）；烟测扩为 9 个（+error-codes.spec）。同轮两文档三遍联审修订 18 处（含终检 2 处命名残留）：真 bug 3 处（§2 mermaid 与目录的 errors/error-codes 不一致、§4.1 免权限引用错指 §4.6、领域文档 §2.12 传输密钥裁决号 D18→C9）；设计缺口 13 处（新增 1009 登录失败码、解密失败/密文篡改归入 401、重放加一次上限防死循环、启动损坏自愈非 500 且 500 收敛为写入灾难、响应信封 ExchangeResponse 类型、HashAlgorithm 接口显式化、sms 回显字段改名 smsCode 防与业务码混淆、未知方法兜底 1005、淘汰排序稳定性、强关联闭包定义、§11 烟测数 8→9、C11 口径引用、免权限三级清单补会话工具方法） |
| 2026-11-26 | v1.2（冻结） | 评审通过，正式冻结。此后架构变更先改本文档并登记变更记录，再改码；实施按 §11 Phase A/B 切分 |
| 2026-11-26 | v1.2-r3 | 登录交互定稿（领域文档 v1.4 同步）：登录改为**四要素合一**（账号+密码+手机号+验证码同表单），TransportMethod 去掉 auth.loginBySms、免权限①清单同步；登录校验顺序=字段完整性 → 手机号格式 → 验证码（先验后消费）→ 账密匹配；UI 规则："使用测试账号"按钮预填、验证码提示置于输入框上方、登录失败清空提示、发送前置手机号格式本地拦截 |
| 2026-11-26 | v1.2-r4 | 安全修订（领域文档 v1.5 同步）：①验证码**绑定发送会话 uuid**——send 生成码+随机 uuid 一并回显，登录须回传匹配 uuid（页面内存持有不落盘），无/不匹配判 1007，防截获验证码异地登录（§4.6）②**登录错误分离与优先级**：登录信息错 → 1009（不消费验证码不计尝试），验证码错 → 1007（计数）；两类皆错先报 1007（§4.7/领域文档 D17 v1.5） |
| 2026-11-29 | v1.2-r5 | 分层纪律修正（C15，用户裁决）：①**stub 只做连接**——业务语义封装（login/smsSend/queryList/command）上移模块 apis 层、会话缓存与判定上移 Login controller、uuid 归 Login model（用户已完成 Login 模块化：/admin/login 子路由、apis/controller/model 分层、Admin/controller 基类与 error-codes 客户端桥）②**服务端提示词结构化**（C14 强化）——fail(code, detail?, refId?) 自动取 ERROR_MESSAGES[code]，服务端禁止面向用户的提示词字符串字面量，动态上下文走 detail（不出服务端边界）③登录路由改为 /admin/login 子路由，App.vue NavBar 按 /admin/login 隐藏 |
| 2026-11-29 | v1.2-r6 | 错误码**分段制**（领域文档 v1.6 同步，用户裁决）：四位码千位=业务域（1 通用引擎 / 2 采购 / 3 销售 / 4 生产 / 5 工单 / 6 变更 / 7 设备 / 8 认证会话 / 9 短信），段内 001 递增每域至多 999；新业务错误必须新码禁复用；§4.7 全表按域重排（1009→8001、1006→9001、1007→9002，VALIDATION 特例拆分为 8002/8003/8004/8005/9003/9004/1006/1007，采购域 2001~2005 留 D2） |
| 2026-11-29 | v1.2-r8 | 动态菜单 + token 会话（用户需求）：①**token 机制**——登录成功服务端签发随机 token（内存 KV `auth:token:*` → SessionUser，TTL 2h），登录响应 `{ token, user }`，会话存储升级为 `{ token, user }`；此后请求报文携带 token，服务端**先验 token 再执行**（免登录方法除外）；token 无效/过期 → 业务码 1001（会话失效，UI 清会话回登录页）——与 401（传输密钥失效，可重握手自愈）分层不混 ②**菜单表与权限字符串表**——`core/data/menus.ts` 静态菜单树（菜单名/权限字符串/路由信息 path+name+组件相对路径/子菜单；有子菜单的节点仅展开不跳转）；权限字符串表 = PERMISSIONS 常量（三类 48 项，领域文档 v1.7）；`auth.menus` 按登录用户角色权限过滤菜单树（超管 ["*"] 直通；组节点自底向上——子页面全不可见则组不返回）③**动态路由**——登录后前端拉取菜单并 `router.addRoute` 逐页注册（ERP/MES/PLM/HRM 由静态改为菜单驱动动态）；组件解析用 `import.meta.glob` 仅做"菜单表声明的组件路径→loader"映射（注册仍由菜单表显式声明，非自动收集，不违背中心登记原则）；登录失效/登出时 `removeRoute` 移除动态路由并清会话；守卫升级：已登录但路由未加载 → 拉菜单注册后重放导航，失败（1001）→ 清会话回登录页 ④**登出**——NavBar 右上角登出按钮 → auth.logout（服务端吊销 token）→ 清会话 + 移除动态路由 → 回登录页 ⑤**空白子模块**——ERP/MES/PLM/HRM 各建业务域占位页（views/<域>/<List|Create>.vue，14 页，路由由菜单表声明） |
| 2026-11-30 | v1.2-r9 | 子系统导航布局改版（用户裁决，回滚重做）：①**入口保留**——Admin 壳页保留 ButtonLayout 四系统入口按钮（route.name==="admin" 精确匹配渲染入口；命中子系统 → RouterView），废弃"壳页改菜单导航"方案 ②**模块布局**——新增 `Admin/components/ModuleLayout`：左侧菜单侧边栏（数据 = LoginController.Menus 按 meta.sysPath 过滤的业务域分组 → 页面链接）+ 右侧 RouterView 业务页；根元素挂 `theme-<sysPath>` 子系统主题 class（四色板机制接线）③**registry 布局路由模式**——每系统注册一条布局路由（component=ModuleLayout、meta.sysPath、redirect=该系统首个可见页面），页面为其 children（path 去系统前缀的相对路径）；登出/失效按系统整条 removeRoute（子页面随之移除）；hasRoute 幂等 ④**免权限页面显式白名单**——守卫 PUBLIC_PATHS 显式清单（/admin/login、/、/401、/403、/404、/500），替代"前缀 + 排除项"隐式写法；壳页互斥分支修复（menus 为空不再顶掉 RouterView，回归用例锁死）⑤测试——ModuleLayout.spec（侧边栏按系统过滤/主题 class/RouterView 渲染）+ public-pages.spec（免权限直访回归） |
| 2026-11-30 | v1.2-r10 | 三项修订（用户裁决）：①**整页主题换肤**——theme class 挂载点从 ModuleLayout 根上移至 `document.body`（App.vue 按 route.meta.sysPath 挂/卸），CSS 变量级联覆盖全局：导航栏、页面背景、卡片、侧边栏全部随子系统换色（记忆点）；背景三件 token 扩展进主题覆盖集——`--color-bg` hsl(H,25%,8%)、`--color-bg-soft` hsl(H,30%,14%)、`--color-mask`（同 bg 65% 透明），与主界面同 S/L 仅转色相（themes.spec 新增背景断言）②**子模块目录结构**——业务页归属子模块：`<系统>/modules/<域>/views/<Page>.vue`（如 HRM/modules/Staff/views/List.vue），系统与域目录是框架非页面；菜单表 component 路径同步（ERP/MES/PLM/HRM 14 页迁移，registry glob 兼容不变）③**MenuNode.isPage 页面标记**——菜单表每项新增 isPage（页面 true/组与系统缺省 false），registry 写入路由 meta（页面 true、布局路由 false）、Admin 壳路由与 home/错误页 meta 补 isPage: true；**NavBar 返回修复**——goBack 沿面包屑向上找最近 isPage 路由（跳过非页面的框架层级，如子系统布局路由——其 redirect 会吞掉返回语义），面包屑非页面层级降级为纯文本不可点 |
| 2026-12-01 | v1.2-r11 | 返回语义补**可达性**（用户报障：未登录时登录页返回失效——返回落管理后台，守卫又弹回登录页，观感为"返回不动"）：面包屑层级可作返回/跳转落点 = isPage && **当前会话可达**（免权限公共页 PUBLIC_PATHS || 已登录），PUBLIC_PATHS 升为 Admin/router 导出的单一事实源供守卫与 NavBar 同源使用；未登录时登录页返回跳过管理后台落首页，已登录时仍可返回管理后台；面包屑不可达层级同步降级纯文本（匿名点"管理后台"面包屑被弹回的同类问题一并修复）。附带登出按钮可见性收口：未登录（无会话）不显示（匿名访客在首页不再看到登出）。顺带 D4 前冗余清理：菜单导航残留死样式、死 store×2、死再导出、registry 别名收敛（unregisterMenus→unregisterAll）、TRANSPORT_STUB_KEY 残留移除、query.service 接上 QueryListArgs 契约类型（transport 密文边界收窄 + 运行时校验保留） |
| 2026-12-02 | v1.2-r19 | 两项登记（用户需求）：①**登录页"记住用户名和手机号"**（Login apis 层收口，views→controller→apis 纪律不变）——localStorage `factory-sim:remember:v1` = `{ exp, data }`，data = AES-GCM(JSON{username,phone}) 复用 `core/security/algorithm`（规则③算法单文件），密钥材料为本地固定常量（演示级"不落明文"，非安全边界）；有效期 7 天，读取时过期/损坏即删（打开登录页的装载动作承担过期清理，失效数据不自动填入）；登录成功按勾选决定加密存/删；**密码永不落本地**——账号/密码/手机号/验证码框补 `autocomplete`（username / current-password / tel / one-time-code）关联浏览器密码管理器，提交按钮去掉与 form submit 的重复绑定 ②D5 遗漏修复——MES Workorder controller 领料/开工/报工/取消结清成功后 `LoadOrders` + `LoadRefs` 并行重查（需料对照"现库存"列与执行页设备 StatCard 即时刷新） |
| 2026-12-02 | v1.2-r18 | 领域 v2.2 D29 落地登记（用户指正修订）：①engine `wo.create` 配额守卫口径推广——额度消耗 = `Σ有效工单.qty + Σ取消工单.申报和`（cancelled 工单按 completedQty+scrappedQty 计），客户端 QuotaLeftOf 同步（防取消补报后超产）②engine `wo.cancel` 守卫扩展——`created`/`picked` 带申报 → 5009（未开工不可能有产出），仅 in_progress 受理申报；客户端两页取消弹窗改 picked 确认式（全额退料提示），仅 in_progress 显示申报输入框 |
| 2026-12-02 | v1.2-r17 | 领域 v2.1 D28 落地登记（用户指正修订）：①5010 改名 `WO_CANCEL_REPORT_OVERFLOW`（原 WO_CANCEL_SHOULD_REPORT），触发条件 `< qty` 收紧为 `> qty`（= qty 满额补报合法、零退库）②engine `wo.cancel` 退料口径修正——按**未开始部分用料**退库（BOM 快照单件用料 × (qty − 申报和)，逐物料 clamp ≥ 0），替代全额退回；物料守恒 = 领料总量 = 已消耗 + 退回 ③客户端弹窗文案与 ValidateCancel 预检同步 |
| 2026-12-02 | v1.2-r16 | 领域 v2.0 D26~D27 落地登记：①`wo.cancel` 签名增强为结清命令 `{ id, qualified?, defective? }`（对齐 SAP TECO，领域文档 D26）——engine handler 增申报校验（非负整数、created 恒 0、`qualified+defective < qty` 判 5010 应走 report）与副作用（合格品入库 wo_finished_in + 报废落账 + MO 累计 + 剩余已领料退库 wo_return + 释放设备），权限点/转移表行数不变；错误码 5xxx 新增 5009 WO_CANCEL_REPORT_INVALID / 5010 WO_CANCEL_SHOULD_REPORT ②客户端——工单取消改申报弹窗（created 态确认式、picked/in_progress 态录入式），工单抽屉"领料占用"表升级为**材料台账**（movements 按 refId 聚合：领料出库/退料入库/成品入库，Workorder model 增 movements 字典）③D27 设备维护审批列规划中——Equipment 页角落加"维护请求审批 · 规划中"角标，eq.maintain/resume 命令面不变 |
| 2026-12-02 | v1.2-r15 | D5 MES 页面阶段前置登记（d5-mes-pages.md 决议①）：菜单表 MES/工单管理组新增**"工单新建"页**——路由 `mes/workorder/create`、name `mes-workorder-create`、组件 `MES/modules/Workorder/views/Create.vue`；页面访问点复用接口操作点 `wo:create`（与 ERP"采购单新建"页用 `po:create` 同例），权限清单 56 项不变 |
| 2026-12-01 | v1.2-r12 | D4 页面基础设施（d4-erp-pages.md 方案评审通过，用户四项裁决）：①**v-perm 权限指令**——`src/directives`（createPermDirective 工厂：src 层不依赖 Admin 模块，main.ts 注入 LoginController.Permissions 读取器）按当前用户权限字符串显隐元素（["*"] 通配；无权限 mounted 移除；服务端命令校验为最终防线）；权限串来源 = 会话 `SessionUser.permissions`（登录成功与刷新恢复时装入 Login model），**不改 auth.menus 契约** ②**Toast**——`Admin/components/Toast`（模块级 reactive 栈 + showToast 服务 + Teleport host 挂 App.vue，成功提示跨路由存活；错误仍就地内联）③**列表三件套**——`src/components/` 新增 FilterBar（受控字段+值）/ Pagination（受控页码）/ **ListView 组合组件**（筛选+表格+分页一体：内部仅 UI 态，业务数据仍全受控，cell 插槽透传 DataTable）④Admin/utils/format.ts（时间格式化，Admin 子模块共享工具层）⑤D4 页面按域分治 MVC（各域 apis/controller{index,model}/views，对齐 Login 结构），d4-erp-pages.md 为本阶段实施依据；实施中修两处存量缺陷：①**守卫重放补齐**（r8 遗留）——路由匹配先于守卫，刷新/直达业务页时动态路由未注册被解析为 not-found，注册完成后须 `return to.fullPath` 重放（router.spec 新增刷新恢复用例锁死）②**D3 组件浅色主题残留**——DataTable/StatCard/StatusBadge/DetailDrawer/FormDialog 硬编码 #fff/#303133 等（未接页面未暴露），全部换 var(--color-*)（DataTable 增通用 rowClass 行级注入） |
| 2026-12-01 | v1.2-r14 | **软删除 + 审核时间 + 查询排序**（领域 v1.9 / D22 修订 + D24~D25，用户裁决）：①删除改软标记——PO/SO/MO 增 `deleted`（create 恒 false；`*.delete` 置 true 不再 splice；守卫 pending/rejected 不变），`query.list` 对含 deleted 字段资源恒过滤（先于 dataScope/排序），物理删除仅 D18 容量压缩 ②PO/SO/MO 增 `approvedAt`（audit pass=true 落 now；驳回/编辑重归待审核清 null）——列表新增"审核通过日期"列 ③`query.list` 增 `sort: { field, order }` 服务端排序（field 白名单 createdAt/approvedAt，非法判 1005；服务端排序保证分页跨页顺序）——前端 DataTable 增受控 `sort` prop + th 点击 emit sort-change（排序指示 ▲▼），ListView 透传并 emit，页面重查带 sort |
| 2026-12-01 | v1.2-r13 | **订单审核流落地**（领域 v1.8 / D19~D23，用户裁决）：①命令面变更——废 `po.confirm`/`po.cancel`/`so.confirm`/`so.cancel`，增 `po.audit`(pass)/`po.update`/`po.delete`/`po.archive` 与 so/mo 同构 12 命令（mo 保留 cancel/release）；audit 双目标（通过/驳回）拆双行进转移表（28→37 行）；po/so.update 走转移表（pending/rejected→pending），delete 不走表（手动守卫 + 专用码 2008/3008/4006 PO/SO/MO_NOT_DELETABLE）②单据结构——PO/SO/MO 增 `reviewedBy`（审核时落 ctx.user.id，通过/驳回均记）；SessionUser 增 `displayName`（buildSessionUser 透传）；query.list 资源增 `users`（列表 join 显示创建人/审核人名字）③权限点 48→56（COMMAND_PERMISSION satisfies 锁定同步）④客户端——三域抽屉操作区按状态+权限重做（审核通过/驳回、编辑跳 Create 页 `?id=` 编辑模式、删除、归档）；状态映射 pending=待审核/approved=已审核/rejected=未通过/archived=已归档；列表新增归档筛选（默认未归档，ListView 增 filterInitial）；创建人/审核人名字列 ⑤UI 四处修复（用户报）——`:root` 增 `color-scheme: dark`（原生 select 弹出层深色）；新建页"行项目"标签空白根因 = `.doc-create__label` 的 flex-basis 泄漏进纵向容器（改 scope）；DataTable 的 "…" 占位替换为 Loading 组件（useId 生成容器锚点 + Teleport 挂载节点 absolute 遮罩）；StatCard 等宽（flex:1 + max-width + 文本省略号） |
| 2026-11-29 | v1.2-r7 | Phase C + D2 命令全量设计：①**引擎命令面补全**——按冻结转移表实现全部业务命令 handler（po.confirm/receive/cancel、so.create/confirm/ship/cancel、mo.create/release/cancel、wo.create/pick/start/report/cancel、eco.create/submit/approve/release/reject/cancel、eq.maintain/resume、sys.reset 就地重建种子），横向数据权限（own 按目标单据 createdBy 校验，主数据无归属跳过）在 dispatch 定位目标时执行 ②**demo.service（C1 定稿）**——ensure 三态检查 + 预算制虚拟时钟（core 内部 clockOverride，每命令消耗剩余预算 8%~15%，跨度约一个月、时序单调、最新数据落在月内）+ 登录成功后同步触发 ③**stub 网络波动**——每次请求先等 200~500ms 随机，5% 概率再叠加 800~1000ms（连接层职责，C15）；delay/random 可注入，测试零延迟 |
| 2026-11-26 | v1.2-r1 | 冻结后修订（用户确认）：①客户端桩更名 `Admin/transport` → `Admin/stub`（stub 语义更准），导出实例名 `transportStub` ②meta-test 行数口径修正为白名单 28 行 + 自动 2 条 = 30（原 34 行口径未区分双目标行拆分/非法行不进表/MO 自动转移单列）③TransportMethod 补 `query.list` 查询路由、免权限二级清单补 query.* ④§11 增补 Phase C：演示数据生成器（经 core 命令面造数，服务端搭好后执行） |
| 2026-11-26 | v1.2-r2 | ①§1 残留 `Admin/transport` 同步为 `Admin/stub`（用户指出的遗漏）②Phase B 落地补充：Core 装配增加 `session.read()/clear()` 访问器（§4.4 装配草图中本就有 session 位，stub 据此同步会话缓存供路由守卫同步判定）；ESLint 深导入禁令豁免 `core/index.ts` 与 `core/domain/error-codes.ts`（后者为 C14 单文件前后端共用，前端读提示词必须直接引用） |
