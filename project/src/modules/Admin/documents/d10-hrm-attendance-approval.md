# D10 HRM 考勤两页 + 员工编辑/辞退 + 人事审批流实施方案

> 状态：已评审（2026-12-27，用户四裁决见 §0）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = 服务端考勤表（展示数据，无增删改）+ HRM 考勤记录/考勤状态两页 + 员工编辑/辞退（走审批流）+ 人事变动审批机制 + DTWIN 在职过滤。
> 服务端有实质变更（存储版本 v11/v12、3 个新命令、2 个新查询资源、6 个新权限点、菜单 27→29 页）；页面随后。
> 上一次交接基线：d2ba6e7（两新系统+HRM 实体化收官，DB_VERSION=10，631 用例全绿）。

## 0. 评审决议（2026-12-27，用户裁决）

| # | 议题 | 决议 |
|---|---|---|
| 1 | 时间筛选组件 | **原生 `<input type="date">`**（零新依赖；`:root` 已设 `color-scheme: dark`，原生日期控件天然深色，与自研组件一致）；FilterBar 扩展 date 类型筛选项 |
| 2 | 审批权归属 | **职责分离**（沿用"专员建单、管理员审核"先例）：`emp:edit`/`emp:dismiss` 归人事管理员+超管；`emp:audit` 归业务经理+超管（审批权上收更上级）。种子按 §2.6 拆分；自建角色经授权面照常授予（管理类约束照旧） |
| 3 | 状态列冲突 | **复合显示**：同日既迟到又早退显示"迟到、早退"；基础优先级 旷工 > 漏打卡 > 时间类（迟到/早退复合）> 正常（规则见 §4） |
| 4 | 编辑字段 | **包含在岗状态**（在岗/休息）——随 `emp.update` 整单走待审批；`resigned`（已离职）仍只能由 `emp.dismiss` 审批后产生，表单不出现该选项 |
| 5 | 考勤数据机制（分析阶段裁决） | **ensure 语义**（同 demo.service C1 先例）：登录触发、缺则生成、过期（最新记录早于最近一个完整工作日）则清空重生成；锚定真实时钟 `realNow`（G4b 先例），随机异常走注入 `random`（测试确定性）。不进种子（种子 `NOW=0` 确定性原则）、不进命令总线（无状态机的展示数据，同 demo 直写不经审计勾点） |
| 6 | 审批数据机制（分析阶段裁决） | **用户提案原样落地**：新表 `employeeAudits` 存待审批数据 + `Employee.approvalId` 列（非 null 即待审批）。员工行在待审批期保持原值（编辑前/在职），通过时才被 audit.data 覆盖——天然满足"DTWIN 显示编辑前/显示在职"，无需快照还原 |

## 1. 需求清单（用户 2026-12-27 原文归纳）

1. **考勤表**：服务端建表，假数据仅展示不增删改；字段 = 员工编号、姓名、刷脸/打卡时间；最新在前；以当前系统时间为锚往前生成 ≥ 一周、跳过周六日（双休）；每员工每工作日一条 17 点后（下班卡）+ 一条 9 点前（上班卡），时间随机抖动；随机抽员工在部分日期：漏 1~2 条（漏打卡）、下班卡早于 17 点（早退）、上班卡晚于 9 点（迟到）、多 1~2 条 9~17 点记录（误刷脸）。
2. **HRM 两个考勤页**：①考勤记录 = 展示考勤表原样 + 员工筛选 + 时间筛选；②考勤状态 = 选定某天后展示全员：编号、姓名、上班卡时间（当天第一次打卡，无则空）、下班卡时间（最后一次打卡，无则空）、上班时长（分钟，缺一留空）、状态（§4 规则）。时间比较用 moment.js。
3. **员工编辑/删除**：档案页目前只有录入，补编辑与删除（实现上并入审批流——编辑后也待审核）。
4. **人事审批流**：创建后待审批，通过才成为入职员工，驳回真删除；待审批创建不出现在 DTWIN 宿舍。编辑后待审核，通过才应用，驳回还原；待审批编辑期 DTWIN 显示编辑前。删除改称**辞退**：操作后待审核，通过置已离职并归档（假删除），驳回还原在职；待审批辞退期 DTWIN 显示在职。

