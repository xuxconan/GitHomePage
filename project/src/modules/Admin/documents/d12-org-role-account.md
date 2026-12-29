# D12 部门职位管理、角色关联与员工账号联动实施方案

> 状态：已评审（2026-12-28 用户裁决）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = 超管/请假入口修正 + SYS 部门管理（部门/职位动态 CRUD + 职位↔角色 1:1 关联 + 范围权限）+ 员工姓名拼音字段 + 员工入职→账号联动（自动建号 / 通知领导建号并关联员工）+ 员工手机号校验。
> 基线：D11 收官 68001c8（84 文件 693 用例绿，DB_VERSION 13）。
> 实施状态：S0~S4 已落地（7dce632 / bdaa61a / fb5965f / 72fba82 / e0b7d7b），S5 收尾（5ed9a00）；2026-12-28 修订（§9）已上线（4a4d447 / 4adbbf7）；2026-12-29 全仓审查修复（§10）已实施。

## 0. 裁决记录（2026-12-28，用户答复）

| # | 议题 | 决议 |
|---|---|---|
| 1 | 职位↔角色关联 | **严格 1:1**：一个职位最多关联一个角色、一个角色最多关联一个职位（存 `Position.roleId`）；双方各自候选只列未关联对象；删除任一方清理关联 |
| 2 | 部门管理范围 | **严格小于**：本人职位所在部门及其下级部门子树（含本部门）+ 这些部门内 `rank < 本人 rank` 的职位；未关联职位→只读（只能看）。**超管特例**：超管可编辑/改关联自己的职位（超管关联的职位不在严格小于范围内也允许）；其他人不可编辑/关联超管关联的职位与角色；**不能取消超管的关联**（role-superadmin 必保持关联某个职位） |
| 3 | 找不到直属领导的兜底 | 沿 `leaderId` 链向上找第一个「有关联账户且账户持有 `user:create`+`role:create`（或通配）」的领导；找不到兜底超管 |
| 4 | 自动建号用户名 | 员工表新增 `pinyin`（姓名拼音，trim+转小写，`/^[a-z]{3,16}$/` 必填）；自动建号用户名取拼音，冲突依次追加序号（`zhangsan2`、`zhangsan3`…，未删除账户范围内唯一）；其余字段：初始密码 123456、displayName=姓名、phone=员工手机号、roleIds=[职位关联角色]，建号时机 = emp.audit 通过入职时 |
| 5 | 超管与请假入口 | 种子 `EE-0001`（厂长）`leaderId = null`；**未配置直属领导的员工不显示请假申请菜单与"发起请假"按钮**（超管同样生效，`auth.menus` 过滤 + 列表按钮隐藏；服务端 8030 兜底） |
| 6 | 待办表 | 新集合 `accountLinkRequests { id(AL-xxxx), leaderUserId, employeeId, createdAt }`；self-scope 查询投影员工信息；账户关联成功后删行 |

## 1. 数据模型（Server/core/domain/types.ts）

```ts
// Employee（D12）
pinyin: string; // 姓名拼音（小写字母 3~16；自动建号取作用户名；emp.create/update 校验）
userId: string | null; // 由 readonly 改为可写：emp.audit 自动建号 / user.create(employeeId) 关联员工时回写

// Position（D12）
roleId: string | null; // 关联角色（1:1；null = 未关联）

// 新集合
export interface AccountLinkRequest {
  readonly id: string;          // AL-0001（seq.al）
  readonly leaderUserId: string; // 接收通知/处理关联的领导账户 user id
  readonly employeeId: string;   // 待关联员工
  readonly createdAt: number;
}
// 查询投影（accountLinkRequests self-scope 返回行）
export interface AccountLinkRow {
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  readonly employeeNo: string;
  readonly phone: string;
  readonly positionId: string;
  readonly positionName: string;
  readonly deptName: string;
  readonly createdAt: number;
}

// 范围投影（deptScopes self-scope 一行）
export interface DeptScope {
  readonly hasPosition: boolean;       // 当前账号角色是否关联了职位
  readonly isSuperadmin: boolean;      // 是否超管（通配）
  readonly deptIds: string[];          // 可操作部门（部门子树，含自身）
  readonly positionIds: string[];      // 可操作职位（严格小于 rank + 超管自身关联职位）
  readonly maxRank: number;            // 基准职位档位（无关联职位为 0）
  readonly protectedPositionId: string; // 超管角色关联的职位 id（"" = 无）；UI 用于保护态
}
```

