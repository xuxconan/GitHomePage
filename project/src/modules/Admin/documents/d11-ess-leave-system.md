# D11 ESS 请假系统实施方案（请假申请 / 请假单列表 / 审批 / 在岗状态同步）

> 状态：已评审（2026-12-27 用户答复裁决）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = ESS 请假三页（申请/列表/审批）+ 服务端请假域（实体/命令/查询/通知/同步）+ 员工表直属领导与年假字段（HRM 录入/编辑表单配套）+ 在岗状态改由请假系统驱动（撤销 D10 的 HRM 手动编辑在岗状态）。
> 基线：D10 收官 915cf50（81 文件 668 用例绿，DB_VERSION 12）。

## 0. 裁决记录（2026-12-27，用户答复）

| # | 议题 | 决议 |
|---|---|---|
| 1 | 请假类型 | **扩展集**：事假、病假、年假、婚假、产假、陪产假、丧假、调休、其他（`LEAVE_TYPES` 常量） |
| 2 | 领导关系与审批级数 | 无组织上下级关系 → **员工表新增 `leaderId`（直属领导 employee id）**，在员工录入/编辑表单可选（下拉）；**请假审批简化为单级，只需直属领导审批**；部门领导审批概念整体取消 |
| 3 | 半天时段 | **上午 09:00–12:00、下午 13:00–17:00**（午休不计）；与考勤 9 点上班/17 点下班一致；状态在当日 09:00/13:00 进请假、12:00/17:00 恢复 |
| 4 | 年假不足 | **不拦截提交**：终审通过时按请假天数扣减年假（`type === "年假" || useAnnualFirst`），**扣到 0 为止** |
| 5 | 在岗状态 | **撤销 D10 决议 #4**（HRM 编辑含在岗状态）：HRM 编辑表单移除在岗状态；`rest`（休息）退役，改为 `leave`（请假）；`WorkStatus = "on_duty" \| "leave" \| "resigned"`；在岗/请假只由 `leave.sync` 自动切换，`resigned` 仍只由辞退审批产生 |
| 6 | 员工表单直属领导 | 录入与编辑共用表单均带"直属领导"下拉（候选 = 在职且关联账户 `userId !== null` 的员工，排除本人，可"暂不设置"） |
| 7 | 列表可见性"下级" | 按 `leaderId` 链**递归**取本人全部下级（直属 + 间接）；审批资格仍只看是否为该单 `leaderId`（直属领导） |

## 1. 需求清单（用户 2026-12-27 原文归纳）

1. HRM 不应能手动修改在岗状态（撤销 D10 编辑能力）。
2. ESS 新增请假申请页 + 请假单列表页（+ 审批页）：申请选某天上午/下午开始、连续 n×0.5 天；与本人其他 `pending/approved` 请假单时间段重叠则不可申请；事由自填；类型必选（扩展集）；显示剩余年假；复选框"优先使用年假"；申请页直属领导审批处留空（提示需直属领导审批）；提交后通知直属领导。
3. 列表只显示自己及下级的请假单；需要自己审批的单点击进入审批页面；审批通过/驳回（单级）；完全通过后若 `type === "年假" || useAnnualFirst` 扣除年假（不低于 0）。
4. 进入 Admin 系统时按当前系统时间同步员工在岗状态（`on_duty ↔ leave`），提前批准但未到时间的请假单写定时器到点触发。

## 2. 数据模型（Server/core/domain/types.ts）

