# D7 HRM 页面实施方案（账户 / 角色 / 权限管理）

> 状态：已评审（2026-12-10 起，用户五轮裁决合并于 §0）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = HRM 5 页（`HRM/modules/{Account,Role,Permission}/views/`，替换"员工列表"占位页）。用户自助修改密码页列下期（领域文档 §8），不在本阶段。
> 与 D4~D6 不同：本阶段**服务端有实质变更**（领域 v2.4 / 架构 v1.2-r23——权限目录、7 个管理命令、全覆盖管理范围、会话吊销、存储版本 v2），
> 因此服务端先行、页面随后；领域规则以 domain-state-machine.md §2.10/§2.11/§3.9/D32~D38 为准，本文档只回答页面怎么做。

## 0. 评审决议（2026-12-10 起，用户裁决）

| # | 议题 | 决议 |
|---|---|---|
| 1 | 层级建模 | **角色层级** `Role.level`（数值越大层级越高）；备选"权限表加列关联下级权限""角色树"否决 |
| 2 | "管理层"如何判定 | **权限点 + 授予守卫**：访问仍由权限点控制，管理类权限点只能授予层级 ≥ 2 的角色 |
| 3 | 不越权管理 | **全覆盖规则**：可管理的角色 = 层级低于自己且权限全被自己拥有，可管理的账户 = 所挂角色全部可管理。系统隔离由此成立，不靠权限树保证 |
| 4 | 角色不可量产 | **克隆规则**：不能创建与自己权限完全相同的角色，也不能把角色改成这样（仅权限集合发生变化时比较） |
| 5 | 权限数据的形态 | **权限目录是带 `parent` 列的扁平数组** `PERMISSION_CATALOG`，每个权限点只有一个上级，不交叉；权限树是按 `parent` 组装出的展示结构（系统 → 业务域 → 权限点三级）。权限数据一律经接口从服务端取，不内置在客户端 |
| 6 | 权限数据的接口 | 只有一个资源 `permissions`（需 `permission:list`），权限查询页与角色域共用——角色的权限显示与选择都要查目录 |
| 7 | 超管专属 | 由目录的一列标出（是否超管专属），不在代码里写死；现有 `menu:hrm-permission`、`sys:reset`。`permission:list` 不是超管专属：权限查询页只对超管可见，靠的是它所在的菜单组超管专属 |
| 8 | 依赖权限 | 目录再加一列 `dependsOn`：要有 X 就必须同时有 Y，可以跨树枝。如 `menu:hrm-role` 依赖 `role:list`、`permission:list`（`role:create` 可选，不影响页面展示）。选择权限时：勾选 X 自动勾选它的依赖；取消某个权限，自动取消依赖它的权限 |
| 9 | HRM 由谁操作 | **不设专职 HRM 角色**：账户与角色管理由各系统管理员及其上级（业务经理、超管）操作 |
| 10 | 删除语义 | 账户、角色均**软删除**；角色被未删除账户引用时拒绝删除 |
| 11 | 错误码段 | 沿用 8xxx 并把段名扩为"认证与权限"，不动四位分段制 |
| 12 | 种子数据 | 内置 9 角色 / 9 账户：超管之外，业务经理统筹、三系统管理员各一个账户、非管理角色四个（车间主管、ERP 专员、MES 操作员、PLM 工程师）；新账户初始密码 `123456`，超管密码不变，手机号自 `18500000001` 递增（矩阵见领域文档 D37） |
| 13 | 密码 | **重置密码**（上级重置为随机 6 位）放账户管理，重置后不强制修改；用户自助修改密码页列下期 |
| 14 | 名字字典 | **收紧**为 `{ id, displayName }` |
| 15 | 页面私有样式 | 一律写域的 `views/styles/index@default.scss`（用户既有风格，D7 全部页面照此） |
| 16 | 密码列（2026-12-12 追加） | 账户列表加"密码"列，**仅超管可见**；默认掩码 `******`，行内眼睛图标点击后才显示，再点恢复掩码。密码以可逆加密的密文另存（领域 D39），点击眼睛时经超管专属命令 `user.revealPassword` 单条取回；标注直接显示在表头，不做悬停提示 |

## 1. 已就绪能力（不新建，直接消费）