- `SeqKind` 增 `"dep" | "pos" | "al"`（种子初始 dep=8, pos=14, al=0）。
- `FactoryDb` 增 `accountLinkRequests: AccountLinkRequest[]`；`DB_VERSION 13 → 14`。
- `UserCreateArgs` 增可选 `employeeId?: string`；新增 `DeptSaveArgs` / `PosSaveArgs` / `BindRoleArgs` / `BindPositionArgs`。

## 2. 种子（seed.ts）

- **员工拼音**（18 人）：超级管理员 chaojiguanliyuan / 赵六 zhaoliu / 孙七 sunqi / 周八 zhouba / 吴九 wujiu / 刘洋 liuyang / 张三 zhangsan / 李四 lisi / 王五 wangwu / 何敏 hemin / 苏晓 suxiao / 冯建军 fengjianjun / 马长顺 machangshun / 赵春梅 zhaochunmei / 孙玉梅 sunyumei / 周建国 zhoujianguo / 吴天佑 wutianyou / 郑小红 zhengxiaohong。
- **超管 leaderId**：`EE-0001 = null`；`EE-0002 = EE-0001`（解开旧互指环）。
- **角色↔职位 1:1 种子关联**（引导管理员范围；未列为空的职位 = 未关联，用于演示通知流程）：
  - role-superadmin ↔ POS-01 厂长；role-ops-manager ↔ POS-02 运营经理；role-erp-admin ↔ POS-03 采购管理员；role-erp-clerk ↔ POS-04 采购主任；role-mes-admin ↔ POS-05 制造管理员；role-workshop-supervisor ↔ POS-06 装配车间主任；role-mes-operator ↔ POS-07 制造主任；role-plm-admin ↔ POS-09 工艺管理员；role-plm-engineer ↔ POS-10 工艺主任；role-hr-admin ↔ POS-13 人事管理员；role-hr-assistant ↔ POS-14 人事专员。
  - 未关联职位：POS-08 一线操作工、POS-11 质检员、POS-12 仓管员（均为无账户工人的职位 → 新员工录入这些职位触发"通知领导建号"）。
- `accountLinkRequests: []`。

## 3. 部门管理（服务端）

### 3.1 命令（均有管理权限点 `dept:manage`；`noTransition`；W1/审计自动）

