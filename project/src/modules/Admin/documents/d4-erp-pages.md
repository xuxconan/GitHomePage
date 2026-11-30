# D4 ERP 页面实施方案

> 状态：已评审（2026-12-01，用户四项裁决落档见 §7）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = 菜单表已声明的 ERP 7 页（`ERP/modules/{Purchase,Sales,Production,Inventory}/views/`），
> MES/PLM/HRM 占位页保持不动（D5/D6 复用本阶段定型模式）。

## 0. 评审决议对方案的修订（2026-12-01）

| # | 原方案 | 决议 |
|---|---|---|
| 1 | 收货/发货交互待拍板 | **行级 FormDialog 预填剩余量**（方案作者定） |
| 2 | 新建/操作成功直接跳列表，无 Toast | 新增 **Toast 组件**（`Admin/components/Toast`）：操作成功跳转列表时右上提示；错误仍就地内联展示 |
| 3 | 列表不做分页、无通用结构 | **列表必须分页**（每页 ≥10，demo 一页内）；新增三组件 **FilterBar / Pagination / ListView**（`src/components/`）——筛选、表格、分页各自独立，ListView 组合三者供子模块页面直接使用 |
| 4 | 操作按钮不做客户端权限显隐 | **必须做**：`src/directives` 新增 `v-perm` 自定义指令，按当前用户权限字符串显隐元素；权限串来源 = 会话 `SessionUser.permissions`（登录成功与刷新恢复时装入 Login model，超管 `["*"]` 通配），不改 auth.menus 契约 |
| 附 | 工具放 Admin/utils | 确认 `Admin/utils/` 为 Admin 子模块共享工具层（`format.ts` 在此） |

## 1. 已就绪能力（不新建，直接消费）

| 能力 | 现状 |
|---|---|
| 服务端命令 | `po.create/confirm/receive/cancel`、`so.create/confirm/ship/cancel`、`mo.create/release/cancel` 全量（D2），权限点在 `COMMAND_PERMISSION` 一一对应，服务端统一校验 |
| 查询 | `query.list`（免权限需登录，dataScope 过滤，rows 浅拷贝快照），资源含 materials/purchaseOrders/salesOrders/productionOrders/inventoryItems/movements |
| 共享组件六件 | DataTable（columns/rows/cell 插槽/row-click）、StatusBadge（映射由使用方传）、StatCard、DetailDrawer（v-model 显隐 + 插槽）、FormDialog（v-model + busy 受控）、BaseChart（D4 暂不用，留 Dashboard） |
| 演示数据 | 登录自动生成近一月全链路单据，列表页开箱有数据 |
| 客户端 MVC 参照 | Login 模块（apis/controller{index,model}/views），controller `Inst` 单例 + defineProperty 转发 |
| 主题 | 页面路由经 ModuleLayout，body 已自动挂 `theme-erp`，组件只消费 `var(--color-*)` |

## 2. MVC 接线约定（按域分治，对齐既有模块结构）

四个业务域各自成完整 MVC（与 Login 同构，域内自治、跨域不互触）：

```
ERP/modules/Purchase/
  apis/index.ts          # po.* 命令 + query.list("purchaseOrders"/"materials") 封装（transportStub.request 一般化调用）
  controller/index.ts    # Controller（Inst 单例）：状态读写编排 + 命令动作，返回 BusinessResult 给视图提示
  controller/model.ts    # reactive 状态：列表 rows / 加载态 / 表单字段 / 行项目编辑器数据
  views/List.vue         # 列表页（替换占位）
  views/Create.vue       # 新建页（替换占位）
  views/styles/index@default.scss
```

- 数据流严格 `views → controller → apis → transportStub → core`，views 禁直触 stub/core（C15）。
- 列表刷新时机：进入页面（onMounted）+ 任一命令成功后重查（服务端状态已变，本地不手改行数据）。
- 跨域只读引用允许走各自 apis（如采购页下拉要原料字典 → `query.list("materials")`，Inventory apis 同源）。

## 3. 页面设计

### 3.1 列表页通用骨架（采购/销售/生产三页同构）

```
┌ StatCard 行（2~4 张，client 端由 rows 派生）────────────┐
│ 工具条：状态筛选（全部/草稿/已确认/…，client 端过滤）  │
│         + 「新建单据」按钮 → 路由跳 Create 页           │
├ DataTable ────────────────────────────────────────────┤
│ 单号 │ 对手方 │ 行项目摘要 │ 状态(StatusBadge) │ 创建时间/人 │
│ row-click → DetailDrawer                              │
└───────────────────────────────────────────────────────┘
  DetailDrawer = 单据全字段 + 行项目明细小表 + 状态推进操作区
```

- **状态 → 徽标映射**（使用方传入，符合受控约定）：
  draft=草稿/info、confirmed|released=已确认(已下达)/primary、in_production=生产中/warning、
  completed=已完成/success、cancelled=已取消/danger；wo 状态留 D5。