| 能力 | 现状 |
|---|---|
| 页面骨架 | ERP D4 / MES D5 / PLM D6 定型模式：ListView 三件套 + StatCard + DetailDrawer + FormDialog + StatusBadge + Toast + v-perm + 域 MVC（apis/controller{index,model}/views） |
| 单据页样式 | `Admin/styles/page.scss` 共享骨架（`.doc-list` / `.doc-create`），颜色全走 `var(--color-*)`，随 `theme-hrm` 玫红（hsl 335）自动换肤 |
| 路由与菜单 | 菜单表驱动动态注册（registry）；页面节点声明权限串 + 路由 + 组件路径；HRM 入口按钮与主题已在壳页就绪 |
| 权限显隐 | `v-perm` 读会话 `SessionUser.permissions`；会话快照带 `level` 与 `permissions`，供页面预检可选范围 |

## 2. MVC 接线约定（按域分治，与 ERP/MES/PLM 同构）

```
HRM/modules/Account/                # 账户域：列表 + 新建（兼编辑）
  apis/index.ts          # query.list（accounts / roles）+ user.create/update/resetPassword/delete
  controller/index.ts    # Controller（Inst 单例）：列表编排、命令动作、表单预检
  controller/model.ts    # reactive 状态：accounts / roles（可选角色）/ 表单态
  views/List.vue         # 账户列表页
  views/Create.vue       # 账户新建/编辑页
  views/styles/index@default.scss
HRM/modules/Role/                   # 角色域：列表 + 新建（兼编辑）
  apis/index.ts          # query.list（roles / permissions）+ role.create/update/delete
  controller/index.ts    # Controller（Inst 单例）；把目录行按 parent 组装成权限树；勾选联动
  controller/model.ts    # reactive 状态：roles / 权限目录 / 权限树 / 表单态
  views/List.vue         # 角色列表页
  views/Create.vue       # 角色新建/编辑页（权限树编辑器）
  views/styles/index@default.scss
HRM/modules/Permission/             # 权限目录域：只读，仅超管可见
  apis/index.ts          # query.list（permissions）
  controller/index.ts    # Controller（Inst 单例）
  controller/model.ts    # 权限目录 + 筛选态
  views/List.vue         # 权限查询页
  views/styles/index@default.scss
```

- 数据流严格 `views → controller → apis → transportStub → core`（C15）；管理范围全部在服务端（`query.list` 的 `accounts` / `roles` 只返回可管理对象），客户端不做范围判断，只做表单预检。
- **权限数据只在服务端**：两个域各经 `query.list("permissions")` 取目录扁平数组（每行带 `parent` 与依赖权限）。角色域在 controller 里按 `parent` 把目录组装成三级树，供编辑器勾选与列表抽屉翻译名称；权限查询页直接按返回顺序展示（目录顺序即树的先序）。两域各自处理，不设共享模块，也不在客户端内置权限数据。
- 列表刷新时机：进入页面（onMounted）+ 任一命令成功后整体重查（pull 同步，本地不手改行数据）。
- HRM 占位页 `HRM/modules/Staff/views/List.vue` 及其路由 `hrm/staff/list` 删除。

## 3. 菜单结构

```
HRM · 人力资源 (menu:hrm)
├── 账户管理 (menu:hrm-account)
│   ├── 账户列表 (user:list)      hrm/account/list      HRM/modules/Account/views/List.vue
│   └── 账户新建 (user:create)    hrm/account/create    HRM/modules/Account/views/Create.vue
├── 角色管理 (menu:hrm-role)
│   ├── 角色列表 (role:list)      hrm/role/list         HRM/modules/Role/views/List.vue
│   └── 角色新建 (role:create)    hrm/role/create       HRM/modules/Role/views/Create.vue
└── 权限管理 (menu:hrm-permission)
    └── 权限查询 (permission:list) hrm/permission/list  HRM/modules/Permission/views/List.vue
```

菜单表总页数 15 → 19。账户管理、角色管理对全部管理层可见；权限管理只有超管看得见——权限查询页挂在超管专属的菜单组下，组不可见时页面路由不会注册，直接输 URL 也进不去。

## 4. 页面设计

### 4.1 账户列表页（user:list）

- **数据**：`query.list("accounts")`——服务端只返回可管理账户（层级低于操作者，且所挂角色都是操作者可管理的角色）；可选角色来自 `query.list("roles")`（需 `role:list`；种子里的管理层角色都同时持有两类管理权限点）。
- **StatCard**：账户总数 / 管理层账户（层级 ≥ 2）/ 非管理层账户 / 可管理角色数。
- **筛选**：层级一维（全部/管理层/非管理层，按派生字段）；**排序**：创建时间服务端排序（D24 模式）。
- **列**：账号 / 姓名 / 手机号 / **密码**（仅超管可见，见下方"密码列"）/ 角色（角色名、顿号分隔）/ 层级 / 创建时间（sortable）。