| 命令 | 校验与行为 |
|---|---|
| `dept.create { name, parentId }` | 名称 trim 1~30 且全局唯一；parentId 必须命中现有部门**且在操作范围 deptIds 内**（不允许建根部门）；`seq.dep` 发号 `DEP-xx` |
| `dept.update { id, name, parentId }` | 目标部门在范围；名称唯一；新 parent 在范围且不能是自身/自身后代（成环拦截） |
| `dept.delete { id }` | 目标在范围；有下级部门 / 职位 / 员工引用（deptId===id）→ `DEPT_IN_USE`；通过删除 |
| `pos.create { name, deptId, rank }` | 名称 trim 1~30 且同部门内唯一；deptId 在范围；rank ∈ 1\|2\|3 且 **rank < maxRank**（超管 rank3 只能建 rank1/2）；`seq.pos` 发号 `POS-xx` |
| `pos.update { id, name, deptId, rank }` | 目标职位在可操作 positionIds；新 dept 在范围；rank 规则同上（**受保护职位仅超管可改，且 rank 不限**）；同部门内名称唯一 |
| `pos.delete { id }` | 目标在 positionIds；**超管关联职位不可删**（`SUPERADMIN_LINK_PROTECTED`）；有员工引用（positionId===id）→ `POS_IN_USE`；通过删行 |
| `pos.bindRole { id, roleId }` | 目标职位在 positionIds 且非受保护职位（超管自身职位不可从职位侧改关联——只能经角色侧移动）；roleId null=取消 / string=关联：角色须存在未删除、不是 role-superadmin（超管角色只能在角色侧移动）、且未被其他职位关联（1:1）→ `POSITION_ROLE_TAKEN`；更新 position.roleId |
| `role.bindPosition { id, positionId }` | 目标角色存在未删除；`positionId=null` 取消：**role-superadmin 不可取消**（`SUPERADMIN_LINK_PROTECTED`）；`positionId=string`：目标职位须在可操作 positionIds（超管自身职位允许自身操作；非超管不可指向超管关联职位 → `SUPERADMIN_LINK_PROTECTED`）、未被其他角色关联（1:1）；先清该角色旧职位、再绑定新职位（原子） |

补充：
- `role.delete`：除现有被账户引用守卫外，删除时清空所有 `positions.roleId === role.id`；role-superadmin 不可删（既被层级守卫也会显式拦截）。
- `pos.delete` 删行即解除关联（角色侧无残留引用）。
- 超管判定：`isSuperadmin(user)` = 权限含 `"*"`（种子仅 role-superadmin）。
- 范围计算 `deptScopeOf(db, user)`（纯函数，供命令与查询共用）：
  1. 关联职位 = `positions.filter(p => p.roleId && user.roleIds.includes(p.roleId))`；取 `rank` 最高者为基准 P（并列取 id 小者）。
  2. `deptIds` = P.deptId 的部门子树（含自身；沿 `parentId` 向下展开）。
  3. `positionIds` = `deptId ∈ deptIds && rank < P.rank` 的职位；**若超管**：额外并入 `positions.filter(p => p.roleId === "role-superadmin")` 的 id（自身可编辑自身关联职位）；**若非常管**：从中剔除 `roleId === "role-superadmin"` 的受保护职位。
  4. 无关联职位：`hasPosition=false`，全部写命令拒绝 `ORG_SCOPE_FORBIDDEN`。

### 3.2 查询资源

- `deptScopes`（登录态 self-scope，返回一行 `DeptScope`；无员工关联返回 `hasPosition=false` 空范围）。
- `departments` / `positions`（已有，登录态全量；页面展示全部，按范围禁用操作）。
- `roles`（已有，role:list 把守；管理角色均持有）。

### 3.3 权限/菜单

- 权限目录 +3（management）：`menu:sys-dept`（部门管理组，dependsOn `["dept:list"]`）、`dept:list`（部门管理页，page）、`dept:manage`（部门/职位/关联写操作，api）。
- `SYS_MANAGEMENT` 种子常量加入三点（业务经理 + ERP/MES/PLM 管理员 + 超管通配持有）。
- 菜单 SYS 增"部门管理"组 → "部门与职位"页：`sys/dept/list` → `SYS/modules/Dept/views/List.vue`（菜单 32 → 33 页）。

### 3.4 超管/请假入口修正

- `filterMenus(tree, permissions, hidden?)` 增 hidden 权限集合；`auth.menus` 查询当前会话员工，若 `leaderId === null` → hidden `["leave:apply"]`（通配超管同样生效）。
- 请假列表页"发起请假"按钮在 `Profile.leaderId === ""` 时隐藏；服务端 `leave.apply` 8030 兜底。

## 4. 员工账号联动（服务端）

### 4.1 员工字段校验（engine）