```ts
export type WorkStatus = "on_duty" | "leave" | "resigned"; // rest 退役（D11）

export type LeaveType = "事假" | "病假" | "年假" | "婚假" | "产假" | "陪产假" | "丧假" | "调休" | "其他";
export const LEAVE_TYPES: readonly LeaveType[] = [...]; // 单一事实源（服务端校验/前端下拉共用，core/index.ts 导出）

export type LeaveHalf = "am" | "pm";
export type LeaveStatus = "pending" | "approved" | "rejected";

export interface LeaveRequest {
  readonly id: string;           // LV-0001 递增（seq.lv）
  readonly employeeId: string;   // 申请人 employee id
  readonly employeeNo: string;   // 快照
  readonly employeeName: string; // 快照
  readonly type: LeaveType;
  readonly startDate: string;    // "yyyy-MM-dd"（须为工作日）
  readonly startHalf: LeaveHalf; // am=上午 / pm=下午
  readonly days: number;         // 0.5 的整数倍，> 0，≤ 365
  readonly reason: string;       // 事由（必填 1~200 字）
  readonly useAnnualFirst: boolean; // 优先使用年假
  readonly leaderId: string;     // 直属领导 employee id（提交时快照）
  readonly leaderName: string;   // 直属领导姓名快照
  readonly status: LeaveStatus;
  readonly reviewedAt: number | null; // 直属领导裁决时刻（null = 未审；结果看 status）
  readonly submittedAt: number;
  readonly updatedAt: number;
  readonly startAt: number;      // 首半天格起点（ms，展示/排序用）
  readonly endAt: number;        // 末半天格终点（ms，展示/排序用）
}
```

- `Employee` 新增：`annualLeaveDays: number`（剩余年假，初始 10，0.5 粒度；种子 / `emp.create` / `user.create` 同步行均 10）、`leaderId: string | null`（直属领导 employee id）。
- `EmployeeDraft` 调整：**去掉 `workStatus`**（在岗状态不再由员工编辑提案控制）；**新增 `leaderId: string | null`**（随录入/编辑提案走待审批）。
- `Department` **不加字段**（部门领导概念取消）。
- `FactoryDb` 新增 `leaveRequests: LeaveRequest[]`（种子恒空，种子不造假请假单）；`SeqKind` 新增 `"lv"`。
- `DB_VERSION 12 → 13`（版本不等即重建种子自愈）；`loadDb` 形状校验补 `leaveRequests`。
- `LeaveRequest` **不带 `createdBy` 字段**：数据权限 own 过滤按 createdBy 判断，若带该字段则 `dataScope=own` 的直属领导审批命令会被 dispatch 横向校验拦截；可见性完全由 `leaveRequests` 资源的专用 self+subordinates 过滤控制。

## 3. 时段与重叠（纯函数 `core/domain/leave.ts`，core/index.ts 导出供前端消费）

- 工作日 = 周一~周五（双休跳过，与考勤一致）；`startDate` 须为工作日（否则 8028）。
- 半天格：`am` 09:00–12:00、`pm` 13:00–17:00（本地时区）。
- `leaveSlots(startDate, startHalf, days)`：从 `startDate + startHalf` 起连续枚举 `days / 0.5` 个半天格，跳过周六日；返回 `{ date, half, startAt, endAt }[]`。
- **重叠判定**：同员工已有 `pending / approved` 请假单的半天格集合与新单格子集合有交集 → `LEAVE_OVERLAP (8029)`；`rejected` 不参与。
- **活跃段** `leaveDayRanges(slots)`：同日 AM+PM 合并为 09:00–17:00；单半天取本时段。`now ∈ [startAt, endAt)` 即请假中。
- **年假扣减**：`leave.applied` 终审通过时一次：`type === "年假" || useAnnualFirst` → `employee.annualLeaveDays = Math.max(0, employee.annualLeaveDays - days)`。

## 4. 服务端设计

### 4.1 命令面（engine.service.ts + dtos）

`CommandType` 增 `"leave.apply" | "leave.audit"`；`COMMAND_PERMISSION`：`"leave.apply": "leave:apply"`、`"leave.audit": "leave:approve"`（复用 ESS 页面点，全部角色经 PORTAL_SHOWCASE 持有权限；审批资格由行数据身份校验）。

| 命令 | 行为 |
|---|---|
| `leave.apply` | 入参 `{ type, startDate, startHalf, days, reason, useAnnualFirst }`。取会话用户对应员工（`employee.userId === ctx.user.id`，未关联 → **8032**；已离职 → 8031/拒绝 8028? 用 8032 分支：已离职不可申请 → 8030? 见 §4.4）。字段校验（类型/工作日/时段/0.5 倍数/范围/事由 1~200）→ 领导校验（`leaderId` 非空、存在、非本人、非已离职、关联账户 `userId !== null`，否则 **8030**）→ 重叠校验（**8029**）→ 发号 `seq.lv` 落单（`status: "pending"`、`leaderId/leaderName` 快照、`startAt/endAt` 快照）。返回 `{ id }` |
| `leave.audit` | 入参 `{ id, pass }`。`pass` 非 boolean → 1005。单据须存在且 `status === "pending"`，操作者对应员工必须 `=== 单据.leaderId`（否则 **8031**；涵盖"非直属领导/已终审/已驳回"）。通过 → `status = "approved"` + `reviewedAt = now` + 年假扣减（条件见 §3）；驳回 → `status = "rejected"` + `reviewedAt = now`。返回 `{ id, status }` |