## 2. 服务端设计

### 2.1 领域类型（domain/types.ts）

```ts
/** 考勤打卡记录（D10，仅展示数据）：无命令面，attendance.service ensure 生成 */
export interface Attendance {
  readonly id: string;        // ATT-0001 递增（seq.att）
  readonly employeeId: string; // 关联键（姓名可被编辑改掉，状态页聚合用它）
  readonly employeeNo: string; // 快照（用户口径三要素之一）
  readonly name: string;       // 快照（同 OperationLog.displayName 惯例）
  readonly at: number;         // 打卡时刻；字段名沿用流水惯例——排序白名单零改动
}

export type EmployeeAuditOp = "create" | "update" | "dismiss";

/** 人事变动待审批单（D10）：员工行 approvalId 指向本表；通过时 data 覆盖员工行，驳回仅删本行 */
export interface EmployeeAudit {
  readonly id: string;          // EA-0001 递增（seq.ea）
  readonly employeeId: string;
  readonly op: EmployeeAuditOp;
  data: EmployeeDraft | null;   // create/update = 完整提案；dismiss = null
  readonly submittedBy: string; // 提交人（审批结果通知的收件人）
  readonly submittedAt: number;
}

/** 人事变动提案字段（emp.create / emp.update 共用校验矩阵） */
export interface EmployeeDraft {
  name: string; phone: string; deptId: string; positionId: string;
  address: GeoAddress; age: number; gender: EmployeeGender; salary: number;
  certificates: string[]; education: EmployeeEducation;
  workStatus: Exclude<WorkStatus, "resigned">; // create 恒 on_duty；update 可在 on_duty|rest 二选一
}
```

- `WorkStatus` 扩展为 `"on_duty" | "rest" | "resigned"`（resigned 仅 `emp.audit` 通过 dismiss 时产生）。
- `Employee` 增列 `approvalId: string | null`（create 恒 null 种子；非 null = 有待审批事项）。
- `FactoryDb` 增 `attendances: Attendance[]`、`employeeAudits: EmployeeAudit[]`（种子恒 `[]`）；`SeqKind` 增 `"att" | "ea"`。
- **存储版本两步升**：S2 批（考勤集合）`DB_VERSION 10 → 11`；S5 批（审批字段）`11 → 12`。不等即重建种子自愈（惯例），中途多一次重生成无实际成本。

### 2.2 考勤生成（新 `core/services/attendance.service.ts`）

`createAttendanceService(deps: { getDb, realNow, random, persistGenerated })`，唯一入口 `ensureAttendance(): void`：

- **三态**：`attendances` 为空 → 生成；最新记录的日期早于最近一个完整工作日（即已跨入新工作日）→ 清空重生成；新鲜 → 跳过。生成成功 `persistGenerated()` 立即落盘（W1 连带，同 demo）。异常仅 `console.error` 不阻断登录。
- **接线**：`auth.controller.login` 中 `deps.demo.ensureDemoData(...)` **之后**追加 `deps.attendance.ensure()`（顺序有语义：demo 分支②重建种子会把 attendances 清空，后跑的考勤 ensure 恰好补生成；考勤自身只换本集合，无 A14 幽灵账户问题）。auth deps 增 `attendance: { ensure(): void }`，core/index.ts 装配同步。
- **生成规则**（常量集中于本文件，可调）：
  - 范围 = 最近 **10 个完整工作日**（跳过周六日；"完整"= 日期早于今天——今天不生成，杜绝"未来的下班卡"）。
  - 每员工每工作日基础两卡：上班卡 `08:20 + rand×39min`（08:20~08:59）；下班卡 `17:00 + rand×59min`（17:00~17:59）。
  - 异常（每员工每天独立抽取，概率）：上班卡缺失 7%、迟到 8%（上班卡改 `09:01 + rand×49min`）、下班卡缺失 7%、早退 8%（下班卡改 `16:00 + rand×59min`）、误刷脸 12%（1 条，30% 概率再 +1 条，时间均布 `09:30 + rand×7h`）。18 员工 × 10 工作日 ≈ 迟到/早退各 ~14、漏卡各 ~12、旷工 ~4、误刷 ~21，展示量适中。
  - 确定性：工作日旧→新、员工按 `db.employees` 顺序、每员工每天按 固定顺序 抽 random——注入固定随机序列即可复现（测试用）。