- `readEmployeeCore` 增 `pinyin`：trim + toLowerCase 后校验 `/^[a-z]{3,16}$/`（非法 1005）；`EmployeeDraft` 带 pinyin，提案审批通过落账。
- 手机号唯一前置校验（`emp.create` / `emp.update`）：不得与未删除账户的 phone 冲突（update 排除该员工已关联账户自身）→ `USER_PHONE_TAKEN(8008)`。

### 4.2 `emp.audit` 通过 create 后的账号联动（engine）

入职提案覆盖员工行后：
1. 查员工职位的 `roleId`（且角色存在未删除）：
   - **情况一（已关联角色）→ 自动建号**：
     - `seq.u` 发号 `U-0xx`；用户名 = `uniqueUsername(db, employee.pinyin)`（未删除账户范围内查重，冲突依次 `pinyin2`、`pinyin3`…，上限 999）；
     - `User { id, username, passwordHash: DEMO_PASSWORD_HASH, passwordCipher: DEMO_PASSWORD_CIPHER, phone: employee.phone, displayName: employee.name, roleIds: [position.roleId], deleted: false, createdAt, updatedAt }`；
     - `employee.userId = user.id`；返回结果附加 `autoAccount: { userId, username }`。
   - **情况二（未关联角色）→ 领导待办 + 通知**：
     - 领导解析 `resolveAccountLinkLeader(db, employee)`：从 `employee.leaderId` 沿 `leaderId` 链向上（环路防护）取第一个「员工存在、`userId !== null`、账户未删除且其角色权限含 `user:create` + `role:create`（或 `*`）」的领导；找不到返回超管账户（`role-superadmin` 的持有者）；
     - `seq.al` 发号 `AL-xxxx`，按 employeeId 去重后 push `accountLinkRequests { id, leaderUserId, employeeId, createdAt }`；
     - 返回结果附加 `needAccountLink: { leaderUserId, employeeId }`。

### 4.3 `user.create` 关联员工（engine，auth 控制器透传 args）

- 入参增可选 `employeeId`：
  - 带 `employeeId`：员工存在、`userId === null`、非已离职、非待审批空壳；存在该员工的待办且 `leaderUserId === ctx.user.id`（或操作者为超管通配）→ 否则 `ACCOUNT_LINK_INVALID(8040)`；建账户后回写 `employee.userId = 新账户 id`、删除该员工全部待办行、**不生成**"待分配"雇员行；
  - 无 `employeeId`：保持旧行为（生成待分配雇员行；新员工行 `pinyin` 默认取 `username.toLowerCase()` 占位）。

### 4.4 查询/通知

- 查询资源 `accountLinkRequests`（登录态 self-scope：`leaderUserId === 当前会话 user.id`）：投影为 `AccountLinkRow`（拼员工姓名/工号/手机号/职位名/部门名）。
- `NOTIFICATION_RULES` 返回类型扩为 `NotifyDraft | NotifyDraft[] | null`（fanOut 逐条 append、跳过自我通知）：
  - `emp.audit` 原规则（通知提交人）保留；当 `result.data.needAccountLink` 存在时追加一条给 `leaderUserId`：`新员工 {name} 的职位「{positionName}」尚未关联角色，请创建角色并在账户管理中为其创建账号并关联员工`（kind audit，refType `"employeeAccount"`，refId employeeId）；
  - 通知中心 `REF_ROUTES` 增 `employeeAccount → sys-account-create`（perm user:create，label 去新建账户）。

## 5. 错误码（8xxx 续号，保持段内连续）