`TARGET_RESOURCE`：`"leave.audit": { list: "leaveRequests", entity: "leave", noTransition: true }`（无状态机不查转移表；`leave.apply` 无目标不登记）。`leave.apply/leave.audit` 在 `COMMAND_PERMISSION` 内 → 自动 W1 写锁 + S1 审计面（`OperationLog`）。

### 4.2 在岗状态同步 `leave.sync`（transport 特殊方法 + `services/leave.service.ts`）

- 传输层新增 `TransportMethod` `"leave.sync"`（随 `notif.*` 挂免权限点特殊路由，需登录态）；加入 `isWrite` 集合（W1 锁内执行与落盘），**不进 S1 审计面**（系统维护动作，幂等）。
- `sync(db, now)`：
  - 仅处理 `workStatus !== "resigned"` 的员工；遍历 `status === "approved"` 请假单的活跃段：`now` 在任一活跃段内 → 目标 `leave`，否则目标 `on_duty`（仅当当前 `workStatus` 是 `on_duty`/`leave` 时才可在两者间切换）；有变化则改 `workStatus` 并 bump `updatedAt`，计数 `changed`。
  - `nextBoundaryAt`：全部 approved 单的活跃段边界中 **> now 的最小值**（活跃段的 `endAt`、未到段的 `startAt`）；无则 `null`。
  - 返回 `{ changed, nextBoundaryAt }`；幂等，重复调用无变化。
- 调度端（前端 S5）：Admin 壳挂载时调用 `leave.sync`，返回 `nextBoundaryAt` 非空则 `setTimeout` 到点再同步并重排；`leave.apply/audit` 成功后也重新触发；登出/清理链清定时器。

### 4.3 查询面（query.service.ts）

- `QUERY_RESOURCES` 增 `"leaveRequests"`、`"leaveProfiles"`（仅登录态，无 `RESOURCE_PERMISSION`，同 `notifications` self-scope 先例）：
  - `leaveRequests`：当前会话员工 `me`（`userId === user.id`）；无则返回 `[]`。可见 = `r.employeeId === me.id` 或 `r.employeeId ∈ subordinateIdsOf(db, me.id)`（按 `leaderId` 链递归全部下级）；排序沿用通用 `createdAt`? → sort 字段：本资源用 `submittedAt`（`SORT_FIELDS` 增 `submittedAt` 或前端默认服务端返回顺序按 `submittedAt desc`；**设计采用：SORT_FIELDS 增 `submittedAt`**，前端 `sort: { field: "submittedAt", order: "desc" }`）。
  - `leaveProfiles`：返回当前会话员工一行 `{ employeeId, employeeNo, name, deptName, annualLeaveDays, leaderId: string | "", leaderName: string }`（未设置领导时 `leaderId=""` / `leaderName=""`）；无员工行返回 `[]`。
- 员工 `employees` 投影全字段自然携带 `annualLeaveDays` / `leaderId`（仍由 `employee:list` 把守）；HRM 消费展示。

### 4.4 错误码（8xxx 段名扩为「认证·权限·人事·考勤」）

| 码 | 名称 | 说明 |
|---|---|---|
| 8028 | LEAVE_FIELDS_INVALID | 请假单字段不合法（类型/开始日期非工作日/时段/时长非 0.5 倍数或越界/事由为空或超长） |
| 8029 | LEAVE_OVERLAP | 请假时间段与本人已有待审批或已通过的请假单重叠 |
| 8030 | LEAVE_LEADER_INVALID | 未配置直属领导，或直属领导无效（不存在/本人/已离职/未关联账户）；也用于申请人已离职 |
| 8031 | LEAVE_APPROVAL_FORBIDDEN | 当前请假单不可审批（须为待审批状态且操作者为其直属领导） |
| 8032 | LEAVE_EMPLOYEE_MISSING | 当前登录账户未关联员工档案，无法申请请假 |