- 发号 `seq.att`；ID `ATT-xxxx`。

### 2.3 命令面（engine.service.ts 三命令）

`COMMAND_PERMISSION` 增（`satisfies` 自动把守漏配）；`TARGET_RESOURCE` 增三行 `{ list: "employees", entity: "emp", noTransition: true }`（员工无状态机，守卫手动；无 manage 标志——employees 资源本就不做管理范围过滤，HR 全局视图）：

| 命令 | 权限点 | handler 行为 |
|---|---|---|
| `emp.update` | `emp:edit` | 定位员工（404）→ 守卫：`approvalId !== null` → **8025**；`workStatus === "resigned"` → **8027**（归档只读）→ 提案字段校验（**复用 emp.create 校验矩阵** + workStatus ∈ on_duty\|rest + 职位∈部门级联）→ `seq.ea` 发号 push audit{op:"update", data} → `employee.approvalId = audit.id`。**员工行本身不动**（DTWIN 恒见编辑前） |
| `emp.dismiss` | `emp:dismiss` | 定位 → 守卫 8025 / 8027 同上 → push audit{op:"dismiss", data:null} → approvalId 指向之。员工行不动（DTWIN 恒见在职） |
| `emp.audit` | `emp:audit` | `{ id: 员工id, pass: boolean }`。定位员工 → `approvalId === null` → **8026** → 取 audit 行。**pass=true**：op=create → audit.data 覆盖员工行；op=update → 覆盖字段（含 workStatus）；op=dismiss → `workStatus = "resigned"`（行保留 = 归档假删除）。**pass=false**：op=create → **splice 员工行（真删除）**；其余员工行不动。两分支收尾一致：删 audit 行 + `approvalId = null`；`seq.emp` 不回退（发号器永不回退，eviction 先例） |

错误码（**8xxx 段扩段**，段名"认证与权限"→"认证·权限·人事"——段名扩段有 v2.4 先例，不破坏四位分段制）：

```
EMP_PENDING_EXISTS: 8025  // 该员工已有待审批的人事变动（一员工同时至多一件）
EMP_NOT_PENDING:    8026  // 目标员工没有待审批事项
EMP_RESIGNED:       8027  // 已离职员工档案只读，不可编辑或重复辞退
```

字段级校验沿用 `VALIDATION(1005)/PHONE_FORMAT_INVALID(8003)/NOT_FOUND(1004)`（emp.create 先例）；`pass` 非 boolean 走 1005。audit 行无独立状态机（一员工至多一件，无并发单），不进转移表。

### 2.4 查询面（query.service.ts）