| 码 | 名称 | 说明 |
|---|---|---|
| 8033 | DEPT_FIELDS_INVALID | 部门字段不合法（名称/上级部门） |
| 8034 | DEPT_NAME_TAKEN | 部门名称已存在 |
| 8035 | ORG_SCOPE_FORBIDDEN | 范围越权：账号角色未关联职位，或目标部门/职位超出可操作范围 |
| 8036 | DEPT_IN_USE | 部门下有子部门/职位/员工，不可删除 |
| 8037 | POS_FIELDS_INVALID | 职位字段不合法（名称/部门/档位） |
| 8038 | POS_NAME_TAKEN | 职位名称同部门内已存在 |
| 8039 | POS_IN_USE | 职位下有员工，不可删除 |
| 8040 | POSITION_ROLE_TAKEN | 职位或角色已被其他对象关联（1:1） |
| 8041 | SUPERADMIN_LINK_PROTECTED | 超管关联受保护：不能取消超管关联 / 不能删除超管关联职位 / 非超管不可操作超管关联职位或角色 |
| 8042 | ACCOUNT_LINK_INVALID | 待关联员工无效（不存在/已有账户/已离职/无待办/非本人待办） |

## 6. 前端设计

### 6.1 SYS 部门管理页 `SYS/modules/Dept/`（apis/controller/model/views/List.vue + styles）

- 装载：`departments` + `positions` + `roles` + `deptScopes`（聚合装载宁缺毋错）。
- 顶部只读提示：`scope.hasPosition === false` → "当前账号角色未关联职位，仅可查看部门和职位"。
- 部门区（树形列表，按 parentId 先序缩进）：
  - 顶部"新增部门"（parentId 在 scope.deptIds 内选择）；行操作：新增下级部门 / 编辑 / 删除（仅 deptIds 内且 hasPosition 可操作；否则禁用/隐藏）。
  - FormDialog 字段：名称、上级部门（select 仅 scope.deptIds；编辑时不可选自身/后代）；删除走确认弹窗。
- 职位区（表格：职位 / 部门 / 档位 / 关联角色 / 操作）：
  - "新增职位"（dept 可选 scope.deptIds；rank 选项 1..maxRank-1；超管编辑受保护职位时允许当前档位）；
  - 行操作：编辑 / 关联角色 / 删除（positionIds 内可用；受保护职位：他人不可见操作，超管可编辑字段但关联入口提示"超管关联受保护"）；
  - "关联角色"FormDialog：候选 = 未删除、未被其他职位关联、且非 role-superadmin 的角色 + "不关联" → `pos.bindRole`。
- 行内展示当前关联角色名（由 roles 字典翻名）。

### 6.2 SYS 角色页（List/Create）

- Role 列表新增"关联职位"列（由 `positions` 中 `roleId === role.id` 反查，显示职位名/—）。
- 行操作新增"关联职位"（`v-perm="'dept:manage'"`）：FormDialog 选择职位（候选 = 未被其他角色关联且在 `deptScopes.positionIds` 内的职位 + "不关联"；role-superadmin 无"不关联"选项且提示受保护）→ `role.bindPosition`；成功后重查 roles + positions + deptScopes。
- Role 新建/编辑表单不改（关联独立操作）。

### 6.3 SYS 账户新建页

- 新增"关联员工"下拉（可选，默认`不关联`）：数据 = `accountLinkRequests`（当前登录领导的待办）；选项 `姓名（工号 · 职位）`；
- 选中待办员工时自动回填 `displayName` 与 `phone`（可继续手改）；提交时 `CreateUser` 带 `employeeId`（未被选则不传）；成功后重查待办列表（已移除）。

### 6.4 HRM 员工档案

- 录入/编辑表单"姓名 *"后新增"姓名拼音 *"输入框（placeholder `小写字母，如 zhangsan`）；预检 `/^[a-z]{3,16}$/`（trim+toLowerCase）；`collectForm` 带 `pinyin`；`OpenEdit` 回填。
- 详情抽屉增"姓名拼音"行；表单 `input` 数量 6 → 7（测试索引适配）。
- 列表不变（年假列已有）。

### 6.5 ESS 请假入口

- List.vue"发起请假"按钮仅 `Profile.leaderId !== ""` 时渲染（超管无领导隐藏）；Apply 菜单由服务端隐藏（路由不注册）。

### 6.6 Login 清理链