### 4.5 通知规则（notification.service.ts）

`NOTIFICATION_RULES` 增两条（`refType: "leave"`, `refId: leave.id`；收件人取对应员工 `userId`，为空跳过；操作者=收件人跳过既有机制）：

| 命令 | 收件人 | 标题 |
|---|---|---|
| `leave.apply` | 直属领导 | `{申请人姓名} 提交了请假申请（{单号}），请审批`（kind: audit） |
| `leave.audit` | 申请人 | 通过：`请假申请（{单号}）已审批通过`；驳回：`请假申请（{单号}）已被驳回`（kind: audit） |

`leave.apply` 无 args.id → 规则经 `result.data.id` 取单号（D10 已给 fanOut/规则扩 `result` 入参）。

### 4.6 权限目录与菜单

- 权限目录 +4 点（全部非管理类、非超管专属，parent 挂 `menu:portal`）：
  - `menu:portal-leave`（请假管理，menu，dependsOn `["leave:apply", "leave:list", "leave:approve"]`）
  - `leave:apply`（请假申请，page）、`leave:list`（请假单列表，page）、`leave:approve`（请假审批，page）
  - `menu:portal` dependsOn 扩为 `["workbench:view", "notif:view", "leave:apply", "leave:list", "leave:approve"]`（依赖封闭）
- 菜单树 ESS 增"请假管理"组（3 页，菜单 29 → 32 页）：
  - 请假申请 `leave:apply` → `ess/leave/apply` → `ESS/modules/Leave/views/Apply.vue`
  - 请假单列表 `leave:list` → `ess/leave/list` → `ESS/modules/Leave/views/List.vue`
  - 请假审批 `leave:approve` → `ess/leave/approve` → `ESS/modules/Leave/views/Approve.vue`
- 种子 `PORTAL_SHOWCASE = subtreeOf("menu:portal")` 自动把 4 点授予全部 8 个非超管角色（超管通配）。
- 第一版实现前先建三页占位壳（"菜单表声明的页面必须存在"不变量，D10 同做法）。

## 5. 员工管理改动（HRM）

- `emp.create` / `emp.update` 提案（EmployeeDraft）：
  - **新增 `leaderId: string | null`**：null 允许；非 null 必须命中员工表、非本人、非已离职、**且该员工关联账户（userId !== null）**，否则 8030；
  - **移除 `workStatus`**：create 恒 `on_duty`；update 不再修改在岗状态（applyEmployeeDraft 不碰 workStatus）；emp.update 入参 workStatus 字段不再读取。
- Emp 表单（List.vue）：录入/编辑共用 FormDialog 增"直属领导"下拉（候选 = `Employees` 中 `userId !== null && workStatus !== "resigned"` 且非编辑目标本人的员工，标签 `姓名（工号）`；首项"暂不设置" value ""）；移除"在岗状态"下拉；controller/model 增 `LeaderId` 表单态、去 `WorkStatus`；`OpenEdit` 预填 leaderId。
- 列表：在岗状态筛选与徽标改 `on_duty 在岗 / leave 请假 / resigned 已离职`；新增"年假"列（`n 天`）；详情增"年假"只读行；"直属领导"可显示姓名。
- DTWIN：`WORK_STATUS_TEXT` / `WORK_STATUS_META` 改 `on_duty 在岗 / leave 请假 / resigned 已离职`（移除 `rest`）；宿舍/3D 雇员层过滤 `resigned` 与 `pendingOp=create` 不变。

## 6. 前端设计（ESS/modules/Leave/）

遵循 Notif/Workbench 模块结构：`apis/index.ts`、`controller/{index,model}.ts`、`views/{Apply,List,Approve}.vue`、`views/styles/index@default.scss`。