- **操作区按单据状态显隐**（服务端有最终校验，demo 超管全权限，按钮不做客户端权限点显隐——已与"无对应菜单页"现状对齐）：
  - 采购：draft → 确认（po.confirm）、取消（po.cancel）；confirmed → 逐行收货（po.receive：行内按钮 → FormDialog 填数量，预填剩余量 `qty - receivedQty`）；全部收满自动 completed。
  - 销售：draft → 确认、取消；confirmed → 发货（so.ship 同收货交互，逐行预填剩余 `qty - shippedQty`，库存不足回业务码提示）。
  - 生产：draft → 下达（mo.release，自动拆工单）；draft/released → 取消；in_production/completed 由 MES 推进（只读展示）。
- **行项目摘要列**：`A×100 + B×200` 形式拼接（超 2 行折行 + 等）。
- 时间列统一 `formatDateTime`（新增 `Admin/utils/format.ts`，本阶段唯一公共工具；金额/数量暂不格式化）。
- 不做分页（demo 数据量小），筛选只有状态一维。
- 各页 StatCard：采购=单据总数/草稿/已确认未收满/已取消；销售=单据总数/草稿/已确认未发满/已完成；生产=单据总数/生产中/已完成/累计报废数。

### 3.2 新建页通用骨架（采购/销售/生产三页同构）

- 顶部标题 + 表单卡片：采购=供应商（文本，必填）+ 行项目编辑器；销售=客户（文本）+ 行项目编辑器；生产=成品下拉（单产品单数量 D6）+ 数量（正整数）。
- **行项目编辑器**（采购/销售用）：物料下拉（字典来自 `query.list("materials")`，采购只列 `type==="raw"`，销售只列成品）+ 数量输入 + 添加/移除行；提交前 client 端校验（必填/数量>0/物料重复合并提示），服务端校验为最终防线（错误码 → `ERROR_MESSAGES` 文案直接展示在表单顶部）。
- 提交：busy 防重 → `*.create` 成功 → `router.push` 回对应列表页（列表 onMounted 自动刷新可见新单）；失败停留并展示文案。
- 取消（返回）= `router.back()`，无脏数据拦截（MVP）。

### 3.3 库存查询页（只读）

- 两个页内 Tab：**现存量**（默认）/ **库存流水**。
- 现存量：`query.list("inventoryItems")` 与 `"materials"` 前端按 materialCode 关联 → 列：物料编码/名称/类型/现存量/安全库存/缺口（低于安全库存整行标红，语义色硬编码）；StatCard=物料种数/总量/低预警数。
- 流水：`query.list("movements")` 按 at 倒序 → 列：时间/物料/方向（in/out 徽标）/数量/来源类型（po_receiving 等映射中文）/单据号；无分页。

## 4. 错误与加载约定

- 所有命令/查询失败：业务码 → `ERROR_MESSAGES[code]` 文案（服务端只回码，C14）；`StubTransportError`（401/500）→ `STATUS_MESSAGES`；展示位置：列表=工具条下方错误条，抽屉操作=抽屉体内，表单=表单顶部。
- 加载态：列表查询走 DataTable `loading`；命令提交 busy 防重（按钮 disabled）。
- 空态：DataTable `emptyText`（如"暂无单据，点击新建或重新登录生成演示数据"）。

## 5. 测试与验证

- 页面 spec（`tests/unit/.../ERP/` 镜像结构，4 个）：
  - List：mock apis 层（vi.mock 域 apis，绕开真实 WebCrypto 延迟）→ 断言渲染行数/状态徽标文案/筛选过滤/操作按钮按状态显隐/row-click 打开抽屉。
  - Create：表单校验拦截（空供应商/空行不发请求）→ 提交调用域 apis 参数组装正确 → 成功后路由跳转。
  - Inventory：Tab 切换、低安全库存行标红、流水方向徽标。
- controller 不单独建 spec（逻辑薄，页面 spec 经真实 controller 覆盖）。
- 终验：三门（vitest/type-check/eslint）+ `npm run dev` 浏览器全链路目视（登录 → 采购新建/确认/收货 → 销售新建/确认/发货 → 生产新建/下达 → 库存两 Tab，全程 ERP 蓝主题）。

## 6. 执行切分（评审通过后）

| 步 | 内容 | 交付 |
|---|---|---|
| 1 | `utils/format.ts` + Purchase 域全链路（apis/controller/model/List/Create/样式/spec） | `feat:`（模式定型步，最重） |
| 2 | Sales + Production 按定型模式复制实现 | `feat:` |
| 3 | Inventory 查询页 + 页面 spec 收尾 | `feat:` |
| 每步 | 三门验证 + 提交；最后浏览器全链路 | |

## 7. 评审决议记录（2026-12-01，用户裁决）

1. 收货/发货交互：行级 FormDialog 预填剩余量（方案作者定，用户授权）。
2. 新增 Toast 组件（Admin/components/Toast），新建/操作成功跳列表时提示；错误就地内联。
3. 列表做分页（每页 ≥10，数据少时单页）；筛选+表格+分页做成三组件（FilterBar/Pagination/DataTable 已有）+ 组合大组件 ListView（src/components/）供子模块页面直接使用。
4. 操作按钮加权限显隐：src/directives 自定义指令 v-perm，按当前用户权限字符串控制；Admin/utils 为子模块共享工具层（format.ts）。
