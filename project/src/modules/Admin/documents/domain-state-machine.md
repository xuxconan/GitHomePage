# 领域状态机定稿 · v2.9（已冻结）

> 工厂模拟系统（ERP / MES / PLM / HRM）领域设计文档。本文档是写码前的唯一领域依据：
> `Server/core` 引擎按第 3 节转移表实现，单测按第 5 节不变式编写，UI 按第 4 节联动展示。
>
> **状态：已冻结（v2.9，2026-12-20）。** D1~D43 裁决与全部定义已评审通过（v1.2 登录/短信/历史压缩；v1.3 算法二分类；v1.4 四要素合一；v1.5 验证码绑定 uuid 与错误分离；v1.6 错误码分段制；v1.7 权限三类；v1.8 订单审核流 D19~D23；v1.9 软删除/审核时间/查询排序 D24~D25；v2.0 取消结清 D26 + 维护审批规划 D27；v2.2 配额口径推广 D29；v2.3 ECO 冲突自动失效 D30 + 创建拦截 D31；v2.4 账户与角色管理 D32~D38；v2.5 密码可查看 D39；v2.6 HRM 菜单点归管理类 D40；v2.7 自助修改密码 D41；v2.8 冷却剩余秒数回传 D42；v2.9 账号工号与工作状态 D43）；此后领域变更必须先改本文档（变更记录登记）再改码。

## 目录