- **Apply.vue 请假申请**：
  - 顶部展示：申请人姓名/工号 + **剩余年假：{annualLeaveDays} 天**（来自 `leaveProfiles`）；
  - 表单：请假类型（必选下拉，`LEAVE_TYPES`）、开始日期（原生 date，限工作日提示）、开始时段（上午/下午）、时长（number，min 0.5，step 0.5，>0）、事由（文本，1~200）、`优先使用年假`复选框；
  - **审批流程区**：仅一行"直属领导审批"——显示直属领导姓名，`审批结果`位置留空占位（"待提交"）不可操作；未配置直属领导时显示提示"未配置直属领导，无法提交"；
  - 提交：客户端预检 → `leave.apply` → 成功 Toast → 跳转请假单列表；成功后触发状态同步调度（S5）。
- **List.vue 请假单列表**：
  - 数据 `leaveRequests`（服务端已过滤本人+全部下级）；列：单号 / 申请人（姓名+工号）/ 类型 / 开始（`startDate` + 上午/下午）/ 时长（天）/ 状态徽标（待审批 warning、已通过 success、已驳回 danger）/ 提交时间；
  - 顶部"发起请假"按钮（`v-perm="'leave:apply'"`）跳 `ess-leave-apply`；
  - 行点击：`canApprove(row, myEmployeeId)`（`status === "pending" && row.leaderId === myEmployeeId`）→ `router.push({ name: "ess-leave-approve", query: { id: row.id } })`；否则打开 `DetailDrawer` 只读详情（含审批领导/审批时间/结果）。
- **Approve.vue 请假审批**：
  - 读 `route.query.id`；装载 `leaveRequests` + `leaveProfiles` 后定位单据；无 id/未找到 → 提示"请从请假单列表进入"；
  - 展示单据全部字段 + 审批区（直属领导：姓名；审批结果：待审批 / 已通过 / 已驳回 + 时间）；
  - `canApprove` 时底部显示 **通过 / 驳回** 按钮（`v-perm="'leave:approve'"`；驳回走确认弹窗）→ `leave.audit` → Toast → 回列表并触发重同步；不可审批时提示原因并提供返回列表按钮。
- 通知中心 `REF_ROUTES` 增 `leave: { route: "ess-leave-list", perm: "leave:list", label: "去请假单列表" }`。
- `LeaveController.Reset()` 接入 `LoginController.ResetAll()` 清理链；S5 的 `stopLeaveSync()` 一并由 Reset 触发。
- 新增样式进域 `views/styles/index@default.scss`（颜色消费主题变量；HRM 域已有主题色）。

## 7. 在岗状态同步调度（S5）

- 新模块 `ESS/modules/Leave/sync.ts`：
  - `startLeaveSync()`：先清旧 timer → `leave.sync` → 若 `code === 0 && nextBoundaryAt != null` → `window.setTimeout(() => startLeaveSync(), Math.max(0, nextBoundaryAt - Date.now()))` 到点重跑（返回空则不再排）；失败静默 `console.warn`。
  - `stopLeaveSync()`：清 timer。
- 触发点：
  - Admin 壳 `src/modules/Admin/views/index.vue` `onMounted` → `startLeaveSync()`（"进入 Admin 系统时"）；
  - `leave.apply` / `leave.audit` 成功后 → `startLeaveSync()`（重排边界并立即应用当前段）；
  - `LeaveController.Reset()`（登出/会话失效/切换账号）→ `stopLeaveSync()`。
- 同步产生的员工 `workStatus` 变化落盘（`leave.sync` 进 isWrite）；其它页面下一次查询自然看到新状态。

## 8. 测试规划（镜像目录）