- ResetAll 增 `DeptController.Inst.Reset()`；Role/Account 控制器扩展新状态并清理。

## 7. 测试规划

| spec | 要点 |
|---|---|
| `Server/core/org.spec.ts`（新） | dept/pos CRUD 校验矩阵与名称唯一/同部门唯一；删除守卫（子部门/职位/员工）；范围：未关联职位只读 8035、严格小于 rank、部门子树、超管包含自身职位且可编辑、非常管不可操作超管关联职位、受保护职位不可删/不可被 position 侧改关联、role-superadmin 不可取消关联/不可删；1:1 占用冲突 8040；删除角色/职位清理关联；双向绑定原子性；`deptScopes` 查询投影 |
| `Server/core/account-link.spec.ts`（新） | 入职审批自动建号（拼音用户名/冲突追加序号/密码散列常量一致/角色/手机号冲突）；无关联角色→领导链查找（跳过无 SYS 权限/无账号、兜底超管）、待办写入与去重、通知两条、`accountLinkRequests` self-scope 投影；`user.create(employeeId)` 关联/移除待办/不生成待分配行/非法 8042；`emp.create/update` pinyin 校验矩阵/手机号占用校验；`role.delete` 清理 |
| 存量适配 | permissions.spec（目录 +3、management 清单、SYS_MANAGEMENT）、menus.spec（33 页、无领导隐藏 leave:apply）、seed.spec（拼音/角色职位关联/超管 leader null/seq/集合）、dispatch.spec（ALL_COMMANDS +8、TARGET_RESOURCE）、error-codes.spec（8042 连续）、employee.spec（DB_VERSION 14）、hr.spec（pinyin/手机号）、Emp.spec（拼音表单字段）、leave spec（超管隐藏入口）、Role/Account specs（新 UI） |
| 前端 spec | Dept.spec（部门树/职位表格/范围只读态/CRUD 弹窗/关联角色/受保护态）、Role.spec 扩展（关联职位）、Account.spec 扩展（关联员工下拉/自动回填/传 employeeId）、Emp.spec 扩展（拼音校验/详情）、Leave.spec（无领导隐藏发起按钮） |

## 8. 实施步骤

| 步 | 内容 | 提交 |
|---|---|---|
| S0 | 本设计文档 + 架构 r46 | `docs: D12 部门职位管理、角色关联与账号联动设计文档` |
| S1 | 数据基建：types（pinyin/Position.roleId/AccountLinkRequest/AccountLinkRow/DeptScope/seq dep·pos·al/FactoryDb）、DB_VERSION 14、seed（18 拼音/11 关联/超管 leader null/待办空）、错误码 8033~8042、权限 +3 + SYS_MANAGEMENT、SYS 部门管理菜单+占位壳；meta 测试同步 | `feat: 组织域数据模型、拼音字段、角色职位关联种子与权限菜单基建（D12-S1）` |
| S2 | 服务端组织管理：deptScope、dept/pos 命令与守卫、pos.bindRole/role.bindPosition、删除清理、deptScopes 查询、auth.menus 隐藏无领导 leave:apply、filterMenus hidden；org.spec | `feat: 服务端部门职位管理、角色关联与范围权限（D12-S2）` |
| S3 | 账号-员工联动：pinyin/手机号校验、emp.audit 自动建号/领导待办与通知、user.create(employeeId)、accountLinkRequests 查询、通知多条扩展；account-link.spec + 存量适配 | `feat: 员工入职账号联动（拼音用户名）与领导待办通知（D12-S3）` |
| S4 | 前端：SYS 部门管理页、角色页关联职位、账户新建页关联员工、HRM 拼音字段、请假入口隐藏；页面 specs | `feat: SYS 部门管理页、角色/账户关联 UI 与员工拼音录入（D12-S4）` |
| S5 | 收尾：全量门禁 + 架构 r47 + 设计文档 v1.1 + 记忆更新；上线待用户确认 | `chore: D12 收尾登记` |