- `QUERY_RESOURCES` 增 `"attendances"`、`"employeeAudits"`；`RESOURCE_PERMISSION` 增 `attendances: "att:list"`、`employeeAudits: "emp:audit"`。顺手清理存量瑕疵：`"employees"` 在数组里重复登记了两次（类型联合去重后无害），去重。
- **`employees` 投影调整（v1.2 用户口径修订）**：按 `approvalId` join `employeeAudits`——待审批入职（op=create）的员工表只建**空壳行**（仅 `id` + `approvalId`，其余字段占位空值），查询投影用 `audit.data` 提案字段覆盖展示（"显示时候显示待审批表的数据"），附 `pendingOp: "create"`；update/dismiss 行照常返回原值（编辑前/在职）并附 `pendingOp`（徽标/详情 diff 用）；无待审批为 null（approvalId 随全字段投影自然携带）。**DTWIN 等展示消费方须过滤 `pendingOp === "create"`**（待审批入职不出现于宿舍/车间），HRM 列表/详情可见（审核入口在详情抽屉）。含薪水的敏感口径不变，仍由 `employee:list` 把守。
- `attendances` 资源：登录态 + `att:list`，排序调用方传 `{ field: "at", order: "desc" }`（白名单已有 `at`，零改动）。无 dataScope 语义（打卡记录无 createdBy，同 movements 先例不受限）。
- `employeeAudits` 资源：返回待审批行原样（create 的 data 自带全部提案字段；update/dismiss 行由客户端持 employees 快照 join 展示）。

### 2.5 权限目录与菜单（permissions.ts / menus.ts）

`CATALOG_ROWS` 增 **6 点**（清单 79 → 85，meta 同步）：

```ts
{ code: "menu:hrm-att", name: "考勤管理", parent: "menu:hrm", kind: "menu", management: true, dependsOn: ["att:list"] },
{ code: "att:list", name: "考勤记录", parent: "menu:hrm-att", kind: "page", management: true },
{ code: "att:status", name: "考勤状态", parent: "menu:hrm-att", kind: "page", management: true, dependsOn: ["att:list"] },
{ code: "emp:edit", name: "编辑员工", parent: "menu:hrm-home", kind: "api", management: true },
{ code: "emp:dismiss", name: "辞退员工", parent: "menu:hrm-home", kind: "api", management: true },
{ code: "emp:audit", name: "审批人事变动", parent: "menu:hrm-home", kind: "api", management: true },
```

`MENU_TREE` 的 HRM 子树"员工管理"组之后增"考勤管理"组（菜单 **27 → 29 页**，meta 同步）：

```
考勤管理（menu:hrm-att）
├─ 考勤记录  att:list   path: hrm/att/list    name: hrm-att-list    component: HRM/modules/Att/views/List.vue
└─ 考勤状态  att:status path: hrm/att/status  name: hrm-att-status  component: HRM/modules/Att/views/Daily.vue
```

HRM 由单页变多页后 ModuleLayout 自动渲染侧边栏（框架行为，零改动）。

### 2.6 种子角色拆分（seed.ts，决议 #2 职责分离）

`HR_SUBTREE = subtreeOf("menu:hrm")` 整树同授改按角色组装（子树自动含 att:*/emp:list/employee:list/emp:create）：

- `role-hr-admin`（人事管理员）：子树 **− `emp:audit`**（可录入/编辑/辞退，不可自批）。
- `role-ops-manager`（业务经理）：子树 **− `emp:edit` − `emp:dismiss`**（保留 emp:create / emp:audit，审批权上收）。
- 实现取排除集过滤，I17 meta 断言同步。

### 2.7 通知与审计

- `NOTIFICATION_RULES` 增 `emp.audit` 一条：通知 `audit.submittedBy`，kind "audit"，refType `"emp"`、refId 员工 id；title 按落账结果一次成型（通过/驳回 × create/update/dismiss 六文案或模板化"人事变动{op名}审批{结果}：{员工名}"，实施时择简）；操作者 = 提交人跳过（既有规则）。
- S1 审计：三命令进 `COMMAND_PERMISSION` 自动入审计面，零额外代码。考勤生成直写集合不经勾点（同 demo，月度重建不灌日志）。
- W1 写锁：三命令在 COMMAND_PERMISSION 集合内自动持锁事务，零额外代码。

### 2.8 明确不做（本阶段）