**密码列**（决议 16，领域 D39——仅演示环境；密码是可逆加密的密文，点击眼睛时才解密取回）：

- **渲染条件**：会话持有 `user:reveal`（超管经通配持有，与 `v-perm` 同一权限串来源）时列定义里才有这一列；不持有时业务经理等管理层完全看不到。
- **表头**：`密码（密码查看功能仅用于测试员工账号）`——标注直接显示在表头，不做悬停提示。
- **单元格**：默认掩码 `******` + 睁眼图标；点击眼睛 → `user.revealPassword(id)` → 显示明文 + 闭眼图标；再点恢复掩码，不重复请求。已显示的明文是视图态，列表重查后全部恢复掩码。
- **取回粒度**：按需单条——`accounts` 资源不带任何密码信息（D35），明文不随列表下发。
- **失败**：业务码 → `ERROR_MESSAGES` 文案走 Toast（error），保持掩码；请求进行中该行的眼睛禁点。
- **图标**：内联 SVG（项目无图标库，不新增依赖）；点击眼睛不触发行点击（不打开抽屉）。
- **抽屉**（row-click）：meta（账号/姓名/手机号/角色/层级/创建时间）+ 操作区（全部 `v-perm` + `controller.Acting` 统一禁点）：
  - [编辑]（`user:edit`）→ 跳新建页编辑模式（`?id=`）。
  - [重置密码]（`user:edit`）→ FormDialog 确认 → `user.resetPassword` → **结果弹窗显示随机新密码**，提示"仅显示一次，请尽快转告本人；对方需重新登录"。
  - [删除账户]（`user:delete`）→ FormDialog 确认（说明：删除后不可登录，历史单据保留）→ `user.delete`。
- **Toast 文案**：删除"账户已删除"（info）；重置密码不走 Toast（结果在弹窗内）。
- 工具条：[新建账户] 按钮（v-perm `user:create`）→ 路由跳 Create 页。

### 4.2 账户新建/编辑页（user:create，编辑模式 `?id=`）

- `.doc-create` 骨架：**账号**（新建必填，3~20 位字母/数字/下划线；编辑模式只读）/ **姓名** / **手机号** / **初始密码**（仅新建，6~32 位）/ **角色**（复选框列表，选项 = 操作者可管理的角色，可多选）。
- 编辑模式（D21 同例）：`query.id` 命中账户时回填，提交走 `user.update`；找不到账户给"可能已被删除或不在你的管理范围内"提示。
- 提交：busy 防重 → client 预检（账号格式/姓名必填/密码策略/手机号格式与本地拦截）→ 服务端校验为最终防线（8006/8007/8008/8010/8011）→ 成功 Toast `账户 xxx 创建成功` / `账户 xxx 已更新` + 跳回列表。
- 账户编辑表单不提供改密：改密统一走"重置密码"。

### 4.3 角色列表页（role:list）

- **数据**：`query.list("roles")`（只返回可管理角色）+ `query.list("permissions")`（权限目录，组装成树后把编码翻成名称）。
- **StatCard**：角色总数 / 管理层角色 / 非管理层角色 / 权限点总数。
- **筛选**：层级一维；**排序**：创建时间服务端排序。
- **列**：角色名称 / 层级 / 数据范围（全部/仅本人）/ 权限数 / 创建时间（sortable）。
- **抽屉**：meta + **权限清单**（按权限树的三级列出"名称（编码）"）+ 操作区：[编辑]（`role:edit`，跳新建页 `?id=`）、[删除角色]（`role:delete`，FormDialog 确认；被账户引用时服务端 8019 就地提示）。
- **Toast 文案**：删除"角色已删除"（info）。
- 工具条：[新建角色] 按钮（v-perm `role:create`）。

### 4.4 角色新建/编辑页（role:create，编辑模式 `?id=`）