## 9. 2026-12-28 修订（用户裁决落地）

- **部门管理页改统一树**：部门行可展开/收起（默认展开，收起时隐藏本部门职位与下级部门）；职位为叶子，无展开/无新增入口；新增部门/职位只挂在部门行；弹窗取消「上级部门」「所属部门」选择，编辑保留原 parentId/deptId；不支持移动，要改就删除重建，非空删除由服务端 8036/8039 拦截并就地提示错误。
- **超管档位 `rank=4`（超管）**：种子 `POS-01 厂长 rank=4`；`DB_VERSION 14→15`；4 档职位不可新建、不可由普通职位升档（仅种子厂长持有）；受保护职位（关联 `role-superadmin`）档位锁定 4（不可降档）；超管范围恒为「全部门 + 全职位（`maxRank=4`）」，不随关联职位所在部门/档位收缩。
- **4 档/超管关联约束**：`role-superadmin` 只能关联 4 档（厂长）职位，且只能由超管本人切换、不可取消；普通角色不可关联 4 档职位；4 档职位不可从职位侧关联角色。新增错误码 **8043 `SUPERADMIN_POLICY_VIOLATION`**。
- **新厂长入职账号特殊处理**：`emp.audit` create 通过时，若职位 `rank=4` 或关联 `role-superadmin` → 不自动建号、不写 `accountLinkRequests` 待办、不发领导建号通知、跳过自动建号手机号占用预检；员工 `userId` 保持 `null`。
- **不可新建/转授超管账号**：`user.create` 含 `role-superadmin` 直接拒绝 8043；`user.update` 超管角色成员不可变（不可授予/移除）；`createAutoAccount` 防御性拒绝超管角色；前端账户新建/编辑页角色复选框不提供超管角色（编辑现有超管账号只读展示、不可移除）。
- **下拉框样式统一**：`page.scss` `.doc-list__receive-field` 增 `select` 样式（与输入框同款暗色风格），作用于角色页关联职位弹窗。
- **测试**：org.spec / account-link.spec / seed.spec / employee.spec / Dept.spec / RoleLink.spec / Account.spec 更新；门禁 89 文件 719 用例全绿 + type-check 零。

## 10. 2026-12-29 全仓审查修复（用户确认）