ESS 工作台"待我审核"纳入 emp 队列（增量需求，可选后续）；辞退联动停用关联账户（超范围，列出备查）；审批人与提交人自我审批拦截（人事管理员无 emp:audit 已天然隔离，超管通配可自批属演示可接受）；考勤数据的补卡/修正命令（仅展示）；部门/职位 CRUD（仍静态字典）。

## 3. 页面设计（前端）

### 3.1 依赖与基建

- 新依赖 **`moment`**（自带类型；仅客户端消费——core 保持零第三方依赖，服务端生成用原生 Date 数学）。时间范围/单日比较、`09:00/17:00` 边界、分钟差全走 moment。
- `FilterBar` 扩展：`FilterField` 增可选 `type?: "select" | "date"`（缺省 select 向后兼容），date 渲染 `<input type="date">`，值 `yyyy-MM-dd` 字符串。样式进 FilterBar 域样式文件（自研深色风格，`color-scheme: dark` 下原生控件自动深色）。

### 3.2 新域 `HRM/modules/Att/`（apis/controller/model/views×2，MVC 照 Emp 域）

- **apis**：`QueryAttendances()`（attendances, at desc）、复用 `QueryEmployees()`（员工筛选项数据源；HR 角色经 HR_SUBTREE 天然持有 employee:list）。
- **考勤记录 List.vue**：FilterBar = 员工下拉（全部 + 按工号姓名展示）+ 起止两个 date 筛选；ListView 列 = 工号/姓名/打卡时间（formatDateTime）；客户端过滤（员工 id 等值 + 日期闭区间按自然日比较）+ 客户端分页（Oplog 先例，~400 行量级）。行不提供任何操作（纯展示）。
- **考勤状态 Daily.vue**：单 date 选择（默认 = 数据中最新记录所在工作日）+ 全员一表：工号/姓名/上班卡/下班卡/上班时长（分钟）/状态。数据面拉 attendances 全量 + employees 全量，客户端按所选日过滤后派生。
- **派生纯函数** `deriveDayStatus(attendances, employees, day): DayRow[]` 从 controller 导出直测（ESS deriveTodo 先例），moment 做边界与差值。

### 3.3 员工档案页扩展（HRM/modules/Emp/views/List.vue + controller）

- 筛选增"在岗状态"（在岗/休息/已离职）；列增"状态"（StatusBadge：在岗 info / 休息 warning / 已离职 danger）+ 姓名格挂"待审批"徽标（`pendingOp` 存在时）。
- **DetailDrawer 操作区**（ERP 抽屉操作先例）：`编辑`（v-perm emp:edit，隐藏条件：pending 或 resigned）、`辞退`（v-perm emp:dismiss，确认弹窗，隐藏条件同上）。
- **编辑表单**：复用 FormDialog（title 编辑员工），预填当前行全字段 + 在岗状态下拉（仅 在岗/休息 两选项）；提交走 `controller.Update()`（客户端预检同录入矩阵）→ 成功 Toast"已提交编辑审批，待审核"（不是"已保存"——语义是提案）。录入表单成功文案同步改为"已提交入职审批，待审核"。
- **详情抽屉审核（v1.2 用户口径修订，对齐 ERP 审核风格）**：列表上方不设审批面板——待审批条目照常留在员工列表（姓名格挂"待审批·入职/编辑/辞退"徽标），点击进 `DetailDrawer` 看审核内容，底部统一"审核通过 / 审核驳回"按钮（`v-perm emp:audit` + `CanAudit()`）→ `controller.Audit(id, pass)` → 重查 employees + audits 并收起抽屉。审核内容：**新建**——显示待审批表提案数据（投影已覆盖空壳行）；**编辑**——审批人持 `audits` 快照时展示提案值，变更字段高亮（原值删除线 → 新值警示色），非审批人看员工行原值并提示等待审批；**辞退**——显示员工表信息（无 diff）。`employeeAudits` 资源仍由 `emp:audit` 把守（仅审批人拉取装载）。
- controller/model：EmpController 扩展（Audits 快照 + Update/Dismiss/Audit 方法 + 编辑表单态复用现有 Name/Phone/… 字段 + EditId 记录编辑目标）。apis 增 `QueryEmployeeAudits()`、`UpdateEmployee()`、`DismissEmployee()`、`AuditEmployee()`。