- `.doc-create` 骨架：**角色名称** / **层级**（下拉，取值 1 ~ 操作者层级 − 1）/ **数据范围**（全部 / 仅本人；"部门"标"规划中"并禁用）/ **权限树编辑器**。
- **权限树编辑器**：把 `permissions` 返回的目录行按 `parent` 组装成三级树（系统 → 业务域 → 权限点），每个节点带复选框，分组节点可折叠。界面规则：
  - **父子联动**：勾选权限点自动带勾它上面的系统菜单点和业务域菜单点，避免"授了页面权限却看不到菜单"。
  - **依赖联动**：勾选某权限点，自动带勾它的依赖权限（传递）；取消某权限点，自动取消依赖它的权限点（传递）。例：勾选 `menu:hrm-role` 会带出 `role:list` 与 `permission:list`；取消两者中任意一个，`menu:hrm-role` 随之取消。
  - **取消菜单点**：同时取消它在树上的全部下级——菜单组取消后组内页面无从进入，留着就是有权限却进不去的页面。
  - 自动带勾只在操作者可授予的范围内生效：超管专属节点、操作者没有的权限点即使被依赖也不勾（如 `permission:list` 的上级菜单组超管专属，带不出来，也不需要）。
  - **授权上限**：操作者没有的权限点、超管专属节点（权限管理菜单组、重置演示数据）置灰不可勾。
  - **授予守卫**：当前所选层级 < 2 时，管理类权限点整组置灰；把层级改到 ≥ 2 后恢复可勾。
  - **克隆规则**：勾选结果与操作者自己的权限完全相同时，提交前提示并拦截。
  - 编辑模式下角色是可管理对象，权限必然全被操作者拥有，不存在"已有但改不了"的节点。
- 以上联动只改表单态；服务端在保存时校验权限依赖（8022），其余规则见领域文档 §2.11。
- 编辑模式：`query.id` 命中角色时回填，提交走 `role.update`。
- 提交：client 预检（名称必填/层级范围/权限全在自己拥有之内/管理类权限点需层级 ≥ 2/不与自己完全相同/权限依赖完整）→ 服务端兜底（8012~8018、8020~8022）→ 成功 Toast + 跳回列表。**若操作者本人持有被修改的角色，保存后自己会被登出**（会话吊销，D36）——提交前提示。

### 4.5 权限查询页（仅超管，只读）

- **数据**：`query.list("permissions")`——权限目录扁平数组，返回顺序即树的先序。页面节点权限点是 `permission:list`，挂在超管专属的菜单组 `menu:hrm-permission` 下。
- **展示**：按系统分段的只读列表——每个系统一段（段标题 = 系统菜单点），段内按业务域、权限点的顺序逐行列出"名称（编码）"，带类别（接口操作点/页面访问点/菜单结构点）、上级名称、依赖权限与管理类、超管专属标记。
- **StatCard**：权限点总数 / 接口操作点 / 页面访问点 / 菜单结构点。
- **筛选**：类别、所属系统两维。
- 只读，无抽屉操作区（权限目录在服务端，变更须改 `PERMISSION_CATALOG`）。

## 5. 存量模块的机械改动

| 位置 | 改动 |
|---|---|
| ERP（Purchase/Sales/Production）、MES（Workorder）、PLM（Eco） | `users` 名字字典类型 `User` → `UserName`（apis / model / controller 各一处 import 与类型） |
| `data/menus.ts` | HRM 子树重排为 §3 结构；`domain/permissions.ts` 权限目录同步（服务端步骤交付） |
| HRM `Staff` 占位页 | 删除 |

## 6. 错误与加载约定（沿 D4~D6）

- 失败：业务码 → `ERROR_MESSAGES[code]` 文案；展示位置：列表 = 工具条下方错误条，抽屉/弹窗操作 = 就地，表单 = 表单顶部。
- 加载态：查询走 ListView/DataTable `loading`；命令 busy 防重 + 域 `Acting` 统一禁点。
- 空态：ListView `empty-text`（账户/角色列表为空时提示"当前没有可管理的账户/角色"）。

## 7. 测试与验证