0. [范围与前提](#0-范围与前提)
1. [实体关系总览](#1-实体关系总览)
2. [实体定义与字段](#2-实体定义与字段)
3. [状态机定义](#3-状态机定义)
4. [跨系统联动规则](#4-跨系统联动规则)
5. [全局不变式](#5-全局不变式)
6. [初始种子数据](#6-初始种子数据)
7. [裁决记录](#7-裁决记录)
8. [明确不做（Scope 裁剪）](#8-明确不做scope-裁剪)
9. [文档与代码映射](#9-文档与代码映射)

---

## 0. 范围与前提

- 业务闭环：`采购 A/B → 原料库存 → 生产订单 → 工单（领料 → 开工 → 报工质检）→ 成品入库 → 销售发货`
- 产品结构（BOM）：`AA = 2×A`，`AB = 1×A + 1×B`，`BB = 2×B`
- 引擎形态：**事件驱动 + 按钮推进**。无实时时钟、无定时器，所有时间戳取操作发生的真实时间（D9）
- 单一事实源：全部实体由 `Server/core` 统一持有并持久化（localStorage），ERP / MES / PLM 只是同一份数据的三种视图，禁止各系统私有副本
- 使用前提：登录后进入系统。内置超级管理员 `admin`（D12/D13）与演示角色矩阵（D37：9 角色 / 9 账户，覆盖管理层与各管理下的非管理角色）；**权限校验框架已落地**（§3.8：功能权限 + 数据权限 + 纵向/横向越权检查；§3.9：账户与角色管理的管理范围）
- 一次完整演示链路（3 分钟脚本骨架，开发节奏第 7 天缓冲日润色用）：
  0. 以 `admin` 登录
  1. ERP 采购 A×100、B×100 → 审核通过 → 验收入库
  2. ERP 创建生产订单 MO：AA×10 → 下达
  3. MES 开 1 张工单 WO-0001（批量 10）→ 领料 A×20 → 开工（占 EQ-001）→ 报工（合格 10 / 报废 0）→ 成品入库
  4. ERP 生产订单自动 completed；库存 AA=10
  5. ERP 销售订单 SO：AA×6 → 审核通过 → 发货 AA×6（库存足够）→ completed
  6. PLM 变更 AB 的 BOM（1A+1B → 2A+1B）→ 生效；新工单按新 BOM 领料

## 1. 实体关系总览

共 12 个实体：计划内 10 个（物料、BOM、库存、采购单、销售单、生产订单、工单、设备、变更单、用户）+ 库存流水（D10 增设，库存的审计载体）+ 角色（D13 增设，权限的配置载体）。权限点（Permission）不落库，为代码枚举清单（§2.11）。

```mermaid
flowchart LR
    PO[采购单 PO] -->|收货入库| MV[(库存流水)]
    SO[销售单 SO] -->|发货出库| MV
    MO[生产订单 MO] -->|1:N| WO[工单 WO]
    WO -->|创建时快照| BOM[BOM 版本]
    WO -->|开工占用/完工释放| EQ[设备]
    WO -->|领料/退料/成品入库| MV
    ECO[变更单 ECO] -->|release 创建新版本| BOM
    BOM -->|产品与明细| MAT[物料]
    MV -->|聚合| STOCK[库存余量]
    USER[用户] -. 操作人 .-> PO & SO & MO & WO & ECO
```

读法：**余量是流水的投影**。所有库存变化必须产生流水，余量冗余存储用于查询，单测用流水重放校验余量（I2）。

## 2. 实体定义与字段

> 约定：`id` 均为 string 主键；时间戳字段均为 `number`（`Date.now()`）；"审计字段"指 `createdAt / createdBy / updatedAt`，各单据默认携带，下表不再重复列。操作人 = 登录用户（§2.10，D12）。

### 2.1 Material 物料

| 字段 | 类型 | 说明 |
|---|---|---|
| `code` | `string` | 主键即编码：原料 `A`、`B`；成品 `AA`、`AB`、`BB` |
| `name` | `string` | 中文名，如"原材料 A" |
| `type` | `"raw" \| "finished"` | 原料 / 成品 |
| `unit` | `string` | 计量单位，统一 `"件"`，不做换算 |
| `safetyStock` | `number` | 安全库存，仅 Dashboard 展示级告警（低于标红），不做自动补货 |
| `price` | `number` | 单价（元/件）。原料=基准价，采购单审核通过时按区间随机出成交价（D16/D19）；成品=固定售价 |

### 2.2 Bom BOM 版本

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | 形如 `BOM-AA-v1` |
| `productCode` | `string` | 所属成品 |
| `version` | `number` | 同产品内从 1 递增 |
| `lines` | `{ materialCode: string; qty: number }[]` | 明细行 |
| `status` | `"active" \| "superseded"` | 生效 / 被替代 |
| `ecoId` | `string \| null` | 产生本版本的变更单；v1 种子为 `null` |
| `createdAt` | `number` | |

不变式：BOM 一旦 active **全字段不可变**（D7），唯一允许的状态变化是 `active → superseded`，且只能由 ECO.release 触发。

### 2.3 InventoryItem 库存余量 / InventoryMovement 库存流水

| InventoryItem | 类型 | 说明 |
|---|---|---|
| `materialCode` | `string` | 物料编码 |
| `qty` | `number` | 余量，恒 ≥ 0 |
| `openingBalance` | `number` | 期初余额，默认 0。**仅**由容量压缩策略写入（D18），日常命令恒不改；I2 对账口径见 §5 |

| InventoryMovement | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `MV-0001` 递增 |
| `at` | `number` | 流水时间 |
| `materialCode` | `string` | |
| `qty` | `number` | 恒为正数 |
| `direction` | `"in" \| "out"` | 方向 |
| `refType` | `"init" \| "po_receiving" \| "so_shipping" \| "wo_picking" \| "wo_return" \| "wo_finished_in"` | 业务来源；`init` 为种子预置保留（本次种子全 0，不产生 init 流水） |
| `refId` | `string` | 来源单据 id |

### 2.4 PurchaseOrder 采购单

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `PO-0001` 递增短号（编号规则见 §7 末段） |
| `supplier` | `string` | 供应商名（演示用固定两家） |
| `lines` | `{ materialCode: string; qty: number; receivedQty: number; price: number }[]` | 多行，可一单同采 A 和 B；`price` 为成交单价，待审核期恒为 0，**审核通过时**按基准价 ±10% 随机生成（D16） |
| `status` | `"pending" \| "approved" \| "rejected" \| "completed" \| "archived"` | 待审核/已审核/未通过/已完成(收满自动)/已归档（D19~D22） |
| `reviewedBy` | `string \| null` | 审核人用户 id（D20）：审核（通过或驳回）时落账；待审核期为 `null` |
| `approvedAt` | `number \| null` | **审核通过时间**（D24，v1.9）：`audit(pass=true)` 时落账；驳回/编辑重归待审核时清 `null`——供"最近审核通过"查询与排序 |
| `deleted` | `boolean` | **软删除标记**（D22 修订/D25，v1.9）：create 恒 `false`；`delete` 命令置 `true`（不再物理移除）；查询接口恒不返回已删除数据——防旧数据想查查不到；物理删除仅 D18 容量压缩执行 |

### 2.5 SalesOrder 销售单

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `SO-0001` |
| `customer` | `string` | 客户名 |
| `lines` | `{ productCode: string; qty: number; shippedQty: number; price: number }[]` | `price` 取成品固定售价，审核通过时落账（D16/D19） |
| `status` | `"pending" \| "approved" \| "rejected" \| "completed" \| "archived"` | 待审核/已审核/未通过/已完成(发满自动)/已归档（D19~D22） |
| `reviewedBy` | `string \| null` | 审核人用户 id（D20），审核时落账 |
| `approvedAt` | `number \| null` | 审核通过时间（D24，v1.9），`audit(pass=true)` 落账 |
| `deleted` | `boolean` | 软删除标记（D22 修订/D25，v1.9），查询接口恒不返回已删除数据 |

### 2.6 ProductionOrder 生产订单

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `MO-0001` |
| `productCode` | `string` | 单一产品（D6） |
| `qty` | `number` | 目标数量 |
| `completedQty` | `number` | 累计合格入库数（由工单报工累加） |
| `scrappedQty` | `number` | 累计报废数 |
| `status` | `"pending" \| "approved" \| "rejected" \| "released" \| "in_production" \| "completed" \| "cancelled" \| "archived"` | 待审核/已审核/未通过/已下达/生产中/已完成/已取消/已归档（D19~D22） |
| `reviewedBy` | `string \| null` | 审核人用户 id（D20），审核时落账 |
| `approvedAt` | `number \| null` | 审核通过时间（D24，v1.9），`audit(pass=true)` 落账 |
| `deleted` | `boolean` | 软删除标记（D22 修订/D25，v1.9），查询接口恒不返回已删除数据 |

两个工单口径定义（后续多处引用，勿混用）：

- **活动工单**：状态为 `created / picked / in_progress` 的工单——用于"是否还有未了结工作"的判断（MO 取消守卫、完工条件 I8）。
- **有效工单**：全部非 `cancelled` 的工单（**含 completed**）——用于补产配额（I4/D2）：已完成的工单同样占用配额，否则报废补产会超量生产。
- **配额消耗口径（D29）**：取消工单不占 qty 额度，但其**申报和**（completedQty + scrappedQty）是实际消耗的产能，计入额度消耗——即 `额度消耗 = Σ有效工单.qty + Σ取消工单.申报和`（如目标 15 的 MO，工单 15 件取消补报 10+1 后剩余配额 = 15 + 1 − 11 = 5，而非 16；否则可再开 16 件致 MO 产量 26 超目标）。

### 2.7 WorkOrder 工单

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `WO-0001` |
| `productionOrderId` | `string` | 所属生产订单 |
| `productCode` | `string` | 冗余自 MO，便于看板展示 |
| `qty` | `number` | 本工单批量 |
| `bomId` | `string` | **创建时快照**的 BOM 版本，此后领料校验只用它（D1） |
| `pickedQty` | `Record<string, number>` | 领料占用：`物料编码 → 数量`，退料时清零 |
| `completedQty` | `number` | 合格数（report 时一次落账；cancel 结清申报亦可落账，D26） |
| `scrappedQty` | `number` | 报废数（report 或 cancel 结清申报落账，D26） |
| `equipmentId` | `string \| null` | 占用的设备 |
| `status` | `"created" \| "picked" \| "in_progress" \| "completed" \| "cancelled"` | |

### 2.8 Equipment 设备

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `EQ-001` |
| `name` | `string` | 如 `CNC-01` |
| `status` | `"idle" \| "occupied" \| "maintenance"` | |
| `workOrderId` | `string \| null` | occupied 时指向加工中的工单 |

所有设备通用、不分工艺路线（D8）：任何 idle 设备可加工任何产品。

### 2.9 Eco 工程变更单

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `ECO-0001` |
| `productCode` | `string` | 被变更的成品 |
| `baseBomId` | `string` | 变更基线 = 提交时的 active 版本；draft 期为空串，submit 时落账 |
| `newLines` | `{ materialCode: string; qty: number }[]` | 变更后的完整明细 |
| `reason` | `string` | 变更原因（演示叙事用） |
| `newBomId` | `string \| null` | release 后回填 |
| `status` | `"draft" \| "submitted" \| "approved" \| "released" \| "rejected" \| "cancelled" \| "obsolete"` | v2.3 增 `obsolete`（已失效）——同基线竞争单被他单 approve/release 自动置入（D30），终态 |

### 2.10 User 账户

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `U-001` 递增 |
| `username` | `string` | 登录名，3~20 位字母/数字/下划线，未删除账户内唯一；**创建后不可修改**（D33） |
| `passwordHash` | `string` | SHA-256 摘要，登录时比对（D15）；密码策略见 D36（6~32 位、不含空白字符） |
| `passwordCipher` | `string` | **密码密文**（v2.5，D39，仅演示环境）：密码经可逆加密后的密文，供超管"查看密码"时解密显示；与 `passwordHash` 同步写入（I19），不参与登录比对，不出现在任何查询资源里 |
| `phone` | `string` | 手机号，未删除账户内唯一，短信登录标识。内置 admin 为 `18500000000`（D17） |
| `displayName` | `string` | 姓名（必填）；单据的创建人/审核人经名字字典关联显示（D20/D35） |
| `employeeNo` | `string` | **工号**（v2.9，D43）：创建时生成、**创建后不可修改**，格式 `EMP{yyyymmdd}{4 位序号}`——`yyyymmdd` 取 `createdAt` 的创建日期、序号取 `id` 数字部分补零（`U-010` → `0010`），如 `EMP202612200010`；随 `id` 唯一（不按日重计），不参与登录，仅供展示标识（账号管理列表 / 数字孪生雇员详情） |
| `workStatus` | `"on_duty" \| "rest"` | **工作状态**（v2.9，D43）：`on_duty` 在岗 / `rest` 休息；创建默认 `on_duty`；本期无修改命令入口，仅查询展示（账号管理列表 / 数字孪生宿舍情况窗口），修改入口随领域演进另立裁决 |
| `roleIds` | `string[]` | 挂载角色，权限取并集 |
| `deleted` | `boolean` | **软删除标记**（D33，口径同 D25）：删除置 `true`，账户不可登录、不可被管理；名下单据的 `createdBy`/`reviewedBy` 保留 |
| `createdAt` / `updatedAt` | `number` | 创建 / 更新时间（账户列表按创建时间服务端排序，D24） |

派生口径（不落库）：**账户层级** = 所挂现存角色的最高 `level`（无角色为 0），供账户列表展示与筛选；账户是否可管理取决于所挂角色是否全部可管理（D32）。账户不带 `createdBy`——账户的可见范围由层级决定，不走数据权限的 `own` 过滤。

### 2.11 Role 角色 / Permission 权限点 / 数据权限

**模型：RBAC**。权限点不落库，是代码枚举；Role 落库持有权限集合与数据范围；User 挂角色。

| Role 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | 内置角色为语义 id（`role-superadmin` 等）；页面创建的角色为 `ROLE-0001` 递增 |
| `name` | `string` | 角色名称，未删除角色内唯一 |
| `level` | `number` | **角色层级**（D32）：正整数，数值越大层级越高；`1` = 非管理层，`≥ 2` = 管理层，内置超管为 `9` |
| `permissions` | `string[]` | 权限点集合，`["*"]` 表示通配全部 |
| `dataScope` | `"all" \| "department" \| "own"` | 数据权限范围（D14）；用户挂多角色时取最宽（`all > department > own`） |
| `deleted` | `boolean` | 软删除标记（D33）：被未删除账户引用的角色不可删除 |
| `createdAt` / `updatedAt` | `number` | 创建 / 更新时间 |

**权限点清单**（v1.7 扩充为三类；v1.8 随审核流调整操作点——删 confirm/cancel 增 audit/edit/delete/archive；与 §3 命令面一一对应，新增命令/页面/菜单必须同步新增权限点——零遗漏的关键）：

- **接口操作点**（`资源:动作`，如 po:create）——守护 §3 命令面，全部经 COMMAND_PERMISSION 映射；
- **页面访问点**（`资源:list`，如 po:list / wo:execute / user:list）——守护业务页面路由的可见性；
- **菜单结构点**（`menu:域[-组]`，如 menu:erp / menu:erp-purchase）——守护菜单树的分组节点；
- 完整清单以 `core/domain/permissions.ts` 的**权限目录** `PERMISSION_CATALOG` 为准（67 项，D34：扁平数组，每项含编码/名称/`parent`/类别/是否管理类/是否超管专属/依赖权限），`Permission` 类型与码表由目录派生，文档不再逐项罗列。**权限树**是目录按 `parent` 组装出的格式化结构（系统 → 业务域 → 权限点三级），不是第二份数据：每个权限点有且只有一个上级，树不交叉。**依赖权限**（`dependsOn`）表达"要有 X 必须同时有 Y"的功能依赖，可以跨树枝。权限目录是服务端数据，客户端一律经 `query.list` 获取（D35），不得内置；超级管理员 `["*"]` 恒通过。

| 资源 | 权限点 |
|---|---|
| 采购单 | `po:create` / `po:edit` / `po:audit` / `po:delete` / `po:receive` / `po:archive` |
| 销售单 | `so:create` / `so:edit` / `so:audit` / `so:delete` / `so:ship` / `so:archive` |
| 生产订单 | `mo:create` / `mo:edit` / `mo:audit` / `mo:delete` / `mo:release` / `mo:cancel` / `mo:archive` |
| 工单 | `wo:create` / `wo:pick` / `wo:start` / `wo:report` / `wo:cancel` |
| 变更单 | `eco:create` / `eco:submit` / `eco:approve` / `eco:reject` / `eco:release` / `eco:cancel` |
| 设备 | `eq:maintain` / `eq:resume` |
| 账户 | `user:list` / `user:create` / `user:edit` / `user:delete`（`user:edit` 同时守护重置密码，D33/D36）——管理类；`user:reveal`（查看密码，D39，仅演示环境）——超管专属 |
| 角色 | `role:list` / `role:create` / `role:edit` / `role:delete`——管理类 |
| 权限目录 | `permission:list`（权限目录查询接口，角色权限的显示与选择都要用）；菜单点 `menu:hrm-permission`（权限查询页所在的菜单组）——超管专属 |
| 系统 | `sys:reset`（重置演示数据）——超管专属 |

**角色层级与管理范围（D32）**——账户与角色管理的判定分两层，和"功能权限 + 数据权限"是同一思路：权限点决定能不能做这类操作，层级和权限覆盖决定能对谁做。

- **管理类权限点**：账户管理、角色管理的页面访问点、接口操作点与菜单结构点，以及 HRM 系统菜单点 `menu:hrm`（D40），共 11 项（`user:*`、`role:*`、`menu:hrm`、`menu:hrm-account`、`menu:hrm-role`）——"非 HRM 系统且非管理员角色不应拥有 HRM 系统的菜单权限"由此结构性成立：层级 1 的员工角色勾不到、也授不到 HRM 菜单点。
- **超管专属权限点**：由目录的"是否超管专属"一列标出，不在代码里写死清单。现有 `menu:hrm-permission`（权限查询页所在的菜单组）、`sys:reset`、`user:reveal`（查看密码，D39）共 3 项，不可授予任何角色，内置超管经通配持有。`permission:list` 不在其中：角色的权限显示与选择都要查目录，管理层角色都需要它；权限查询页只对超管可见，靠的是它所在的菜单组超管专属——组不可见，页面路由就不会注册。
- **依赖权限**：目录的"依赖权限"一列（`dependsOn`），表示要有 X 就必须同时有 Y，可以跨树枝。例如 `menu:hrm-role` 依赖 `role:list` 与 `permission:list`（角色管理菜单要能显示角色列表、要把权限编码翻成名称），`role:create` 不是依赖（不影响页面展示）。角色的权限集合必须对依赖封闭：持有 X，就必须持有 X 的全部依赖权限。
- **授予守卫（管理层门槛）**：管理类权限点只能授予层级 ≥ 2 的角色——"管理层以上的角色才能访问账户和角色管理"由此结构性成立。
- **全覆盖规则（管理范围）**：操作者**可管理的角色** = 层级严格低于操作者，且角色的全部权限点都被操作者拥有；**可管理的账户** = 所挂角色全部是可管理的角色（无角色的账户任何管理层都可管理）。新建角色、调整角色层级时，新层级同样要低于自己；账户与角色的全部写命令只作用于可管理对象，查询也只返回可管理对象。
- **授权上限**：给角色配置的权限点全部不能超出操作者自己拥有的（全集 ⊆ 操作者生效权限）；可分配给账户的角色也限于可管理的角色。
- **克隆规则**：不能创建与自己权限完全相同的角色，也不能把角色改成这样（仅在权限集合发生变化时比较）——否则同权限角色可以量产。
- **推论**：同级账户互相不可管理，所以没有人能修改自己的账户或角色，无法给自己提权；最高层级的内置超管不被任何人管理，不会被误删误改；通配 `*` 与超管专属权限点不可授予，内置超管始终唯一。
- **子集关系只存在于"谁管谁"这一对上**：业务经理的权限覆盖全部下级；同级的系统管理员互不包含——ERP 管理员不拥有 MES 操作员的权限，所以管不了 MES 操作员，也建不出、改不了 PLM 的角色。跨系统的角色（如车间主管）只有同时拥有其全部权限的角色能管；系统管理员建不出管理层角色（新角色层级须低于自己，而管理类权限点只授层级 ≥ 2 的角色）。
- 会话快照带账户层级与权限集合（`SessionUser.level` / `permissions`，登录时固化），供客户端在账户/角色编辑页预检可选范围；服务端校验是最终防线。

**越权检查语义**：

- **纵向越权**（低权用户执行高权操作）→ 由**功能权限**拦截：命令的权限点不在用户角色权限并集内即拒绝。
- **横向越权**（同级用户操作他人数据）→ 由**数据权限**拦截：`dataScope = all` 放行；`own` 要求目标单据 `createdBy` 为本人；`department` 预留（组织实体未引入，本次不生效，见 D14）。
- **管理越权**（管理层操作自己管不了的账户/角色）→ 由**管理范围**拦截（D32，§3.9）：目标须层级严格低于操作者且权限全被操作者拥有；授予超出自己拥有的权限、授予超管专属权限点、克隆自己的角色、保存缺依赖的权限集合，同样被拦。
- 校验统一发生在 **core 命令入口**（§3.8），UI 隐藏/禁用按钮只是体验层第二道防线，不构成安全边界。

**登录态**：登录成功后会话（用户 id + 角色快照）存 localStorage，路由守卫对未登录访问重定向登录页；登出清会话。

**免权限命令**（未登录语义，绕过 §3.8 第 2/3 步，但仍走 ctx 以外的全部校验）：`auth.handshake`（传输握手，属传输层非命令）、`auth.login`（**四要素登录**：账号+密码+手机号+短信验证码，v1.4 修订）、`sms.send`（发验证码）。另有会话工具方法 `auth.logout` / `auth.currentUser`：免权限点但需登录态，无会话时幂等返回成功（分级清单见架构文档 §4.7）。其余业务命令一律先过权限。

### 2.12 服务端运行时对象（不入业务 DB，存内存，重启即失效）

| 对象 | 生命周期 | 语义 |
|---|---|---|
| `SmsCode` | TTL 5 分钟，一次性，最多 5 次尝试失败即作废，同手机号 60 秒冷却 | 短信验证码 + **绑定 uuid**（v1.5/D17）：服务端生成码与随机 uuid 一并回显，登录须回传匹配 uuid，否则判验证码错误——验证码只能在发起发送的页面上使用。冷却期内重发被拒（9001）时，**响应 data 携带剩余冷却秒数 `{ cooldownSeconds }`**（v2.8/D42，向上取整）——客户端据此恢复倒计时 |
| `TransportKey` | TTL 30 分钟 | 页面↔服务端报文加密的动态密钥（C9，架构文档 §4.5）；握手发放，内存持有不落盘 |
| 冷却/尝试计数 | 随验证码对象 | 服务端强制，客户端倒计时只是 UX |

三者由 core 内存 KV 承载（TTL + 惰性过期，Redis 语义模拟，见架构文档 §4.6）。

---

## 3. 状态机定义

**设计原则**：状态只编码"行为差异"（能不能做什么），进度类信息（收货了多少、发了多少）一律用数量字段派生，**不设中间状态**。例如采购单没有 `partially_received` 态——"部分收货中"仍是 `approved`，进度看 `receivedQty vs qty`。看板上的"进行中"筛选均为派生视图。

**引擎约定**：下列转移表是**白名单**。任何 `(实体, 当前状态, 事件)` 组合若未命中表中行，引擎一律拒绝并抛领域错误（I3），UI 按钮的禁用逻辑只是第二道防线。标注【自动】的转移由引擎在触发事件同一事务内检查执行，UI 无对应按钮。

**create 约定**：各单据的 `create` 事件（无 → 初始态 `draft`；WO 为 `created`）不占转移表行，统一做字段级校验（引用存在、数量 > 0、行非空等；物料类型必须匹配：MO 的 `productCode` 须为成品，PO 行物料须为原料，SO 行物料须为成品——在 create 即拦截，不等到 audit/release 才暴露）+ §3.8 权限校验后落入初始态；WO 的 `create` 因守卫复杂（配额、BOM 快照）在 §3.4 单列。v1.8 起订单类单据（PO/SO/MO）设**编辑命令**（update，D21）：仅 `pending`（待审核）/`rejected`（未通过）可编辑，字段全量替换后**回到 pending 重新走审核**；`approved` 及之后一切状态不可编辑（已审核单据不可修改，D20）。WO/ECO 仍无 update（纠错 = 取消重建）。**事务性**：任一层校验失败（权限 / 字段 / 状态守卫），本次命令零副作用。

### 3.1 采购单

```mermaid
stateDiagram-v2
    [*] --> pending: create
    pending --> approved: audit(通过,落成交价,记审核人)
    pending --> rejected: audit(驳回,记审核人)
    pending --> pending: update(编辑)
    rejected --> pending: update(编辑后重归待审核)

    approved --> approved: receive(部分收货)
    approved --> completed: receive(全部收满,自动)
    approved --> archived: archive
    completed --> archived: archive

    archived --> [*]
```

| 当前状态 | 事件 | 守卫 | 副作用（同一事务） | 目标状态 |
|---|---|---|---|---|
| `pending` | `audit(pass)` | —（权限 `po:audit`，D20） | 通过：逐行生成成交单价落账 `price`（基准价 ±10% 随机，D16）并落 `reviewedBy`；驳回：仅落 `reviewedBy` | `approved` / `rejected` |
| `pending` / `rejected` | `update(supplier, lines)` | 同 create 字段校验（原料存在、数量 > 0） | 字段全量替换，`receivedQty`/`price` 清零；rejected 编辑后**重归待审核**（D21） | `pending` |
| `approved` | `receive(materialCode, qty)` | `qty > 0` 且 `qty ≤ 行.qty − 行.receivedQty` | 行 `receivedQty += qty`；原料入库 + 流水(`po_receiving`)；若全部行收满 → 【自动】转 `completed` | `approved` / `completed` |
| `approved` / `completed` | `archive` | — | 转已归档（数据保留，默认列表不再显示，D22） | `archived` |
| `pending` / `rejected` | `delete` | —（不走转移表；专用守卫码防他态误删） | 置软删除标记 `deleted = true`（数据保留，D22 修订/D25：查询接口恒不返回已删除数据，物理删除仅 D18 容量压缩） | 状态不变（行保留） |
| `approved` / `completed` / `archived` | `update` / `delete` | 非法（D20：已审核不可修改） | — | — |

### 3.2 销售单

```mermaid
stateDiagram-v2
    [*] --> pending: create
    pending --> approved: audit(通过,落售价,记审核人)
    pending --> rejected: audit(驳回,记审核人)
    pending --> pending: update(编辑)
    rejected --> pending: update(编辑后重归待审核)

    approved --> approved: ship(部分发货)
    approved --> completed: ship(全部发满,自动)
    approved --> archived: archive
    completed --> archived: archive

    archived --> [*]
```

| 当前状态 | 事件 | 守卫 | 副作用 | 目标状态 |
|---|---|---|---|---|
| `pending` | `audit(pass)` | —（权限 `so:audit`，D20） | 通过：逐行落账 `price` = 成品固定售价（D16）并落 `reviewedBy`；驳回：仅落 `reviewedBy` | `approved` / `rejected` |
| `pending` / `rejected` | `update(customer, lines)` | 同 create 字段校验（成品存在、数量 > 0） | 字段全量替换，`shippedQty`/`price` 清零；重归待审核（D21） | `pending` |
| `approved` | `ship(materialCode, qty)` | `qty > 0` 且 `qty ≤ 行.qty − 行.shippedQty` 且 `qty ≤ 该成品当前库存` | 成品出库 + 流水(`so_shipping`)；若全部行发满 → 【自动】转 `completed` | `approved` / `completed` |
| `approved` / `completed` | `archive` | — | 转已归档（数据保留，D22） | `archived` |
| `pending` / `rejected` | `delete` | —（软删除标记，D22 修订/D25） | 置 `deleted = true` | 状态不变 |
| `approved` / `completed` / `archived` | `update` / `delete` | 非法（D20） | — | — |

### 3.3 生产订单

```mermaid
stateDiagram-v2
    [*] --> pending: create
    pending --> approved: audit(通过,记审核人)
    pending --> rejected: audit(驳回,记审核人)
    pending --> pending: update(编辑)
    rejected --> pending: update(编辑后重归待审核)
    approved --> released: release
    pending --> cancelled: cancel
    released --> in_production: 【自动】首个工单开工
    released --> cancelled: cancel(无活动工单)
    in_production --> completed: 【自动】合格入库≥qty 且无活动工单
    in_production --> cancelled: cancel(无活动工单)
    approved --> archived: archive
    completed --> archived: archive
    completed --> [*]
    archived --> [*]
    cancelled --> [*]
```

| 当前状态 | 事件 | 触发方 | 守卫 | 副作用 | 目标状态 |
|---|---|---|---|---|---|
| `pending` | `audit(pass)` | 用户 | —（权限 `mo:audit`，D20） | 落 `reviewedBy` | `approved` / `rejected` |
| `pending` / `rejected` | `update(productCode, qty)` | 用户 | 同 create 字段校验（成品、数量 > 0） | 字段全量替换；重归待审核（D21） | `pending` |
| `approved` | `release` | 用户 | 该产品存在 `active` BOM | — | `released` |
| `pending` / `released` / `in_production` | `cancel` | 用户 | 无活动工单（否则要求先逐一取消工单，级联取消不做） | 已入库合格品与其库存保留（D5） | `cancelled` |
| `approved` / `completed` | `archive` | 用户 | — | 转已归档（D22） | `archived` |
| `released` | — | 【自动】 | 某工单发生 `start` | — | `in_production` |
| `in_production` | — | 【自动】 | `completedQty ≥ qty` 且无活动工单（I8） | — | `completed` |

自动转移在工单 `start` / `report` / `cancel` 事件的事务尾部检查；一次事件最多触发一条自动转移。

### 3.4 工单

```mermaid
stateDiagram-v2
    [*] --> created: create(快照BOM版本)
    created --> picked: pick(领料出库)
    created --> cancelled: cancel(未投产直接取消)
    picked --> in_progress: start(占用设备)
    picked --> cancelled: cancel(未开工,全额退料)
    in_progress --> completed: report(成品入库+释放设备)
    in_progress --> cancelled: cancel(结清:申报产出+退料+释放设备)
    completed --> [*]
    cancelled --> [*]
```

| 当前状态 | 事件 | 守卫 | 副作用 | 目标状态 |
|---|---|---|---|---|
| （无） | `create(productionOrderId, qty)` | MO 状态 ∈ {`released`, `in_production`}；`qty > 0`；该产品存在 `active` BOM；`Σ有效工单.qty + Σ取消工单.申报和 + qty ≤ MO.qty + MO.scrappedQty`（D2 补产配额，D29 口径推广） | 按 D1 快照当前 active BOM 到 `bomId` | `created` |
| `created` | `pick` | 按 `bomId` 明细 × `qty` 逐行校验原料库存充足 | 原料出库 + 流水(`wo_picking`)；落账 `pickedQty` | `picked` |
| `created` | `cancel(qualified?, defective?)` | 申报恒为 0（未投产无产出，非 0 判 5009，D29） | —（无产出无领料） | `cancelled` |
| `picked` | `start` | ∃ `idle` 设备（自动分配 id 最小者，D8） | 设备 `idle → occupied`、回填 `workOrderId`；【自动】检查 MO → `in_production` | `in_progress` |
| `picked` | `cancel(qualified?, defective?)` | 申报恒为 0（**已领料未开工**，不可能有产出，非 0 判 5009，D29） | **全额退料**（D3）：已领料未消耗逐项入库 + 流水(`wo_return`) + `pickedQty` 清零 | `cancelled` |
| `picked` / `in_progress` | `cancel(qualified, defective)` | `qualified ≥ 0`、`defective ≥ 0`（整数）；`qualified + defective ≤ qty`（超过判 5010；= qty 为满额中断补报，零退库，D28） | **取消结清（D26/D28，对齐 SAP TECO）**：合格数成品入库 + 流水(`wo_finished_in`)；报废落账不入库；`MO.completedQty += qualified`、`MO.scrappedQty += defective`（【自动】转移检查天然覆盖）；**退回未开始部分用料**：`单件用料[m] × (qty − 申报和)`（物料守恒：领料总量 = 已消耗 + 退回；申报和 = qty 时零退库，纯取消 0/0 时全额退回与 D3 一致）+ 流水(`wo_return`) + `pickedQty` 清零；释放设备 → `idle`；落账 `completedQty / scrappedQty` | `cancelled` |
| `in_progress` | `report(qualified, defective)` | `qualified ≥ 0`、`defective ≥ 0`、`qualified + defective = qty` | 合格数成品入库 + 流水(`wo_finished_in`)；落账 `completedQty / scrappedQty`；释放设备 → `idle`；`MO.completedQty += qualified`、`MO.scrappedQty += defective`；【自动】检查 MO → `completed` | `completed` |
| `completed` / `cancelled` | 任何 | 非法 | — | — |

**取消结清的材料留痕（D26）**：领料出库（`wo_picking`）、退料入库（`wo_return`）、成品入库（`wo_finished_in`）三类流水均按 `refId = 工单 id` 留痕——材料使用/未使用情况以流水为准（I2 可重放对账），工单详情视图按 refId 聚合展示台账，不设冗余字段。

### 3.5 设备

```mermaid
stateDiagram-v2
    [*] --> idle: seed
    idle --> occupied: occupy(引擎)
    occupied --> idle: release(引擎)
    idle --> maintenance: maintain
    maintenance --> idle: resume
```

| 当前状态 | 事件 | 触发方 | 守卫 | 副作用 | 目标状态 |
|---|---|---|---|---|---|
| `idle` | `occupy(workOrderId)` | 引擎（工单 `start`） | — | 落账 `workOrderId` | `occupied` |
| `occupied` | `release` | 引擎（工单 `report` / `cancel`） | `workOrderId` 匹配 | `workOrderId = null` | `idle` |
| `idle` | `maintain` | 用户 | — | — | `maintenance` |
| `maintenance` | `resume` | 用户 | — | — | `idle` |
| `occupied` | `maintain` | 用户 | **非法**（须先完成/取消工单） | — | — |

### 3.6 变更单（ECO）

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> submitted: submit
    draft --> cancelled: cancel
    submitted --> approved: approve
    submitted --> rejected: reject
    approved --> released: release(创建新BOM版本并切换)
    draft --> obsolete: 自动失效(D30)
    submitted --> obsolete: 自动失效(D30)
    approved --> obsolete: 自动失效(D30)
    released --> [*]
    rejected --> [*]
    cancelled --> [*]
    obsolete --> [*]
```

| 当前状态 | 事件 | 守卫 | 副作用 | 目标状态 |
|---|---|---|---|---|
| `draft` | `submit` | `newLines` 每行物料存在且 `qty > 0`；与该产品当前 active 版本明细不同（无实质变更不允许提交；D31 后此守卫为防基线漂移后巧合相同的兜底） | 落账 `baseBomId` = 该产品当前 active 版本 | `submitted` |
| `draft` | `cancel` | — | — | `cancelled` |
| `submitted` | `approve` | `baseBomId` 仍为该产品当前 active 版本（陈旧检测，防基线漂移） | **自动失效（D30）**：同产品同 `baseBomId` 的其他在途单（draft/submitted/approved）→ `obsolete` | `approved` |
| `submitted` | `reject` | — | — | `rejected`（终态；重新变更走新 ECO） |
| `approved` | `release` | `baseBomId` 仍为该产品当前 active 版本（漂移防御，6004；D30 生效后结构性不可达，兜底） | 创建新 Bom：`version = max + 1`、`lines = newLines`、`status = active`、`ecoId` 回填；**当前 active 版本** → `superseded`（I6 先替后切）；**自动失效（D30）**同 approve；ECO 落账 `newBomId` | `released` |
| `approved` | 长期挂起 | — | 允许，不设超时自动失效 | — |
| `rejected` / `released` / `cancelled` / `obsolete` | 任何 | 非法 | — | — |

并发变更语义（v2.3 修订，D30）：`newLines` 是**完整明细**（非增量 diff）。**同一基线（同产品同 `baseBomId`）的在途单至多一张**（I15）——任一单 `approve` 或 `release` 时，同基线的其他在途单（draft/submitted/approved）自动置为 `obsolete`（已失效，终态）：批准即排他，杜绝"两张同基线单先后发布互相顶替"的冲突（原"先后 release 均合法、后发者胜"语义经实测否决，v1.1-r2 旧口径废止）。不同基线（先后演进，基线随 release 切换）的变更单互不波及；`approve`/`release` 的陈旧检测（6004）保证提交基线不漂移。**create 拦截（D31）**：`eco.create` 即校验 `newLines` 与该产品当前 active 版本明细完全相同 → 6003（不允许创建无实质变更的草稿；submit 同名守卫降级为漂移后巧合相同的兜底）。在制工单不受版本切换影响——`WO.bomId` 创建时快照（D1），旧版本按快照做完，新工单取新 active 版本（对齐 SAP"订单 BOM 固化、在制 run out"惯例）。

### 3.7 BOM

无用户事件。`active → superseded` 仅由 ECO `release` 触发；创建新版本也仅由 ECO `release` 触发。其余字段全生命周期不可变（I7）。物料与初始 BOM 均为**种子只读**，无维护命令（BOM 演进仅经 ECO）。

### 3.8 横切：命令入口权限校验（纵向/横向越权检查）

引擎每个命令处理器的统一入口流程，在任何状态机守卫**之前**执行：

1. **取操作者上下文**：命令必须携带 `ctx.user`（登录用户），缺失即拒绝（I13）——杜绝"无主"写操作，它同时也是各单据 `createdBy` 的来源。
2. **功能权限校验（拦纵向越权）**：取用户角色权限并集，是否包含该命令的权限点（`superadmin` 的 `["*"]` 恒通过）。不包含 → 拒绝，返回 `FORBIDDEN` 类领域错误。
3. **数据权限校验（拦横向越权）**：按目标资源校验 `dataScope`——`all` 放行；`own` 要求目标单据 `createdBy === ctx.user.id`；`department` 本次不生效（D14）。不满足 → 同样 `FORBIDDEN`。
4. 通过后才进入 §3 各转移表的守卫与副作用。

约定：校验失败是**领域错误**（与非法转移同类），引擎不产生任何部分状态修改；UI 侧按钮的隐藏/禁用只是体验层优化，不构成安全边界——安全边界唯一存在于 core 命令入口（模拟了服务端，就要模拟服务端的安全语义）。权限校验仅作用于**用户命令**；引擎内部事件（`occupy / release / supersede` 及各【自动】转移）在用户命令同一事务内执行、继承该事务已通过的合法性，不经权限校验。查询类命令同样受数据权限约束：按 `dataScope` 过滤结果集（`own` 仅返回本人单据）——本次 admin 为 `all` 无实际过滤，但过滤框架生效。

**领域错误编码**（v1.6 分段制）：业务码 `0 = 成功`；错误码为四位分段制——**千位 = 业务域**（通用引擎 1、采购 2、销售 3、生产 4、工单 5、变更 6、设备 7、认证会话 8、短信 9），段内自 001 递增，每域至多 999 个；**新业务错误必须创建新码，禁止复用他码**（不同验证逻辑必不同码）；现有码：通用 1001 FORBIDDEN / 1002 INVALID_TRANSITION / 1003 GUARD_FAILED / 1004 NOT_FOUND / 1005 VALIDATION / 1006 UNKNOWN_COMMAND / 1007 NOT_IMPLEMENTED / 1008 INVALID_KEY（备用，实际走 401），认证 8001 AUTH_FAILED / 8002 LOGIN_FIELDS_INCOMPLETE / 8003 PHONE_FORMAT_INVALID / 8004 NO_SESSION / 8005 UNKNOWN_RESOURCE，短信 9001 SMS_COOLDOWN / 9002 SMS_INVALID / 9003 PHONE_NOT_BOUND / 9004 PHONE_REQUIRED，采购 2001~2005（D2 落地）。v2.4（D32~D36）起 8xxx 段名由"认证会话"扩为**认证与权限**，新增 8006 USER_FIELDS_INVALID / 8007 USER_USERNAME_TAKEN / 8008 USER_PHONE_TAKEN / 8009 USER_OUT_OF_SCOPE / 8010 USER_ROLE_NOT_ASSIGNABLE / 8011 PASSWORD_POLICY / 8012 ROLE_FIELDS_INVALID / 8013 ROLE_NAME_TAKEN / 8014 ROLE_LEVEL_INVALID / 8015 ROLE_OUT_OF_SCOPE / 8016 ROLE_PERMISSION_DENIED / 8017 ROLE_MANAGEMENT_LEVEL_REQUIRED / 8018 ROLE_SUPERADMIN_ONLY / 8019 ROLE_IN_USE / 8020 ROLE_CLONE_FORBIDDEN / 8021 PERMISSION_UNKNOWN / 8022 ROLE_PERMISSION_DEPENDENCY；v2.5（D39）新增 8023 PASSWORD_CIPHER_UNREADABLE；v2.7（D41）新增 8024 PASSWORD_WRONG。错误码与提示词**单文件**定义（`core/domain/error-codes.ts`），服务端只回错误码（提示词自动取自 ERROR_MESSAGES，服务端禁提示词字面量），前端读该文件显示；业务码与网络状态码（200/401/500）分层，全表见架构文档 §4.7。

### 3.9 账户与角色管理（D32~D36、D39）

账户与角色是主数据，没有状态机：增删改命令不占转移表行，守卫全部在 handler 内完成。命令入口在 §3.8 权限校验之后统一执行**管理范围校验**（§2.11 全覆盖规则），任一校验失败零副作用。

| 命令 | 权限点 | 守卫 | 副作用 | 错误码 |
|---|---|---|---|---|
| `user.create(username, password, displayName, phone, roleIds)` | `user:create` | 账号 3~20 位字母/数字/下划线；姓名必填；密码符合策略（D36）；手机号格式；账号、手机号未被未删除账户占用；`roleIds` 每个角色都是操作者可管理的角色 | 发号 `U-xxxx`，`deleted = false`；密码散列与密码密文（D39）一并落库 | 8006 / 8011 / 8003 / 8007 / 8008 / 8010 |
| `user.update(id, displayName, phone, roleIds)` | `user:edit` | 目标是操作者可管理的账户；姓名、手机号格式；手机号未被他人占用；`roleIds` 同 create | 更新姓名/手机号/角色；吊销该账户全部会话 | 8009 / 8006 / 8003 / 8008 / 8010 |
| `user.resetPassword(id)` | `user:edit` | 目标是操作者可管理的账户 | 以注入随机源生成 6 位数字密码并落散列与密码密文（D39）；吊销该账户全部会话；**新密码明文随响应返回一次**（供上级转告；超管此后可经 `user.revealPassword` 再查看）；不强制本人修改 | 8009 |
| `user.delete(id)` | `user:delete` | 目标是操作者可管理的账户 | 软删除（`deleted = true`）；吊销该账户全部会话；名下单据与审计字段保留 | 8009 |
| `user.revealPassword(id)` | `user:reveal`（超管专属，D39） | 目标是操作者可管理的账户 | 无（只读，仅演示环境）：命令总线完成权限与管理范围校验并取回密码密文，认证控制器解密后返回 `{ id, password }`；不改任何状态、不吊销会话 | 8009 / 8023 |
| `role.create(name, level, dataScope, permissions)` | `role:create` | 名称必填且未被未删除角色占用；`level` 为正整数且低于操作者层级；权限点均在权限目录内；授权上限、授予守卫、克隆规则与权限依赖（§2.11）；`*` 与超管专属权限点不可授予 | 发号 `ROLE-xxxx` | 8012 / 8013 / 8014 / 8021 / 8016 / 8017 / 8018 / 8020 / 8022 |
| `role.update(id, name, level, dataScope, permissions)` | `role:edit` | 目标是操作者可管理的角色；现层级与新层级均低于操作者；其余同 create（克隆规则仅在权限集合发生变化时比较） | 更新名称/层级/数据范围/权限；权限、层级或数据范围有变化时吊销全部持有者的会话（仅改名不吊销） | 8015 / 同 create |
| `role.delete(id)` | `role:delete` | 目标是操作者可管理的角色；未被任何未删除账户引用 | 软删除 | 8015 / 8019 |

补充约定：

- **软删除的账户**：不可登录（8001，统一文案不暴露账户状态）、不可发送验证码（9003）、token 即时失效、对一切命令不可达（1004）、不出现在账户管理列表；仅名字字典保留其姓名（D35）。账号与手机号的唯一性只在未删除账户内成立，删除后可被新账户复用。
- **会话吊销**（D36）：会话快照在登录时固化，而服务端每次请求按当前角色重建校验——权限变更对服务端即时生效；吊销 token 是为了消除客户端的过期快照（菜单、按钮）：受影响账户下次请求得到 1001，重新登录即可。操作者若自己持有被修改的角色，同样会被登出。
- **密码散列前置**：散列是异步运算而命令总线是同步的。`user.create` 的密码在进入命令总线之前由认证控制器完成散列，handler 只接收散列值。v2.5（D39）起加密同理：认证控制器在散列的同时把密码加密为 `passwordCipher`，一并交给 handler 落库；`user.resetPassword` 的随机密码同样先散列、加密再进总线。
- **查看密码（D39，仅演示环境）**：密码密文不参与鉴权，只服务超管的"查看密码"。`user.revealPassword` 经命令总线统一完成权限点（`user:reveal`，超管专属）与管理范围校验，取回密文后由认证控制器解密返回明文——解密不进总线（异步运算，与散列前置同理、方向相反）。密码明文只能经该命令单条取回，`accounts` 等查询资源恒不含散列与密文。这是对"密码只落摘要、从不还原"（D15）的显式演示例外，真实系统不存在该能力。
- **忘记密码**：系统没有身份核验能力，不提供自助找回。由上级在账户管理里重置为随机密码后转告；**自助修改本人密码**已落地（D41，v2.7）：登录用户经导航栏用户菜单进入修改密码页，命令 `auth.changePassword(oldPassword, newPassword)`——免权限点但需登录态（§2.11 分级②，任何登录用户都可修改**自己**的密码）；旧密码验证失败 → 8024（只作用于本人，无枚举面，文案明确提示）；新密码策略同 D36（8011）；散列与密码密文成对落库（I19）；**修改成功即吊销该账户全部会话——本人需重新登录**（与 D36 吊销口径一致：消除其它设备的旧凭据）。
- **谁来操作 HRM**：不设专职 HRM 角色。账户与角色管理由各系统管理员及其上级（业务经理、超管）操作——管理员都要创建和维护自己的部下，管理类权限点与权限目录查询（`permission:list`）随角色一并授予；每个管理员能管的范围由全覆盖规则限定在自己的权限之内。

---

## 4. 跨系统联动规则

联动是本项目的灵魂，全部由引擎在同一事务内完成，UI 只是展示结果。共 5 条：

| # | 名称 | 触发 | 链路 | 各系统可见效果 |
|---|---|---|---|---|
| L1 | ERP → MES | 生产订单 `release` | MO 进入 MES 看板，"开工单"可用 | ERP：状态徽标变"已下达"；MES：看板出现新订单 |
| L2 | MES → ERP | 工单 `report` | 合格数成品入库 + 流水；MO 累计落账；MO 自动转移（`in_production` / `completed`） | MES：工单 completed、设备释放；ERP：订单进度与状态更新、库存卡片增加、Dashboard 统计刷新 |
| L3 | PLM → MES | ECO `release` | active BOM 切换到新版本；**此后新创建的工单**快照新版本、按新版领料；已存在工单不受影响（D1） | PLM：ECO released、版本列表更新；MES：新工单领料量按新 BOM |
| L4 | ERP → 库存 | 采购 `receive` / 销售 `ship` | 原料入库 / 成品出库 + 流水 | ERP：库存页、Dashboard 即时反映 |
| L5 | MES → 现场 | 工单 `start` / `report` / `cancel` | 设备占用 ↔ 释放 | MES：现场看板设备状态灯、工单进度即时刷新 |

**演示 L3 的标准剧本**（承接主演示链路，单据号顺延）：创建并下达 MO-0002（AB×2）→ 开 WO-0002（批量 1）领料，出库 A×1、B×1（v1）→ PLM 变更 AB 为 2A+1B 并 release → 开 WO-0003（批量 1）领料，出库 A×2、B×1（v2）→ 面板对比两张工单的领料流水。这一幕同时验证 D1 与 L3（库存校验：主链路后 A 余 80 ≥ 3、B 余 100 ≥ 2，可行）。

## 5. 全局不变式

单测断言的直接来源（开发节奏第 2 天交付物：领域逻辑单测）。每条在任何操作后都必须成立：

| # | 不变式 | 验证方式 |
|---|---|---|
| I1 | 任意时刻所有物料库存余量 ≥ 0 | 引擎守卫（出库类事件前置校验）+ 单测 |
| I2 | 每个物料余量 = `openingBalance` + Σ 现存流水（`in` 计正、`out` 计负）；`openingBalance` 日常恒为 0，仅在容量压缩（D18）时吸收被删流水的净额，保证压缩后重放对账仍成立 | 单测：重放流水对账（含压缩后） |
| I3 | 任何状态转移必须命中转移表白名单，否则引擎抛领域错误 | 单测：非法转移用例 |
| I4 | `Σ有效工单.qty + Σ取消工单.申报和 ≤ MO.qty + MO.scrappedQty`（补产配额，D2/D29 口径） | 引擎守卫 + 单测 |
| I5 | 工单 `report`：`qualified + defective = qty` | 引擎守卫 + 单测 |
| I6 | 同一 `productCode` 的 BOM 中 `active` 恰好一个 | 引擎守卫（release 事务内先替后切）+ 单测 |
| I7 | BOM 一经 active，业务字段不可变，仅可 `active → superseded` | 类型设计（readonly）+ 单测 |
| I8 | MO `completed` 当且仅当 `completedQty ≥ qty` 且无活动工单 | 引擎自动转移 + 单测 |
| I9 | 设备 `occupied` ⟺ 其 `workOrderId` 指向的工单为 `in_progress`（引用双向一致） | 单测：一致性遍历 |
| I10 | 行级数量守卫：`receivedQty ≤ qty`、`shippedQty ≤ qty`、发货 ≤ 现有库存 | 引擎守卫 + 单测 |
| I11 | 全部实体 id 全局唯一；`WO.bomId` 必须指向已存在的 BOM | 引擎守卫 + 单测 |
| I12 | 终态（`completed / cancelled / rejected`）不可再发生任何转移 | I3 的特例，单测覆盖 |
| I13 | 所有**用户命令**必须携带操作者上下文并通过功能权限 + 数据权限校验（纵向/横向越权一律拒绝）；`superadmin` 恒通过；引擎内部事件豁免（§3.8） | 引擎入口拦截 + 单测：以构造的低权/他人身份上下文调用命令，断言业务码 1001 且状态零变更 |
| I14 | 采购成交单价 ∈ 基准价 × [0.9, 1.1)（半开区间，与随机源 [0,1) 语义一致），四舍五入至 2 位小数；随机源可注入，单测用固定序列断言区间边界 | 引擎生成逻辑 + 单测 |
| I15 | 同一基线（同产品同非空 `baseBomId`）的 ECO 中，处于在途态（`draft`/`submitted`/`approved`）的**至多一张**——由 `approve`/`release` 事务尾部的自动失效扫描维护（D30）；不同基线/不同产品互不波及 | 引擎副作用 + 单测 |
| I16 | 管理范围与授权上限：账户/角色写命令的作用对象恒为操作者可管理的对象——层级严格低于操作者，且全部权限被操作者拥有（账户看所挂角色）；角色经命令落库的权限集合恒 ⊆ 操作者生效权限，且不与操作者生效权限完全相同；通配 `["*"]` 与超管专属权限点恒只出现在内置超级管理员角色上（D32） | 引擎守卫 + 单测：构造同级/上级/权限未被覆盖的目标、越权授予与克隆角色，断言专用码且零变更 |
| I17 | 管理层门槛：管理类权限点恒只出现在 `level ≥ 2` 的角色上（D32 授予守卫） | 引擎守卫 + 单测：向层级 1 的角色授予管理类权限点 → 8017 |
| I18 | 权限依赖：角色的权限集合对目录的依赖关系封闭——持有某权限点，就持有它的全部依赖权限；通配 `["*"]` 视为全部持有（D34） | 引擎守卫 + 单测：构造缺依赖的权限集合 → 8022 |
| I19 | 密码密文与散列对应同一个密码：对任意账户，解密 `passwordCipher` 得到的明文，其散列恒等于 `passwordHash`（D39）——凡改写 `passwordHash` 的入口必须同步改写 `passwordCipher` | 写入点收敛（种子常量、认证控制器的加密前置）+ 单测：遍历种子账户以及新建、重置密码后的账户，断言 `digest(open(passwordCipher)) === passwordHash` |

## 6. 初始种子数据

| 实体 | 内容 |
|---|---|
| Material | `A` 原料 件 safety 50 基准价 ¥10；`B` 原料 件 safety 50 基准价 ¥25；`AA` 售价 ¥80；`AB` 售价 ¥70；`BB` 售价 ¥60 |
| Bom | `BOM-AA-v1`(2A)、`BOM-AB-v1`(1A+1B)、`BOM-BB-v1`(2B)，全部 active、`ecoId = null` |
| Equipment | `EQ-001 CNC-01`、`EQ-002 CNC-02`、`EQ-003 ASM-01`，全部 idle |
| User | `admin` / `88888888`（SHA-256 落库，D15；v2.5 起另存密码密文，D39），手机号 `18500000000`（D17），挂内置角色 `superadmin`；另有 8 个演示账户（手机号 `18500000001` 起递增，初始密码 `123456`），矩阵见 D37；v2.9（D43）起全部账户带 `employeeNo`（种子 `createdAt = 0`，按规则生成为 `EMP197001010001` 起顺序编号）与 `workStatus = "on_duty"` |
| Role | `superadmin`：`permissions = ["*"]`、`dataScope = all`；`erp_clerk / mes_operator / plm_engineer` 仅预留命名（D13）；v2.4（D37）起全部角色带 `level`，三个预留角色补齐权限并新增 5 个演示角色 |
| Inventory | 全部 0 —— 从零起步，完整演示"采购→生产→销售"全链路 |
| 单据 | 空。首单号从 `-0001` 起 |

持久化：全部种子 + 运行数据整体序列化为一个 localStorage key；首次加载无数据时写入种子；提供"重置演示数据"入口（开发面板，开发节奏第 7 天决定去留）。

## 7. 裁决记录

每条含推荐结论与理由。本节已随 v1.1 冻结，领域实现以本文档为准；任何变更先改本文档并在变更记录登记，再改码。

| # | 议题 | 结论 | 理由与备选 |
|---|---|---|---|
| D1 | BOM 版本绑定时机 | **工单创建时快照 `bomId`，领料校验永远用快照版本**；ECO 生效只影响此后新建工单 | 制造业按发布版次生产，保证可追溯（审计时能回答"这单用的是哪版 BOM"）。备选"领料时实时取 active"会把历史工单领料量悄悄改掉，破坏 I2 对账，否决 |
| D2 | 报废与补产 | 质检产出合格+报废；报废不入库；补产配额 `Σ有效工单.qty ≤ MO.qty + MO.scrappedQty`；完工条件 `completedQty ≥ qty` | 让质检环节有真实业务意义，演示"报废→补产"闭环。备选"不合格即整单重做"过于粗糙 |
| D3 | 取消已领料工单 | **全额退料入库**（流水 `wo_return`），已 `picked / in_progress` 的工单取消时退料，`in_progress` 同时释放设备 | 库存守恒（I1/I2）要求料必须有去处；真实 MES 亦有退料流程。备选"不允许取消已领料工单"演示卡死风险高 |
| D4 | 销售库存预留 | **不做预留**。确认订单不锁库存，发货时按当时库存守卫，支持部分发货 | 预留引入"已预留/可用量"二阶库存概念，状态机复杂度翻倍，MVP 不值。列第 8 节"规划中" |
| D5 | 取消后已发生的库存事实 | **不回滚**。部分收货后取消：已入库保留，剩余作废；部分发货后取消：已发货不退 | 与 D3 的退料不冲突——退料是"未消耗物料归还"，这里守卫的是"已完成的库存事实不凭空消失"。简化且自洽 |
| D6 | 生产订单行结构 | **单产品单数量**（一行），多行生产订单不做 | 多行会让工单归属、完工判定全部按行展开，复杂度显著上升而演示收益为零。采购/销售保留多行（一单采 A+B、一单卖多成品，省操作步骤） |
| D7 | ECO 生效语义 | **两步**：`approve`（批准）→ `release`（发布生效，切换 active BOM）；BOM 版本化不可变 | 演示节奏可控（批准了还可以先不生效，讲完 L3 再点 release）；版本不可变是可追溯性的根 |
| D8 | 设备模型 | 所有设备**通用、不分工艺路线**；工单 `start` **自动分配** id 最小的 idle 设备 | 工艺路线（routing）是独立领域，砍掉；自动分配少一次交互。备选"手动选设备"留作润色项 |
| D9 | 时间 | 时间戳一律取操作真实时间；**无模拟时钟**、无"快进一天" | 计划文档已定事件驱动。看板"今日"聚合在演示当天自然成立 |
| D10 | 库存流水 | 增设 `InventoryMovement`：**任何库存变化必须产生流水**；余量冗余存储，单测重放对账（I2） | 成本一个实体，换来审计/追溯能力（面试亮点："每一颗料的来龙去脉可查"） |
| D11 | 报工与质检 | 合一：`report(qualified, defective)` 一次动作完成报工+质检，合格自动入库；不设独立"质检中"状态 | 状态最小化原则；弹窗录数即可演示报废场景。备选独立质检岗+抽检，属第 8 节 |
| D12 | 用户与操作人 | **登录制**：内置超级管理员 `admin / 88888888` 拥有全部权限；普通账户与角色矩阵系统搭好后填充，权限校验框架本次落地（D13）；各单据 `createdBy` = 登录用户 | 账户是权限与审计的前提；超管兜底保证演示全流程无阻。v1.1 修订（原为无登录固定操作人） |
| D13 | 权限模型 | RBAC：权限点 `"资源:动作"` 枚举并与 §3 命令面一一对应；角色持权限集合 + `dataScope`；功能权限拦纵向越权、数据权限拦横向越权；校验统一在 core 命令入口（§3.8），UI 隐藏按钮不算安全边界 | 与命令面同构使权限清单零遗漏，新增命令自动获得权限点；校验收口在"服务端"（core）符合纵深防御。备选"页面级权限"粒度过粗，拦不住命令级滥用 |
| D14 | 数据权限范围 | `dataScope ∈ all / department / own`；本次 `own` 规则落地并单测（构造第二用户上下文验证横向拦截），`department` 预留（组织实体未引入） | 数据权限的关键是规则引擎先于数据存在；用构造上下文单测可在无第二账户时验证越权拦截。今后若引入 HR/组织主数据，`department` 即有真实落点 |
| D15 | 凭据存储 | 密码用**不可逆散列**（`HashAlgorithm`，默认 SHA-256）摘要落库，登录只比对摘要、从不还原；与可逆传输加密（`CryptoAlgorithm`）**分属两类算法**——即使可逆算法被破译也不泄露密码。文档注明演示级实现（无盐），生产应加盐慢哈希（bcrypt/argon2，属后端职责） | 可逆/不可逆分治（v1.3 修订）：凭据散列与传输加密的安全目标不同，接口必须分开；前端 demo 也要展示安全意识；实现成本一个 `crypto.subtle.digest` |
| D16 | 物料价格 | Material 增 `price`：原料为**基准价**，采购 `confirm` 时逐行按基准价 ±10% 随机生成成交价落账；成品为**固定售价**，销售 `confirm` 落账；随机源可注入（默认 `Math.random`，单测注入固定序列） | 每次采购价不同更真实，金额口径为 Dashboard 预留扩展；可注入随机源保证单测确定性。财务/成本核算仍不做（§8） |
| D17 | 登录与短信验证码 | **四要素登录**（账号+密码+手机号+短信验证码同时验证）+ **验证码绑定发送会话 uuid**（v1.5 修订）。验证码假通道：服务端生成 6 位码 + **随机 uuid** → 一并回显给客户端并标注"模拟发送"；码 TTL 5 分钟、一次性、最多 5 次尝试失败作废、同手机号 60 秒冷却（服务端强制）；发送前置校验手机号格式（前端本地拦截 + 服务端兜底）；**uuid 由发起发送的页面内存持有，登录时须随请求回传**，无 uuid/uuid 不匹配/码错/过期/已消费均判验证码错误（9002 SMS_INVALID）——验证码只能在点击"发送验证码"的页面上使用，防截获验证码后在他人页面登录。校验顺序与错误分离：字段完整性（8002）→ 手机号格式（8003）→ **登录信息匹配**（账号+密码(hash)+手机号指向同一用户，对不上 → 8001 AUTH_FAILED"账号、密码或手机号不匹配"，**不消费验证码、不计尝试次数**）→ **验证码校验**（uuid+码 → 9002 SMS_INVALID"验证码错误或已失效"，计入尝试次数）→ 全部通过才消费验证码并建会话；**两类都对不上时优先提示验证码错误（9002 先验）**。手机号唯一，admin 默认 `18500000000`。登录页同时是未登录/会话失效的重定向落点（越权测试的返回页） | 四要素=双因子叠加（所知密码+所持手机验证码）；uuid 绑定发送会话堵住"截获验证码异地登录"；先验登录信息使**密码错误不消耗验证码**（改对密码即可用原码重试，码 TTL 5 分钟兜底防爆破）；错误分离 + 优先级（9002 SMS_INVALID 优先）为用户裁决；运行时对象语义见 §2.12 |
| D18 | 库存历史压缩（容量越界） | localStorage 超阈值（暂定 4MB，写死）时触发**可替换压缩策略**：默认策略删最旧的**终态**单据（MO 须全部工单终态）及其**强关联数据**（子工单、关联流水），被删流水净额折入 `openingBalance` 保 I2；进行中单据、ECO/BOM/物料/设备/用户永不删 | localStorage 有上限且审计流水是唯一无限增长的数据——压缩对象选流水与终态单据；openingBalance 折算使"重放对账"在压缩后仍成立（I2 已更新口径）。策略接口可注入满足"支持替换"，默认策略写死满足"暂不写新策略" |
| D19 | 订单审核流 | 订单类单据（PO/SO/MO）创建后为**待审核**（`pending`）；拥有审核权限的用户审核：通过 → **已审核**（`approved`，PO/SO 的价格落账移至审核通过时）并记录审核人；驳回 → **未通过**（`rejected`）；待审核/未通过可**编辑**（update），编辑后重归待审核；已审核及之后一切状态**不可修改**。原 `draft/confirmed/cancelled` 状态值废弃（PO/SO），`cancel` 命令由 delete/archive 替代（MO 保留 cancel） | 工作人员录入错误需要纠错通道 + 关键单据需要复核闸口；审核人可追溯（见 D20）；状态值语义化（pending/approved/rejected）直白可辨 |
| D20 | 审核人记录 + 用户名字 | 订单表新增 `reviewedBy`（审核人用户 id，审核动作落账，通过/驳回均记）；创建人 id 即既有 AuditFields.`createdBy`（不新加列）。用户表 `displayName`（名字）字段 v1.2 即已存在，v1.8 起进入会话（SessionUser）并在列表展示**创建人名字/审核人名字**（客户端经 `query.list("users")` 关联 id → displayName）；admin 默认"超级管理员" | 单据责任可追溯到人；名字展示比 id 可读；复用既有字段零迁移成本 |
| D21 | 订单编辑 | `po.update` / `so.update` / `mo.update`：仅 `pending`/`rejected` 可编辑，字段全量替换（PO 行 receivedQty/price 清零、SO 行 shippedQty/price 清零），rejected 编辑后重归 `pending` 重新走审核；权限点 `*:edit`；已审核及之后不可编辑 | "至少修改一次后变回待审核"的用户要求；全量替换语义最简（行项目重建），部分收发数据清零防脏账 |
| D22 | 订单删除与归档 | **未审核通过**（pending/rejected）订单可**删除**（`po.delete` 等命令，不走转移表、手动守卫 + 专用错误码防他态误删；v1.9 修订为软删除标记——查询接口恒不返回已删除数据，物理删除仅 D18 容量压缩）；**审核通过后**（approved/completed）不可删除，只能**归档**（`po.archive` 等 → `archived`，数据保留）；列表默认只显示未归档，可筛选已归档/全部；权限点 `*:delete` / `*:archive`；MO 的 `cancel` 保留（无活动工单守卫不变） | 删错数据的风险用审核闸口前置拦截：未审核=未生效可删；已审核=已生效只能归档留痕 |
| D23 | 操作权限点扩充 | 权限点 48 → **56** 项：删除 `po:confirm`/`po:cancel`/`so:confirm`/`so:cancel`（4），新增 `po:edit`/`po:audit`/`po:delete`/`po:archive`、`so:edit`/`so:audit`/`so:delete`/`so:archive`、`mo:edit`/`mo:audit`/`mo:delete`/`mo:archive`（12）；COMMAND_PERMISSION 同步（po.audit/po.update/po.delete/po.archive 等新命令，po.confirm/po.cancel/so.confirm/so.cancel 命令废除） | 审核/编辑/删除/归档四类操作按钮各自独立授权（用户要求"这些按钮都需要权限"）；段内命名与既有 `资源:动作` 惯例一致 |
| D24 | 审核通过时间 + 查询排序 | 订单表增 `approvedAt`（审核**通过**时间戳，`audit(pass=true)` 落账；驳回/编辑重归待审核时清 `null`）——供列表展示"审核通过日期"与"最近审核通过"查询；`query.list` 增**服务端排序**：`sort: { field, order }`，field 白名单 `createdAt` / `approvedAt`（防任意字段排序），order ∈ `asc/desc`，非法参数判 1005 VALIDATION；**必须服务端排序**——客户端排序在分页场景下页内有序但跨页乱序 | "查看最近几单审核通过的订单"需要审核通过时间维度；服务端排序保证分页正确性；白名单防任意字段排序的注入面 |
| D25 | 查询过滤软删除 | `query.list` 对含 `deleted` 字段的资源恒过滤 `deleted !== true`——接口层不返回已删除数据（先于 dataScope 与排序执行）；真正的物理删除仅 D18 容量压缩执行 | 用户裁决：删除=标记防"旧数据想查查不到"；物理删除保留给存储兜底 |
| D26 | 取消工单的产出/报废/材料结清 | **`wo.cancel` 增强为结清命令**（对齐 SAP TECO 技术性完成，2026-12-02 用户裁决）：`cancel(id, qualified?, defective?)`——`created`/`picked`（未开工，D29）申报恒 0 纯取消（picked 全额退料）；仅 `in_progress` 弹窗申报，守卫 `qualified + defective ≤ qty`（D28 修订，原为 `< qty`）；副作用 = 合格品入库(`wo_finished_in`) + 报废落账不入库 + MO 累计（【自动】转移天然覆盖）+ **未开始部分用料退库**（D28 修订口径）+ 释放设备；产出落 `completedQty/scrappedQty` 既有字段（零新列）；材料使用/未使用记录以流水为准（`wo_picking/wo_return/wo_finished_in` 按 refId 留痕，I2 可对账），工单详情按 refId 聚合展示台账，不设冗余字段；权限复用 `wo:cancel`，转移表行数不变；错误码新增 5009/5010 | 调研依据：SAP TECO 结清范式 + SAP 262 移动类型（订单退料回库存带原因）+ Oracle/Epicor 报废申报 + 中文 MES 实践"取消时准备/发放/消耗/退回/损耗全部对平、挂原单留审计痕迹"。备选"新增独立 wo.settle"与 cancel 语义重叠（0/0 申报即纯取消），否决；备选"仅补展示不改命令"保留了产出/报废无处落账的缺口，否决 |
| D27 | 设备维护提单审核——列规划中 | **维持现状 + 领域文档 §8 规划角标**：`eq.maintain/resume` 保持一步到位，不引入维护请求审批（2026-12-02 用户裁决）。依据 CMMS 分级审批最佳实践——维护无成本、无安全影响、无备件计划属低影响操作，免审批档正当；审批闸口叙事已由订单域 D19~D23 完整演示。"维护请求审批（按成本/安全阈值分级）"列 §8 规划中展示项（页面角标） | 调研依据：SAP PM 维护请求（Notification）→ 审批（maker-checker）→ 维护工单 → 放行的完整链路属高成本/安全关键作业标配；CMMS 业界（FTMaintenance/MPulse/UpKeep）明确支持常规/低影响请求自动通过、预防性维护免审。备选"轻量两步审批（待审批态 +2 权限点 +3 命令）"体量可控但与订单域审批流叙事重复，列规划中；备选"完整 MaintenanceOrder 实体"demo 不值，否决 |
| D28 | 取消结清的守卫与退料口径（v2.0 用户指正修订） | ①守卫放宽为 `qualified + defective ≤ qty`——"刚好做完但未走报工即中断"的**满额补报**合法（= qty 时零退库）；超过批量仍非法，5010 改名 `WO_CANCEL_REPORT_OVERFLOW`（"申报产出超过工单批量"）②退料口径修正：**未开始部分用料**退库（`单件用料 × (qty − 申报和)`），而非全额退回已领料——已完成/报废部分的用料视为已消耗 | 用户指正（2026-12-02）：原实现"全额退料"在部分产出场景多退了已完成部分的用料，材料账凭空多料；物料守恒要求 **领料总量 = 已消耗（申报和 × 单件用料）+ 退回（未开始 × 单件用料）**。纯取消（申报 0/0）退回全额，与 D3 原语义一致——D3"未消耗物料归还"的语义一直正确，错在旧实现把"未消耗"当成了"未退回的全部" |
| D29 | 取消结清后的配额口径与未开工不申报（v2.1 用户指正修订） | ①**配额口径推广**（D2/I4）：额度消耗 = `Σ有效工单.qty + Σ取消工单.申报和`——取消工单的申报产出是实际消耗的产能，必须计入额度（防"取消补报后再超产"：目标 15，取消补报 10+1 后剩余配额 = 15 + 1 − 11 = 5，而非 16；否则可再开 16 件致 MO 产量 26 超目标）②**未开工不申报**：`created`/`picked` 取消均为**确认式纯取消**（picked 全额退料，D3 原语义），服务端守卫两态带申报 → 5009；仅 `in_progress`（开工后可能有产出）弹窗申报 | 用户指正（2026-12-02）：①目标 15 的 MO、15 件工单领料开工后取消申报 10+1，新建工单页显示剩余配额 16（= 15+1−0，取消工单未计入消耗）——若真开 16 件并 report，MO.completedQty = 26 超目标 11 件，配额守卫形同虚设 ②未开工（含已领料未开工）不可能有产出，申报入口徒增困惑；未开工 = 全部未开始 = 全部返还 |
| D30 | ECO 冲突自动失效（v2.3，用户裁决 2026-12-03） | **同基线在途排他**：`eco.approve` / `eco.release` 事务内扫描同产品、同非空 `baseBomId` 的**其他**在途单（draft/submitted/approved）→ 自动置新终态 `obsolete`（已失效）；新不变式 I15。同时修复 release 的 I6 违例——原实现替代 `baseBomId`（基线漂移时留下两个 active，`activeBomOf` 取数组首个致新版本"发布成功却不生效"），改为定位并替代**当前 active 版本** + 漂移防御守卫（6004 复用，D30 生效后结构性不可达仅兜底）。状态值用 `obsolete` 与 BomStatus 的 `superseded`（已替代）区分，标签"已失效" | 用户实测否决原"先后 release 均合法、后发者胜"语义（v1.1-r2 口径）：同基线两张单（2 份料改 1 份 / 改 3 份）双双批准后先后发布，第二张发布"成功"却因双 active 取首生效旧版——竞争变更应在审批时排他（对齐 Windchill/Teamcenter 发布流内建 Impact Assessment 的 ECO 维度），而非发布时静默顶替；不同基线的先后演进不受波及；在制工单按 D1 快照继续旧版（SAP 订单 BOM 固化 / run out 惯例），不作废 |
| D31 | ECO 创建时拦截无实质变更（v2.3，用户裁决 2026-12-03） | `eco.create` 即校验 `newLines` 与该产品当前 active 版本明细完全相同 → 6003 `ECO_NO_CHANGE`（不允许创建，错误码语义复用非异义复用）；`eco.submit` 的同名守卫保留，降级为基线漂移后巧合相同的兜底；客户端 ValidateForm 同步预检（d6-plm-pages.md 决议③推翻原"不做 client 预检"决议） | 用户实测：与现 BOM 相同的草稿能创建成功、提交时才被 6003 拦——"白建一张注定交不了的单"徒增困惑；创建即拦反馈最短。原 v1.1-r2 只在 submit 拦的设计未覆盖 create 入口 |
| D32 | 角色层级与管理范围（v2.4，用户裁决 2026-12-10） | 角色加 `level`（正整数，越大越高；1 = 非管理层，≥ 2 = 管理层，内置超管 9），账户层级取所挂角色的最高值。**全覆盖规则**：可管理的角色 = 层级严格低于操作者且全部权限被操作者拥有，可管理的账户 = 所挂角色全部可管理；**授权上限**：角色权限全集不能超出操作者自己拥有的；**克隆规则**：不能创建或改成与自己权限完全相同的角色；**超管专属**：通配 `*` 与目录标为超管专属的权限点（`menu:hrm-permission`、`sys:reset`）不可授予；**授予守卫**：管理类权限点只能授予层级 ≥ 2 的角色——"权限点 + 授予守卫"：访问仍由权限点控制，层级与权限覆盖只决定能对谁做 | 用户原设想"权限字符串表加一列关联下级权限"：权限点是功能点、彼此没有高低，该列也回答不了"哪些账户在我以下"，角色层级仍不可少，且每新增权限点都要人工维护上下级。角色树（`parentId` + 权限继承）表达力更强，但要处理成环、重挂、继承重算与树形界面，本期需求用不上，列规划项。层级模型是 RBAC 管理模型（ARBAC97）"按角色层级约束可管理范围"的最简形式。管理范围曾取"层级低于自己"加"新增权限不超自己"，用户否决：系统管理员仍可给其它系统的角色改名、删角色、去掉权限——"不要越权管理"。改取全集覆盖后系统隔离自动成立（ERP 管理员不拥有 PLM 权限，就管不了 PLM 的角色、授不出 PLM 的权限），不需要引入部门实体，也不依赖权限树；范围还能细到业务域（只有采购权限的管理者只能管采购员这类角色）。克隆规则是用户追加：否则同权限角色可以量产，层级失去意义 |
| D33 | 账户与角色管理命令（v2.4） | 新增 7 个命令：`user.create / update / resetPassword / delete`、`role.create / update / delete`；权限点 `user:list/create/edit/delete`、`role:list/create/edit/delete`（重置密码复用 `user:edit`）；账户、角色均**软删除**（口径同 D25），被未删除账户引用的角色不可删除；账户不带 `createdBy`，可见范围由管理范围决定；原占位的 `hrm:list`、`menu:hrm-staff` 废除 | 与单据的软删除口径一致（删除 = 标记，数据保留）；引用拒删防悬挂 `roleIds`；主数据无状态机，命令不占转移表 |
| D34 | 权限目录与权限树（v2.4） | `PERMISSIONS` 由扁平字符串数组升级为权限目录 `PERMISSION_CATALOG`：仍是**扁平数组**，每项含编码、名称、`parent`（上级编码，系统菜单点没有上级）、类别（接口操作点/页面访问点/菜单结构点）、是否管理类、是否超管专属、依赖权限 `dependsOn`；每个权限点有且只有一个上级，不交叉，数组顺序即树的先序；超管专属由这一列数据标出，守卫不写死清单；`Permission` 类型与码表由目录派生，清单 56 → 66 项。**权限树**只是目录按 `parent` 组装出的格式化结构（系统 → 业务域 → 权限点三级），供界面展示与勾选。**依赖权限**是目录的另一列：表示要有 X 就必须同时有 Y 的功能依赖，可以跨树枝；初始数据为每个菜单组依赖它要显示的页面与接口——如 `menu:hrm-role` 依赖 `role:list`、`permission:list`；新增只读的"权限字符串查询"页（`permission:list`；页面挂在超管专属的菜单组下，所以只有超管看得见） | 用户要求权限只能从权限字符串里选取并做成树状：数据仍是一行一行的数组，加一列 `parent` 表达父子即可，不改数据形态；目录是单一事实源，不另维护第二份清单。不越权管理由 D32 的全覆盖规则保证，不靠树。依赖列源于用户发现有些页面权限强关联功能或接口权限（角色管理离开权限目录查询就显示不了权限名称）；`permission:list` 因此不能收归超管，超管专属改由它所在的菜单组承担，并且由数据标出而不写死在代码里 |
| D35 | 查询资源收紧（v2.4） | `query.list` 新增三个资源：`accounts`（账户管理列表，需 `user:list`，返回操作者可管理的未删除账户，不含 `passwordHash`（v2.5 起也不含 `passwordCipher`，D39），带派生的账户层级）、`roles`（需 `role:list`，返回操作者可管理的未删除角色）、`permissions`（权限目录扁平数组，需 `permission:list`，供权限查询页与角色域共用）；`users` 收紧为**名字字典**（仅 `id`、`displayName`），并作为 D25 的成文例外**包含已删除账户** | 原 `users` 返回除散列外的全部字段（含手机号），多账户后任何登录账户都能拉到全员手机号——按最小投影收紧；名字字典保留已删除账户，历史单据的创建人、审核人仍能显示姓名。`permission:list` 是权限目录查询接口的权限：角色的权限显示与选择都要用它，所以管理层角色都需要；权限查询页只对超管可见，靠的是页面所在的菜单组超管专属，不是这个接口权限。权限目录是服务端数据，客户端不得内置（`ERROR_MESSAGES` 模拟的是前后端共有的对照文件，性质不同） |
| D36 | 密码重置 + 会话吊销（v2.4，用户裁决） | 密码策略：6~32 位、不含空白字符。①**上级重置**：`user.resetPassword` 生成随机 6 位数字密码，明文随响应返回一次（v2.5 起另存密码密文供超管再查看，D39），吊销该账户会话；重置后不强制本人修改（首次登录强制修改列规划项）②**会话吊销**：账户或角色的权限发生变更时吊销受影响账户的 token。用户自助修改密码的页面列下期（§8） | 系统没有身份核验能力，忘记密码无法自助找回，只能由上级重置后转告。会话快照登录时固化，服务端每次请求按当前角色重建校验，吊销 token 用于消除客户端的过期快照 |
| D37 | 演示角色矩阵与账户（v2.4，用户裁决） | 内置 9 个角色、9 个账户：超级管理员（层级 9）、业务经理（3）、三系统管理员（2，各一个账户）、非管理角色四个（1：车间主管、ERP 专员、MES 操作员、PLM 工程师），见下方两张表；新账户初始密码 `123456`，手机号自 `18500000001` 起递增；不设专职 HRM 角色 | 让"全覆盖管理范围"开箱可演示：业务经理管理三系统管理员及其下属，系统管理员只管理本系统的非管理层角色与账户、进不了别的系统，非管理层账户进不了账户与角色管理；同时形成"专员建单、管理员审核"的职责分离。不设 HRM 角色（用户裁决）：管理员都要创建部下，所以都得进 HRM；按全覆盖规则，专职 HRM 管理员要管得了别的系统的部下就得拥有全部权限，等于仅次于超管的管理员。"业务助理"改名车间主管：角色名要落到具体业务上 |
| D38 | 存储版本 v2（v2.4） | `DB_VERSION` 1 → 2：`Role.level`、`User.deleted` 等新字段进入持久化形状；启动时版本不等于当前版本 → 告警后重建种子（沿用自愈语义，不写迁移） | `version` 字段本就为形状演进预留；旧数据只存在于开发机浏览器，迁移工具列架构文档"明确不做" |
| D39 | 密码可查看（v2.5，用户裁决 2026-12-12，仅演示环境） | ①**密码密文**：账户在 `passwordHash` 之外另存 `passwordCipher`——密码经可逆加密（AES-256-GCM）后的密文；密钥是服务端常量，与传输加密的会话密钥分钥（架构文档 C13 修订）。**凡改写 `passwordHash` 的入口必须同步改写 `passwordCipher`**（不变式 I19）：种子、`user.create`、`user.resetPassword`，以及将来的自助修改密码。登录仍只比对 `passwordHash`，密文不参与鉴权 ②**查看密码**：新增命令 `user.revealPassword(id)`，权限点 `user:reveal`（接口操作点，挂在账户管理菜单组下，超管专属——由目录数据标出）；管理范围同其它账户命令（目标须为操作者可管理的账户，8009）。命令总线完成权限与管理范围校验并取回密文，认证控制器解密后返回 `{ id, password }`；密文无法解读 → 8023。不改任何状态、不吊销会话 ③**查询资源**：`accounts` 仍不返回 `passwordHash` 与 `passwordCipher`，密码明文只能经 `user.revealPassword` 单条取回 ④**存储版本** `DB_VERSION` 2 → 3（`User.passwordCipher` 进入持久化形状，沿用版本不等即重建种子）；权限目录 66 → 67 项，超管专属 2 → 3 项 | 测试员工账号需要知道其密码：种子账户密码已知（`123456`），但页面新建的账户与被重置后的随机密码无法回看，没法登录测试。密码是不可逆散列，库里没有可显示的密码——要能查看只能另存一份可还原的副本，这是对 D15"只落摘要、从不还原"的**显式演示例外**：真实系统的密码不可逆，任何角色（含超管）都查看不了。用户裁决三点：存可逆加密的密文而不是明文（展示时解密）；本人创建、重置、修改的密码都要存；仅超管可用。密钥只能写在代码里——种子是同步纯函数，密文须预计算成常量；模拟服务端运行在浏览器，密钥对客户端本就不可保密，这是模拟架构的固有局限而非设计疏漏（同传输加密"真实强度不构成安全边界"的口径）。备选"不存副本、改为一键设为测试密码"不破坏不可逆原则，但性质是改密码而不是看密码，且每次都会踢掉该账户的登录，用户未选。去掉该例外时只需删除 `passwordCipher` 字段、`user.revealPassword` 命令、`user:reveal` 权限点与密码保险库 |
| D41 | 自助修改密码（v2.7，用户裁决 2026-12-12，启动原下期规划项） | 登录用户可修改**本人**密码：命令 `auth.changePassword(oldPassword, newPassword)`——免权限点但需登录态（分级②，同 `auth.currentUser`；不进 COMMAND_PERMISSION——改自己的密码无需任何权限点）；旧密码验证失败 → 新码 **8024** PASSWORD_WRONG（只作用于本人、无枚举面，文案明确）；新密码策略同 D36 → 8011；散列与密码密文**成对落库**（I19——改写散列的入口同步改写密文，自助改密成为第四个写入点：种子 / user.create / user.resetPassword / auth.changePassword）；**成功即吊销该账户全部会话，本人需重新登录**（D36 口径）；无管理范围概念（只能改自己）；客户端：导航栏登出按钮改为用户昵称下拉（修改密码 / 登出），修改密码页独立模块、居中卡片风格同登录页 | 测试员工账号此前只能靠上级重置才能换密码；用户裁决启动规划项。免权限点的依据：改密者与目标恒为同一人（会话即身份），不存在越权面——若映射权限点反而把无权限点的员工挡在门外。旧密码验证不复用 8001：登录的 8001 文案是防枚举的模糊话术，改密场景操作者就是本人，明确文案体验更好且无泄露风险（"不同验证逻辑必不同码"）。落库在认证控制器内完成（免权限命令不经 dispatch，同分级②的查询服务直读 db 模式；散列/加密前置与既有命令同文件同顺序，注入 now 落 updatedAt） |
| D42 | 冷却剩余秒数回传（v2.8，用户裁决 2026-12-12） | `sms.send` 冷却期内重发被拒（9001 SMS_COOLDOWN）时，**响应 data 携带剩余冷却秒数** `{ cooldownSeconds: number }`（向上取整）——冷却标记由布尔改为存到期时间戳，剩余秒 = 到期时间戳 − 当前时间；客户端收到 9001 且**本地无倒计时**时以返回的剩余秒恢复倒计时（本地倒计时进行中则以本地为准，两源同源不冲突）；登出后再发验证码不再"只提示太频繁、不知道何时能重发" | 用户实测：账号登出后（客户端倒计时随组件销毁丢失）再发验证码只看到"发送过于频繁"，无法判断还需等待多久。业务失败响应此前 `data` 恒为 undefined——9001 的补充信息（剩余秒）是首个业务失败携带 data 的场景，契约放宽为"业务失败可选携带补充数据"（架构 r27：`BusinessErr.data?: unknown`、`fail`/`DomainError` 增可选 data 参数，transport catch 透传）；客户端只在本地无倒计时时采用服务端剩余秒，避免两源跳动 |
| D40 | HRM 菜单点归管理类（v2.6，用户裁决 2026-12-12） | `menu:hrm` 标 management（管理类 10 → 11 项，授予守卫"管理类权限点只能授予层级 ≥ 2"自动覆盖它）——层级 1 的员工角色不可被授予 HRM 系统菜单点；种子矩阵已满足（四个层级 1 角色均不持有 `menu:hrm`，I17 自动把守），种子权限零改动；`subtreeOf`/依赖关系不变。壳页子系统入口按会话权限显隐（`menu:<sys>` 持有才显示对应入口）为 UI 层配套（架构 r25 / d7 决议 18） | 用户实测：ERP 管理员新建层级 1 员工角色时可勾 `menu:hrm`（原非管理类），员工壳页出现 HRM 入口（点开 404）——体验问题暴露规则缺口。备选"壳页过滤就够了"不拦根：权限集合里残留无意义菜单点，且 filterMenus 语义被稀释；把 `menu:hrm` 归入管理类即结构性成立（员工勾不到、授不到），种子零改动。种子里的跨系统角色（车间主管持 `menu:erp`/`menu:plm`）是 D37 的有意设计（"跨系统角色只有同时拥有这些权限的角色能管"），不属此列 |
| D43 | 账号工号与工作状态（v2.9，用户裁决 2026-12-20） | ①**工号**：User 增 `employeeNo`——创建时生成、创建后不可修改，格式 `EMP{yyyymmdd}{4 位序号}`：日期取 `createdAt`，序号取 `id` 数字部分补零（随 id 唯一、不按日重计）；不参与登录，仅供展示（账号管理列表 / 数字孪生雇员详情）②**工作状态**：User 增 `workStatus`（`on_duty` 在岗 / `rest` 休息），创建默认 `on_duty`；本期无修改命令入口，仅查询展示，修改入口随领域演进另立裁决 ③**查询资源**：`employees`（数字孪生宿舍数据接口，r30）投影由 `{id, displayName}` 扩为 `{id, displayName, employeeNo, workStatus}`——宿舍情况窗口显示姓名+工作状态、雇员详情卡显示姓名+工号；`accounts` 投影自然携带新字段（剔除清单不含它们），账号管理列表加工号与工作状态列 ④**存储版本** `DB_VERSION` 3 → 4（新字段进入持久化形状，沿用版本不等即重建种子） | 宿舍（数字孪生）此前把每个雇员显示成"姓名 1"（数量恒 1，人不可能有多个，观感怪）；雇员需要更真实的身份标识：工号含创建日期便于按批识别入职时间（用户指定格式：带 EMP 前缀、不带横杠、序号 4 位预留），工作状态为将来的"在岗/休息"状态演示预留数据面。种子账户 `createdAt = 0`（D9），工号按规则生成为 `EMP197001010001` 起——规则一致性优先，演示观感与 1970 创建时间列同批处理（用户裁决"等系统验收好再考虑将假数据做更真实点"） |

D37 的演示角色矩阵（"全部"指该系统在权限树上的整个子树；"账户与角色管理"指 10 个管理类权限点、`menu:hrm`，以及角色管理菜单所依赖的 `permission:list`）：

| 角色 | id | 层级 | 数据范围 | 权限要点 |
|---|---|---|---|---|
| 超级管理员 | `role-superadmin` | 9 | all | `["*"]` |
| 业务经理 | `role-ops-manager` | 3 | all | 四系统全部 + 账户与角色管理 |
| ERP 管理员 | `role-erp-admin` | 2 | all | ERP 全部 + 账户与角色管理 |
| MES 管理员 | `role-mes-admin` | 2 | all | MES 全部 + 账户与角色管理 |
| PLM 管理员 | `role-plm-admin` | 2 | all | PLM 全部 + 账户与角色管理 |
| 车间主管 | `role-workshop-supervisor` | 1 | all | MES 全部；生产订单列表、库存列表、BOM 列表只读 |
| ERP 专员 | `role-erp-clerk` | 1 | own | ERP 四域菜单与列表页；采购/销售/生产的创建、编辑、收发货、下达、取消（不含审核、删除、归档） |
| MES 操作员 | `role-mes-operator` | 1 | own | MES 菜单与页面；工单创建、领料、开工、报工、取消；设备查看 |
| PLM 工程师 | `role-plm-engineer` | 1 | own | PLM 菜单与页面；BOM 查看；变更单创建、提交（不含批准、驳回、发布、取消） |

| 账户 | 姓名 | 手机号 | 角色 | 初始密码 |
|---|---|---|---|---|
| `admin` | 超级管理员 | `18500000000` | 超级管理员 | `88888888`（内置，不变） |
| `zhaoliu` | 赵六 | `18500000001` | 业务经理 | `123456` |
| `sunqi` | 孙七 | `18500000002` | ERP 管理员 | `123456` |
| `zhouba` | 周八 | `18500000003` | MES 管理员 | `123456` |
| `wujiu` | 吴九 | `18500000004` | PLM 管理员 | `123456` |
| `liuyang` | 刘洋 | `18500000005` | 车间主管 | `123456` |
| `zhangsan` | 张三 | `18500000006` | ERP 专员 | `123456` |
| `lisi` | 李四 | `18500000007` | MES 操作员 | `123456` |
| `wangwu` | 王五 | `18500000008` | PLM 工程师 | `123456` |

单据编号格式统一为 `前缀-0001` 递增短号（PO/SO/MO/WO/ECO/MV 各自独立序列）：演示可读优先，日期序列（`PO-20261125-001`）留作润色项。

## 8. 明确不做（Scope 裁剪）

**本周不做**（继承计划文档 + 新增裁决）：财务模块与成本核算（物料价格仅落单据行，D16）、多级审批流、随机设备故障、实时时钟、SQLite WASM（第二周）、库存预留（D4）、分次报工（一次报完工）、工艺路线与设备路由（D8）、单位换算、采购/销售退货、批次与序列号追溯、独立质检岗位、多行生产订单（D6）、级联取消（MO 取消需先手工清空工单）、组织部门实体（`department` 数据权限无落点，D14；账户与角色管理已落地，D32~D37）。

**明确列为"规划中"展示项**（页面角落以角标呈现，体现产品思维但不实现）：组织部门与 `department` 数据权限（含部门维度的管理范围）、库存预留、SQLite WASM 持久化、设备工艺路线、消息通知中心、设备维护请求审批（按成本/安全阈值分级，D27）、角色树（上级继承下级权限，D32）、账户编辑时由管理员直接指定新密码、重置或初始密码的首次登录强制修改、个人资料自助维护。~~用户自助修改密码~~已落地（D41，v2.7）。

## 9. 文档与代码映射

| 本文档章节 | 落点 |
|---|---|
| §2 实体字段 | `Server/core` 下领域类型定义（含 readonly 与枚举），供 dtos 层引用 |
| §3 转移表 | 引擎命令处理器的守卫与副作用实现；命令面 = 全部用户事件 + 引擎事件（occupy/release/supersede/自动转移）；命令签名统一携带 `ctx.user` 操作者上下文 |
| §3.8 权限校验 | core 命令入口统一拦截器（功能权限 + 数据权限）；登录页与路由守卫属 UI 层，随本轮登录实施（架构文档 Phase B） |
| §4 联动 | 引擎事务内副作用，UI 零联动代码（views 只读数据） |
| §5 不变式 | 领域单测（开发节奏第 2 天交付物）；**单测目录镜像 `src/` 目录结构**（如 `tests/unit/modules/Admin/...`、`tests/unit/components/Loading.spec.ts`），按类型平铺堆放一律不允许，现有 5 个扁平 spec 随首批领域测试一并迁移；越权用例以构造用户上下文驱动，不依赖多账户种子数据 |
| §6 种子数据 | core 初始化模块（含 admin 凭据与 superadmin 角色） |
| 层次约定 | `views →（仅经）controller → Server/core → localStorage`；views 禁止直触 core 与 localStorage |

---

## 变更记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-20 | v2.9（冻结） | **账号工号与工作状态**（D43，用户裁决）：User 增 `employeeNo`（工号，创建时生成、格式 `EMP{yyyymmdd}{4 位序号}`，日期取 createdAt、序号取 id 数字部分补零、随 id 唯一、创建后不可修改）与 `workStatus`（`on_duty` 在岗 / `rest` 休息，默认 `on_duty`，本期无修改入口仅展示）；`employees` 投影扩为 `{id, displayName, employeeNo, workStatus}`——数字孪生宿舍情况窗口显示姓名+工作状态（不再显示恒 1 的数量）、雇员详情卡显示姓名+工号；`accounts` 投影自然携带新字段，账号管理列表加工号与工作状态列；存储版本 `DB_VERSION` 3 → 4（版本不等即重建种子）。§2.10 字段表、§6 种子行同步。标题版本号同步为 v2.9 |
| 2026-12-12 | v2.8（冻结） | **冷却剩余秒数回传**（D42，用户裁决）：`sms.send` 冷却期内重发被拒（9001）时响应 data 携带 `{ cooldownSeconds: 剩余秒 }`（向上取整；冷却标记改存到期时间戳）；客户端收到 9001 且本地无倒计时时以剩余秒恢复倒计时——登出后再发验证码不再"只提示太频繁"。§2.12 同步；业务失败响应的 data 契约放宽为可选携带补充数据（架构 r27）。标题版本号同步为 v2.8 |
| 2026-12-12 | v2.7（冻结） | **自助修改密码**（D41，用户裁决启动原下期规划项）：登录用户经导航栏用户菜单修改本人密码——命令 `auth.changePassword(oldPassword, newPassword)`（免权限点、需登录态，分级②）；旧密码验证失败 → 新码 **8024** PASSWORD_WRONG；新密码策略 → 8011；散列与密码密文成对落库（I19 第四个写入点）；成功即吊销该账户全部会话（本人重新登录）。§3.9 补充约定、§3.8 码表、§8 规划项移出同步；客户端：NavBar 登出按钮改用户昵称下拉（修改密码/登出）+ 修改密码页独立模块（居中卡片风格同登录页）；同批落地**会话清理链**（纯客户端架构层，见架构 r26：登出/会话失效/登录成功时逐级 Reset 各业务域 controller，防切换账号残留上户数据）。标题版本号同步为 v2.7 |
| 2026-12-12 | v2.6（冻结） | **HRM 菜单点归管理类**（D40，用户裁决）：`menu:hrm` 标 management——管理类权限点 10 → 11 项，授予守卫自动覆盖"非 HRM 系统且非管理员角色不应拥有 HRM 系统的菜单权限"（层级 1 员工角色勾不到、授不到 HRM 菜单点）；种子矩阵已满足（I17 把守），种子权限零改动；壳页子系统入口按会话权限显隐为 UI 层配套（架构 r25 / d7 决议 17~20）。§2.11 管理类清单同步；标题版本号同步为 v2.6 |
| 2026-12-12 | v2.5（冻结） | **密码可查看**（D39，用户裁决，仅演示环境）：测试员工账号需要知道密码，而密码是不可逆散列、库里没有可显示的密码——账户另存可逆加密的**密码密文** `User.passwordCipher`（密钥为服务端常量，与传输加密分钥；凡改写散列的入口同步改写密文，新不变式 **I19**），登录仍只比对散列；新增超管专属命令 `user.revealPassword`（权限点 `user:reveal`，目录 66 → 67、超管专属 2 → 3；管理范围同其它账户命令，密文无法解读 → 新码 8023），经命令总线校验后由认证控制器解密返回；`accounts` 资源仍不含散列与密文。这是对 D15"只落摘要、从不还原"的显式演示例外，真实系统无此能力。§2.10、§2.11、§3.8、§3.9、§5、§6、D35、D36 同步；存储版本 2 → 3；标题版本号同步为 v2.5 |
| 2026-12-10 | v2.4（冻结） | **账户与角色管理 + 角色层级 + 权限目录**（D32~D38，用户裁决）：①**角色层级与管理范围**——`Role.level`（1 非管理层 / ≥ 2 管理层 / 超管 9），账户层级取所挂角色最高值；管理类权限点（`user:*`、`role:*` 及其菜单点）只能授予管理层角色；**全覆盖规则**——可管理的角色 = 层级严格低于操作者且全部权限被操作者拥有，可管理的账户 = 所挂角色全部可管理（系统隔离由此成立，不越权管理）；**克隆规则**——不能创建或改成与自己权限完全相同的角色；通配与目录标为超管专属的权限点不可授予 ②**命令面**——新增 `user.create/update/resetPassword/delete`、`role.create/update/delete`，账户与角色软删除、角色被引用时拒删，新设 §3.9 ③**权限目录**——`PERMISSIONS` 升级为权限目录 `PERMISSION_CATALOG`（仍是扁平数组，带 `parent` 与依赖权限 `dependsOn` 两列，超管专属由数据标出；权限树是按 `parent` 组装的展示结构），清单 56 → 66（废 `hrm:list`、`menu:hrm-staff`，增 `user:*`、`role:*`、`permission:list` 及 3 个菜单点）④**查询资源**——新增 `accounts`/`roles`（只返回可管理对象）与 `permissions`（权限目录，经接口返回，权限查询页与角色域共用），`users` 收紧为名字字典并包含已删除账户（D25 成文例外）⑤**密码**——上级重置为随机 6 位（不强制修改）、权限变更吊销受影响会话；用户自助修改密码页（独立模块，入口在登出旁）列下期 ⑥**种子**——9 角色 / 9 账户，不设专职 HRM 角色 ⑦**存储版本** 1 → 2；不变式增 I16~I18；错误码 8xxx 段名改为"认证与权限"并增 8006~8022。**顺带清理 v1.8 以前的旧口径**：§0 演示链路两处"确认"、§2.1/§2.5 价格落账时机、§3 设计原则的 `confirmed` 与 create 约定的 `confirm`，统一为审核通过（`audit`）；标题版本号同步为 v2.4 |
| 2026-12-03 | v2.3（冻结） | **ECO 冲突自动失效 + 发布 I6 修复 + 创建拦截**（D30~D31，用户实测指正）：①`eco.approve`/`eco.release` 事务内**自动失效扫描**——同产品同非空 `baseBomId` 的其他在途单（draft/submitted/approved）→ 新终态 `obsolete`（已失效），批准即排他（原"先后 release 均合法、后发者胜"语义经实测否决废止），新不变式 I15 ②**release 改为替代当前 active 版本**（原实现替代 `baseBomId`，基线漂移时双 active 违反 I6，`activeBomOf` 取首致新版本"发布成功却不生效"）+ 漂移防御守卫 6004 ③`eco.create` 即校验与 active BOM 相同 → 6003（原仅 submit 拦）；§2.9 枚举、§3.6 状态图/表/并发语义段、§5 I15、D30/D31 裁决行同步；转移表行数与权限点零变化（自动失效是 handler 副作用，不进 TRANSITIONS） |
| 2026-12-02 | v2.2（冻结） | **配额口径推广 + 未开工不申报**（D29，用户指正）：①补产配额（D2/I4）额度消耗推广为 `Σ有效工单.qty + Σ取消工单.申报和`——取消工单的申报产出计入产能消耗（否则取消补报后可再开超出目标 + 报废的总量，致 MO 超产）；§2.6 口径定义、§3.4 create 守卫行、I4 同步 ②`created`/`picked`（未开工）取消改**确认式纯取消**（picked 全额退料恢复 D3 原语义），仅 `in_progress` 申报；服务端守卫未开工态带申报 → 5009；§3.4 cancel 行与 mermaid 同步 |
| 2026-12-02 | v2.1（冻结） | **取消结清守卫与退料口径修订**（D28，用户指正）：①守卫 `qualified + defective < qty` 放宽为 **`≤ qty`**——"刚好做完但未走报工即中断"的满额补报合法（= qty 零退库）；超过批量判 5010，码名 `WO_CANCEL_SHOULD_REPORT` 改 `WO_CANCEL_REPORT_OVERFLOW` ②退料口径修正——**未开始部分用料**退库（`单件用料 × (qty − 申报和)`），不再全额退回已领料：已完成/报废部分用料视为已消耗，物料守恒 = 领料总量 = 已消耗 + 退回（纯取消 0/0 仍全额退回，与 D3 一致）；§3.4 cancel 行、D26 裁决行同步 |
| 2026-12-02 | v2.0（冻结） | **取消结清 + 维护审批规划**（D26~D27，用户裁决）：①`wo.cancel` 增强为**结清命令**（对齐 SAP TECO）——`cancel(id, qualified?, defective?)`：created 申报恒 0；picked/in_progress 弹窗申报，守卫非负整数且 `qualified + defective < qty`（= qty 判 5010 应走 report）；副作用 = 合格品入库(`wo_finished_in`) + 报废落账不入库 + MO 累计（自动转移天然覆盖）+ 剩余已领料全额退库（D3 保留）+ 释放设备；产出落 `completedQty/scrappedQty` 既有字段（零新列）；材料使用/未使用以流水为准按 refId 留痕、工单详情聚合展示台账；权限复用 `wo:cancel`、转移表行数不变；错误码新增 5009 WO_CANCEL_REPORT_INVALID / 5010 WO_CANCEL_SHOULD_REPORT；§2.7 字段注释、§3.4 状态机/转移表同步 ②设备维护提单审核**列规划中**（D27）：eq.maintain/resume 维持现状，§8 规划角标补"维护请求审批（按成本/安全阈值分级）"；设备页角落加角标 |
| 2026-12-01 | v1.9（冻结） | **软删除 + 审核时间 + 查询排序**（D22 删除语义修订 + D24~D25，用户裁决）：①删除改**软标记**——订单表增 `deleted`（create 恒 false，delete 命令置 true 不再物理移除；pending/rejected 可删守卫不变），`query.list` 恒过滤已删除数据（先于 dataScope 与排序），物理删除仅 D18 容量压缩；软删除数据对所有命令不可达（目标定位时判 NOT_FOUND——防已删除单据被 audit/receive 等命令"复活"）②订单表增 `approvedAt`（审核**通过**时间，pass 落账；驳回/重归待审核清 null）供列表展示"审核通过日期"与最近审核通过查询 ③`query.list` 增**服务端排序** `sort: { field: "createdAt"\|"approvedAt", order: "asc"\|"desc" }`（field 白名单，非法判 1005）——服务端排序保证分页跨页顺序正确；§2.4/2.5/2.6 字段表、§3.1/3.2 删除行同步 |
| 2026-12-01 | v1.8（冻结） | **订单审核流**（D19~D23，用户裁决）：PO/SO/MO 创建后为待审核（pending）；审核（audit，权限 `*:audit`）通过 → 已审核（approved，PO/SO 价格落账移至审核通过时）并记录审核人（reviewedBy，D20）；驳回 → 未通过（rejected）；pending/rejected 可编辑（update，D21）后重归待审核，approved 及之后不可修改；pending/rejected 可物理删除（D22），approved/completed 只能归档（archived）；列表默认只显示未归档可筛选；权限点 48→56（D23：删 confirm/cancel 4 项，增 edit/audit/delete/archive 12 项）；用户 displayName 进入 SessionUser 并在列表展示创建人/审核人名字；状态值废弃 draft/confirmed/cancelled（PO/SO），原 cancel 语义由 delete/archive 替代（MO cancel 保留）；§3.1/3.2/3.3 状态机与转移表全量重绘，§3 前言反转"不设 update"原则 |

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-11-25 | v1.0-draft | 初稿，待评审（评审重点：§7 D1~D12） |
| 2026-11-26 | v1.1-draft | 评审意见纳入：①权限体系纳入本期——D12 修订为登录制（内置 admin），新增 D13~D14（RBAC + 功能/数据权限 + 纵向横向越权拦截，§3.8 横切校验，§2.11 Role/Permission 模型，不变式 I13，新增 Role 实体与种子账户）②物料价格机制——D16（Material.price 基准价/售价，采购成交价随机生成可注入随机源，落 §2.1/§2.4/§2.5，不变式 I14）③凭据哈希存储——D15 |
| 2026-11-26 | v1.1-r2 | 三遍全文评审修订（21 处）：**领域逻辑**——补"有效工单"定义（配额口径防补产超量，D2 同步）、§3.2 confirm 补 price 落账、I2 重放公式消歧、清除 §3.1 误植的"成品取固定售价"且采购限原料、§2 前言 v1.0 残留"固定操作人"改登录制；**跨引用**——标题版本号补齐 v1.1、"D7/D2"与裁决编号命名空间冲突改"开发节奏第 N 天"（4 处）、演示主链路与 L3 剧本单据号冲突理顺（WO-0001 归主链路，剧本用 MO-0002/WO-0002/WO-0003 并附库存可行性）、price draft 期恒 0、init 流水保留说明；**完备性**——§3 前言补 create 与"无 update 命令"约定、引擎事件豁免权限校验、查询类命令受 dataScope 过滤、多角色 dataScope 取最宽、并发 ECO 后发者生效语义、物料种子只读、ECO submit 守卫改引"当前 active 版本"（原引用了尚未落账的 baseBomId）、守卫列落账项移副作用列、mermaid 虚线标签语法、§9 落实单测目录镜像 src 结构约定 |
| 2026-11-26 | v1.1-r3 | 最后一轮三遍复查（换视角：A 全链路推演 / B 全量引用核对 / C 可实现性对抗），微调 5 处：I13"所有命令"限定为"用户命令"以与引擎事件豁免一致；I14 区间改半开 [0.9, 1.1) 并定 2 位小数精度（与随机源 [0,1) 语义吻合、边界可断言）；§3 create 约定补物料类型匹配（create 即拦截）与三层校验事务性零副作用；§3.3 MO cancel 补"已入库合格品保留（D5）"；§2.9 baseBomId 补 draft 期空串。推演验证：主链路 18 步、报废补产防超产、取消退料、设备分配、ECO 并发后发者生效、纵向横向越权拦截全部通过；配额约束下"completedQty ≥ qty 且存在活动工单"数学上不可达，cancel 尾部自动检查为防御性冗余（无害保留）；D/I/L/§ 编号 60+ 处引用全部核对无误 |
| 2026-11-26 | v1.1（冻结） | 评审通过，正式冻结。此后的领域变更：先改本文档并登记变更记录，再改码 |
| 2026-11-26 | v1.2 | 需求增补（评审通过随架构方案 v1.1 冻结）：①用户增 `phone`（唯一，admin=18500000000），双通道登录，验证码假通道直接回显（D17，§2.10/§2.12/§6）②新增 §2.12 服务端运行时对象（验证码/传输密钥/冷却计数，内存 KV、TTL、重启失效）与免权限命令清单（§2.11/§3.8）③库存历史压缩：容量越界删最旧终态单据及强关联数据，净额折入 `openingBalance`，I2 口径同步更新（D18，§2.3/§5）。登录页从"随 ERP 阶段"提前为本轮实施 |
| 2026-11-26 | v1.3 | 需求增补：①算法二分类——凭据散列为**不可逆** `HashAlgorithm`（默认 SHA-256，只比对不还原），与可逆传输加密分属两类接口两份文件，D15 修订 ②错误码体系——业务码 `0 = 成功`、错误自 1001 起算，错误码与提示词单文件（`error-codes.ts`）前后端共用，服务端只回码，业务码与网络状态码分层（§3.8 注记，全表见架构文档 §4.7）。随架构方案 v1.2 评审冻结；同轮两文档三遍联审微调：§2.12 传输密钥裁决号笔误（D18→C9）、§2.11 补会话工具方法分级注记 |
| 2026-11-26 | v1.4 | 登录交互修订（用户需求）：登录由"账密/短信双通道"改为**四要素合一**——账号+密码+手机号+验证码同时验证（D17 修订）；验证码校验顺序先于账密（先验后消费防爆破复用）；发送验证码前置手机号格式校验；免权限清单去掉 auth.loginBySms（§2.11）。UI 约定：测试账号以"使用测试账号"按钮一键预填；验证码提示显示在验证码输入框上方；登录失败清空该提示（详见架构文档 §6） |
| 2026-11-26 | v1.5 | 安全修订（用户需求）：①验证码**绑定发送会话 uuid**——生成码时一并生成随机 uuid 回显，登录须回传匹配，无/不匹配判验证码错误，防截获验证码后在他人页面登录（§2.12/D17）②**错误分离**：登录信息（账号/密码/手机号）与验证码分开提示——登录信息错 8001（不消费验证码不计尝试），验证码错 9002（计数）；两者皆错优先提示验证码错误（9002）；登录校验顺序改为先登录信息后验证码（D17 修订） |
| 2026-11-29 | v1.7 | 权限点扩充为**三类**（用户需求：菜单/动态路由纳入）：接口操作点（原有 25）+ 页面访问点（po:list / so:list / mo:list / inventory:list / wo:list / wo:execute / eq:list / bom:list / eco:list / hrm:list）+ 菜单结构点（menu:erp[-purchase/-sales/-production/-inventory]、menu:mes[-workorder/-equipment]、menu:plm[-product/-eco]、menu:hrm[-staff]），共 48 项；清单以 PERMISSIONS 常量为权威。菜单表/动态路由/token 属架构层，见架构文档 v1.2-r8 |
| 2026-11-29 | v1.6 | 错误码**分段制**（用户需求）：四位码千位=业务域（1 通用引擎 / 2 采购 / 3 销售 / 4 生产 / 5 工单 / 6 变更 / 7 设备 / 8 认证会话 / 9 短信），段内 001 递增、每域至多 999；**新业务错误必须新码禁复用**；全部既有码按域重排（1009→8001、1006→9001、1007→9002、原 VALIDATION 特例拆分为 8002/8003/8004/8005/9003/9004/1006/1007/2xxx 采购域），§3.8/D17 码位同步 |