| spec | 要点 |
|---|---|
| `Server/core/leave.spec.ts`（新） | `leaveSlots` 跳周末/跨周末/0.5 步进；重叠（pending/approved 命中、rejected 不拦、相邻半格不重叠）；`leave.apply` 校验矩阵（类型/非工作日/时段/时长/事由/未关联员工 8032/未配置或无效领导 8030）；单级审批（通过/驳回、非直属领导 8031、重复裁决 8031、已终审 8031）；年假扣减（年假类型、勾选优先年假、两者都非不扣、扣到 0 不为负、驳回不扣）；通知（提交→直属领导、裁决→申请人）；`leaveRequests` 可见性（本人/直属/间接下级可见、无关员工不可见）；`leaveProfiles`；`leave.sync`（on_duty→leave→on_duty、跨周末、resigned 不动、nextBoundaryAt 正确、幂等）；权限/DB_VERSION 13 |
| 存量 meta 同步 | permissions.spec（目录 +4、subtreeOf、menu:portal dependsOn）、menus.spec（29→32）、seed.spec（employee 新字段/领导映射/leaveRequests/seq.lv）、dispatch.spec（ALL_COMMANDS 47、TARGET_RESOURCE 登记 leave.audit）、employee.spec（DB_VERSION 13）、hr.spec（emp.update 去 workStatus、leaderId 校验）、Emp.spec（新表单字段）、DTWIN controller.spec（rest→leave 文案与筛选） |
| `ESS/Leave.spec.ts`（新） | Apply（剩余年假显示/直属领导留空占位/预检/提交参数）；List（行渲染/可审批点击路由 vs 详情抽屉/发起按钮）；Approve（按钮显隐/通过/驳回调用/不可审批提示）；sync 定时器（fake timers + Reset 清理） |

门禁：`npm run test` 全绿（看完整输出，防 vitest Errors 行被滤）+ `npm run type-check` 零。

## 9. 实施步骤（每步收口门禁全绿、独立提交，断点可续）

| 步 | 内容 | 提交（conventional） |
|---|---|---|
| S0 | 本设计文档 + 架构文档变更记录登记 r44 | `docs: D11 ESS 请假系统设计文档` |
| S1 | 服务端基建：types（WorkStatus/LEAVE_TYPES/LeaveRequest/annualLeaveDays/leaderId/EmployeeDraft 调整/seq.lv/FactoryDb）、DB_VERSION 13、seed（年假 10/leader 映射/leaveRequests）、错误码 8028~8032、权限目录 +4、菜单 ESS 请假管理 3 页 + 占位壳、`employees` loadDb 校验、`emp.create/update` leaderId 校验与去 workStatus、meta 测试同步 | `feat: 请假域数据模型、员工直属领导字段与权限菜单基建（D11-S1）` |
| S2 | 服务端请假核心：`domain/leave.ts` 纯函数、`leave.service.ts`、`leave.apply`/`leave.audit` 单级审批命令、`leave.sync` 传输方法、`leaveRequests`/`leaveProfiles` 查询、通知规则、core 导出、`leave.spec` | `feat: 服务端请假申请与直属领导审批（D11-S2）` |
| S3 | HRM/DTWIN 适配：员工表单加直属领导下拉、移除在岗状态编辑、`leave` 状态替换 `rest`、年假展示；测试适配 | `refactor: HRM 员工领导选择与在岗状态改由请假驱动（D11-S3）` |
| S4 | ESS 请假域前端：Leave 域 apis/controller/model + Apply/List/Approve 三页 + 样式 + ResetAll 挂载 + 通知跳转 + `Leave.spec` | `feat: ESS 请假申请/列表/审批三页（D11-S4）` |
| S5 | 状态同步调度：Admin 壳挂载 `leave.sync` + nextBoundary 定时器 + 操作后重排 + 登出清理 + 测试 | `feat: Admin 进入时同步请假状态与定时器（D11-S5）` |
| S6 | 收尾：全量门禁 + 架构文档 r45 + 设计文档版本 + 记忆更新；上线待用户确认 | `chore: D11 收尾登记` |

## 变更记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-27 | v1.0 | 初稿冻结（用户四裁决：扩展类型集 / 员工表 leaderId + 单级直属领导审批 / 09–12·13–17 半天时段 / 年假不足不拦截扣到 0；附 S0~S6 步骤） |
| 2026-12-27 | v1.1 | 实施收官（实际提交链）：ca1e998 S0 设计文档（架构 r44）/ 968df0b S1 数据模型+员工 leaderId+权限菜单基建（合并原 S3 的 HRM/DTWIN 适配，保持每步门禁绿）/ a30565c S2 服务端请假核心（leave.spec 15 例）/ 804ca7c S3 ESS 请假三页（Leave.spec 6 例）/ 404aa1f S4 同步调度（leave-sync.spec 3 例）/ 本笔 S5 收尾登记（架构 r45）；门禁 84 文件 693 用例全绿 + type-check 零；上线（build:github+产物提交）待用户确认后执行 |