- 页面 spec（`tests/unit/modules/Admin/HRM/` 镜像结构 3 个）：
  - `Account.spec.ts`：List（渲染行数/徽标/筛选/抽屉操作按权限显隐/重置密码结果弹窗/删除确认/**密码列**：持有 `user:reveal` 才渲染该列、默认掩码、点击眼睛经 `RevealUserPassword` 取回并显示、再点恢复掩码且不重复请求、失败走 Toast 并保持掩码、列表重查后恢复掩码、点击眼睛不打开抽屉）、Create（校验拦截/角色复选框只列可管理角色/提交参数组装/编辑模式回填与只读账号）。
  - `Role.spec.ts`：List（渲染/筛选/目录行组装成树/抽屉权限清单/删除确认）、Create（层级下拉上限/无权权限点与超管专属节点置灰/管理类随层级置灰与恢复/父子联动/依赖联动——勾 `menu:hrm-role` 带出 `role:list` 与 `permission:list`、取消任一依赖则 `menu:hrm-role` 取消/取消菜单点级联下级/克隆预检/提交参数组装/编辑回填）。
  - `Permission.spec.ts`：按系统分段渲染/类别与系统筛选/三类计数/超管专属与依赖权限列。
  - mock apis 层（vi.mock 域 apis）；controller 不单独建 spec；模块级单例 beforeEach 重置。
- 存量 spec 同步：`menus.spec`（15 → 19 页）、`router.spec`（`hrm-staff-list` → `hrm-account-list`）、5 域页面 spec 的名字字典 mock 数据类型。
- 密码可查看（决议 16）的 spec 同步：服务端步骤新增 `vault.spec`（往返 / 随机 IV / 密钥不匹配 / 种子密文常量与散列常量一致，即 I19），并同步 `storage.spec`（版本 3）、`permissions.spec` 与 `seed.spec`（目录 67 项、超管专属 3 项）、`user-role.spec`（查看密码：超管取回明文、非超管 1001、不可管理 8009、新建与重置后密文同步；`accounts` 不含密文）。
- 服务端 spec 属服务端步骤（`user-role.spec` + invariants I16~I18 + permissions/error-codes/seed/storage/dispatch/query 的 meta-test 同步；权限目录的 `parent` 须引用完整、无环、不交叉，`dependsOn` 须引用目录内的权限点、不成环），见架构文档 v1.2-r23。
- 终验：三门（vitest/type-check/eslint）+ `npm run dev` 浏览器全链路目视：
  1. 超管登录：HRM 玫红主题，账户管理、角色管理、权限管理三组页面可见；能管理其余 8 个角色与账户。
  2. 业务经理（zhaoliu）登录：能管理三系统管理员与非管理层账户；给 ERP 专员重置密码 → 用新密码登录张三。
  3. ERP 管理员（sunqi）登录：角色与账户列表只出现 ERP 专员和张三，权限名称正常显示；直接调命令改 PLM 工程师或王五 → 被 8015 / 8009 拦截；新建角色时 PLM 的权限点不可勾。
  4. 业务经理新建角色：把权限勾成与自己完全相同 → 被拦（客户端预检，8020 兜底）。
  5. 非管理层（zhangsan）登录：无 HRM 菜单；直接请求 `permissions` → 1001。
  6. 业务经理登录：菜单里没有"权限管理"，直接输 `hrm/permission/list` 也进不去（菜单组超管专属，路由未注册）。
  7. 跨系统回归：ERP 建单 → 管理员审核 → MES 工单 → PLM 变更全链路不受名字字典收紧影响（创建人/审核人姓名正常显示）。
  8. 密码列（决议 16）：超管登录 → 账户列表在手机号后出现"密码"列，表头带标注，默认掩码；点击某行眼睛 → 显示明文，用该账号密码能登录；再点恢复掩码。业务经理登录 → 没有密码列，直接调 `user.revealPassword` → 1001。

## 8. 执行切分（评审通过后）

| 步 | 内容 | 交付 |
|---|---|---|
| 0 | 三份文档落档（领域 v2.4 含旧口径清理 / 架构 v1.2-r23 / 本文档） | `docs:` |
| 1 | 服务端领域层：类型、权限目录（`parent` / `dependsOn` / 超管专属列）、错误码、种子、存储版本 v2 + 对应 spec | `feat:` |
| 2 | 服务端行为层：查询资源（含 `permissions`）、7 个管理命令、全覆盖管理范围、克隆拦截、权限依赖校验、会话吊销 + spec | `feat:` |
| 3 | 存量 5 域名字字典类型收紧 + 受影响的 meta-test | `refactor:` |
| 4 | HRM Account / Role / Permission 三域页面 + 菜单 + spec | `feat:` |
| 5 | 密码可查看（2026-12-12 追加，决议 16 / 领域 D39）：密码保险库 `security/vault.ts`、`User.passwordCipher`、超管专属命令 `user.revealPassword`、权限点 `user:reveal`、存储版本 3（服务端）+ 账户列表密码列（页面）+ spec | `docs:` → `feat:` ×2 |
| 每步 | 三门验证 + 提交前征询；最后浏览器全链路 | |