### 3.4 DTWIN（在职过滤）

- `ToggleDormitoryPanel` 宿舍行与雇员层装载（controller `case "employees"`）两处过滤 `workStatus !== "resigned"` 与 `pendingOp !== "create"`（已离职不进宿舍/车间；待审批入职空壳行在投影中以提案数据展示，DTWIN 须自行过滤——v1.2 修订）。
- `workStatusText` 两处映射（controller 雇员详情卡 + SidePanel）增 `"resigned" → "已离职"`。
- controller.spec 适配（employee 快照 fixture 视需要补 resigned 用例）。

## 4. 考勤状态派生规则（§3.2 纯函数规格，用户口径原文）

当天该员工的全部打卡按时间排序后：

| 项 | 规则 |
|---|---|
| 上班卡时间 | 第一次打卡（无论几点）；无则留空 |
| 下班卡时间 | 最后一次打卡（无论几点）；无则留空 |
| 上班时长 | 两者齐备时 = 最晚 − 最早 的分钟数（moment diff）；缺一留空 |
| 状态 | 两条皆无 → **旷工**；缺其一 → **漏打卡**；齐备时按时间类标记复合：上班卡 > 9:00 → 迟到，下班卡 < 17:00 → 早退（可同时命中，显示"迟到、早退"）；全部正常 → **正常** |

边界：比较基准 = 所选自然日的 09:00 / 17:00（moment 构造）；误刷脸的中间记录天然不影响首末取值。

## 5. 测试规划（镜像目录）

| spec | 用例要点 |
|---|---|
| `Server/core/attendance.spec.ts`（新） | 注入固定 random 的确定性生成：工作日窗口跳过周六日、不含今天；每员工每工作日首卡 ≤8:59 或缺失、末卡 ≥17:00 或改早退窗口；异常概率抽样计数（迟到/早退/漏卡/误刷均有命中）；ensure 三态（空→生成 / 过期→重生成 / 新鲜→跳过）；`persistGenerated` 被调；生成失败不阻断 |
| `Server/core/hr.spec.ts`（扩展） | emp.update/dismiss/audit 全语义：通过/驳回 × create/update/dismiss 九宫格（含 create 驳回真删、dismiss 通过置 resigned）；守卫 8025/8026/8027；字段校验矩阵复用；待审批期 employees 投影（create 剔除、update/dismiss 行带 pendingOp 原值返回）；employeeAudits 资源权限；通知 fanOut（驳回也通知、自我跳过）；W1 原子；种子角色拆分断言 |
| `Server/core/permissions.spec.ts` 等 meta | 清单 +6（85）、菜单 29 页、`QUERY_RESOURCES` 去重后计数、`ERROR_MESSAGES` 新 3 码非空、seq/集合计数、`TARGET_RESOURCE` 覆盖断言 |
| `HRM/Att.spec.ts`（新） | 记录页：筛选（员工/起止日期）与分页；状态页：deriveDayStatus 边界（9:00 整点、17:00 整点、单卡、无卡、迟到+早退复合、误刷不影响首末） |
| `HRM/Emp.spec.ts`（扩展） | 编辑预检与提案提交、辞退确认、待审批面板通过/驳回、徽标渲染 |
| `DTWIN/controller.spec.ts`（适配） | 宿舍/雇员层 resigned 过滤、workStatusText 三态 |

门禁：`npm run test` + `npm run type-check` 全绿（**看完整输出**，防 grep 滤掉 vitest Errors 行的老教训）；样式改动按需跑 Vite transformRequest 比对。