- **P1-1 角色字典/超管角色可见**：新增登录态查询资源 `roleNames`（{id,name}，不受角色管理范围过滤，不依赖 `role:list`），部门页改用它翻名；`roles` 查询对通配超管额外返回 `role-superadmin`，角色页对超管角色隐藏编辑/删除、仅保留关联职位；账户页可管理角色统计排除超管角色。
- **P1-2 关联权限**：`pos.bindRole` / `role.bindPosition` 增加 `canManageRole` 校验（非超管只能操作自己可管理的角色；`role-superadmin` 保持仅超管规则）。
- **P2-1 直属领导变更/离职 → pending 请假单失效**：`LeaveStatus` 增 `invalidated`（已失效）；仅 `pending` 单失效，`approved` 永不失效（不涉及年假退回/在岗同步）；`emp.audit update` 领导实际变更时失效并聚合通知员工重新申请；领导被辞退/账户被删除时其名下 pending 单失效并通知申请人；离职领导/已失效单审批被拒（`leave.audit` 校验操作者非 resigned）。
- **P2-2 账户生命周期清理**：`readLeaderId`、`leave.apply`、HRM 候选统一校验账户存在且未删除；`user.delete` 清关联员工 `userId`、失效其名下 pending 请假并通知、`accountLinkRequests` 改派兜底超管；`user.delete` 禁止删除超管账户。
- **P2-3 员工档案为主**：`emp.audit update` 通过时同步关联未删除账户的 `displayName/phone`（审批前重新校验手机号冲突；用户名/密码/角色不同步）；`user.create(employeeId)` 强制取员工姓名/手机号；`user.update` 对已关联员工账户拒绝修改姓名/手机号（8045），前端编辑页只读并提示（`AccountRow.linkedEmployeeId`）。
- **P2-4 HRM 4 档适配**：员工页 `RANK_META`/档位筛选/统计补 `超管`（5 张统计卡）。
- **P3-1 待审批引用守卫**：删除部门/职位时扫描 `employeeAudits.data` 的 `deptId/positionId`，被待审批提案引用时按 8036/8039 拦截。
- **P3-2 操作日志**：`METHOD_META`/`KIND_OPTIONS` 补 `emp.*`/`leave.*`/`dept.*`/`pos.*`/`role.bindPosition`。
- **P3-3.1 离职停用账户**：`emp.audit` dismiss 通过时停用（软删除）关联非超管账户并清 `userId`、吊销 token；超管账户永不停用。
- **P3-3.2 拒绝移动**：`dept.update` 改变 `parentId` / `pos.update` 改变 `deptId` 一律 8044 `ORG_MOVE_FORBIDDEN`；仅保留原值改名。
- **P3-3.3/4 直属领导规则**：新增 `domain/leader.ts` 统一校验：非厂长（rank4）必选；候选须在职、有效账户、`leave:approve`（或通配）、位于本部门或直属上级部门且 `rank>=2`；禁止选择本人及下级（环路拦截）；HRM 表单选部门后才启用直属领导、部门变更清空职位与领导、编辑排除下级；种子 8 处不合规 leader 改为 EE-0001 厂长；`DB_VERSION 15→16`；`leave.apply` 复用同校验。
- **其他**：`RANK_TEXT`/`LEAVE_HALF_TEXT`/`WORK_STATUS_META` 收口共享；清理全部 ESLint 错误；新增 8045 `ACCOUNT_PROFILE_MASTERED`；门禁 89 文件 731 用例全绿 + type-check 零 + eslint 零。

## 变更记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-28 | v1.0 | 初稿冻结（用户裁决：1:1 关联 / 范围严格小于 + 超管自身关联特例与保护 / 领导查找口径 / 员工拼音用户名 / 无领导隐藏请假申请 / 待办表建议） |
| 2026-12-28 | v1.1 | 实施收官：S0 7dce632 → S1 bdaa61a → S2 fb5965f → S3 72fba82 → S4 e0b7d7b（含根部门仅改名 `parentId=null` 修正与 org.spec 补例）→ S5 5ed9a00；门禁 89 文件 717 用例全绿 + type-check 零。实施偏差：HRM 员工表单姓名拼音字段实际已随 D12-S1 落地（非 S4）；其余按冻结设计执行。上线待用户确认 |
| 2026-12-28 | v1.2 | **D12 修订（用户裁决）**：部门管理改统一树（部门可展开收起、职位叶子/无新增、弹窗去掉上级与所属部门选择、不支持移动）；超管档 4 档 + 超管范围全部门全职位；`role-superadmin` 只能由超管在 4 档厂长职位间切换且不可取消/不可新建 4 档职位；新厂长入职不自动建号/不写待办（超管档职位）；禁止新建/转授超管账号；新增 8043 `SUPERADMIN_POLICY_VIOLATION`；DB_VERSION 15；角色页下拉框样式统一；门禁 89 文件 719 用例全绿 + type-check 零 |
| 2026-12-29 | v1.3 | **全仓审查修复（§10）**：角色字典/超管角色可见、关联管理范围校验、pending 请假失效通知、账户生命周期清理、员工档案主数据同步、HRM 超管档适配、待审批引用删除守卫、Oplog 标签、离职停用/超管豁免、拒绝移动 8044、直属领导必选/候选范围/环路/权限规则 + 种子 leader 修正 + DB_VERSION 16、共享常量收口与 lint 清零；门禁 89 文件 731 用例全绿 |