## 6. 实施步骤（每步收口时测试全绿——中断任意步均安全，重入按步续做）

| 步 | 内容 | 完成判据 | 提交（conventional） |
|---|---|---|---|
| S1 | 本设计文档 + 架构文档 `server-core-architecture.md` 变更记录登记 r42（本阶段概要） | 文档就绪 | `docs: D10 考勤与人事审批流设计文档` |
| S2 | 服务端考勤基建：types(Attendance/v11/seq.att/种子 attendances 空) + attendance.service + auth 接线 + attendances 资源 + att:* 三权限点 + 菜单组 + attendance.spec + meta 同步 | test+type-check 绿 | `feat: 服务端考勤表与演示数据生成（D10-S2）` |
| S3 | 前端考勤记录页：moment 依赖 + FilterBar date 扩展 + Att 域骨架与 List.vue + Att.spec（记录页部分） | 绿 | `feat: HRM 考勤记录页（D10-S3）` |
| S4 | 考勤状态页：Daily.vue + deriveDayStatus 纯函数 + Att.spec（状态页部分） | 绿 | `feat: HRM 考勤状态页（D10-S4）` |
| S5 | 服务端审批流：employeeAudits/Employee.approvalId/WorkStatus.resigned（v12）+ 三命令 + 8025~8027 + TARGET_RESOURCE + employees 投影 + employeeAudits 资源 + 通知规则 + 种子角色拆分 + hr.spec 扩展 + meta 同步 | 绿 | `feat: 人事变动审批流与员工编辑/辞退命令（D10-S5）` |
| S6 | HRM 档案页编辑/辞退/审批 UI：FormDialog 编辑（含在岗状态）+ 辞退确认 + 徽标 + 待审批面板 + Emp.spec 扩展 | 绿 | `feat: HRM 员工编辑/辞退/审批面板（D10-S6）` |
| S7 | DTWIN 在职过滤 + 文案 + controller.spec 适配 | 绿 | `fix: DTWIN 宿舍/雇员层过滤已离职（D10-S7）` |
| S8 | 收尾：全量门禁复跑 + 架构文档变更记录登记各批 r 号 + 遗留清单核对 | 绿 + 文档齐 | `chore: D10 收尾登记`（上线另行走 build:github + 产物提交，**须用户确认后执行**） |

**中断重入约定**：本文档 + git log 即进度事实源——重入会话先读本文档 §6，对 git log 找到最后完成的步号，从下一步继续；每步提交前 `npm run test` 必须全绿，不得留红态跨步。

## 变更记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-27 | v1.0 | 初稿冻结（用户四裁决 + 分析期两机制裁决；S1~S8 步骤划分，断点续做约定成文） |
| 2026-12-27 | v1.1 | 实施收官（S1~S8 全部落地）：dc6975f 文档 / ae2722e S2 服务端考勤 / 7f4d807 S3 考勤记录页 / 94a7e79 S4 考勤状态页 / bb3624c S5 审批流后端 / 1ce34ee S6 员工编辑·辞退·审批面板 / f1e17c1 S7 DTWIN 在岗过滤 / 本笔 S8 收尾登记（架构文档 r42）；门禁 81 文件 665 用例全绿 + type-check 零；上线（build:github + 产物提交）待用户确认后执行 |
| 2026-12-27 | v1.2 | **审核 UI 修订（用户裁决，S6 返工）**：审核入口从列表上方独立面板移入员工详情抽屉（对齐 ERP 审核风格）——待审批条目留在列表→点开抽屉看审核内容→底部审核通过/审核驳回；**新建**改为员工表空壳行（仅 id+approvalId）+ employees 投影以提案数据覆盖展示（pendingOp=create），DTWIN 过滤 pendingOp=create；**编辑**变更字段高亮（原值 → 新值，不合规）；**辞退**显示员工表信息；employeeAudits 资源仍 emp:audit 把守；门禁 81 文件 668 用例全绿 + type-check 零 |
