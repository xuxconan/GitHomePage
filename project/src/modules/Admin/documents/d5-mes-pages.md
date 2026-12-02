# D5 MES 页面实施方案

> 状态：已评审（2026-12-02，用户四项裁决落档见 §7）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = 菜单表已声明的 MES 3 页 + 新增"工单新建"页（`MES/modules/{Workorder,Equipment}/views/`）。
> 服务端**零改动**：wo/eq 命令、错误码 5xxx、权限点 `wo:*`/`eq:*`、query 资源在 D2/D4 阶段已全量交付并有单测。

## 0. 评审决议对方案的修订（2026-12-02）

| # | 原方案 | 决议 |
|---|---|---|
| 1 | wo.create 入口 = 列表页内 FormDialog | **独立 Create 页**：菜单表 MES/工单管理组新增"工单新建"页（`mes/workorder/create` → `MES/modules/Workorder/views/Create.vue`），页面访问点复用接口操作点 `wo:create`（与 ERP"采购单新建"页用 `po:create` 同例，权限清单 56 项不变）；架构文档变更记录登记为 v1.2-r15 |
| 2 | 工单执行页形态待拍板 | **左列表 + 右面板工作台**：左侧活动工单清单，右侧执行面板（需料对照 + 领料→开工→报工操作链）；与列表页分工 = 列表看板 + 取消，执行 = 推进操作 |
| 3 | 设备状态页形态待拍板 | **ListView 表格**（与 ERP 列表同构）：状态徽标列 + 当前工单列 + 维护/恢复操作列 |
| 4 | ERP/styles/page.scss 复用方式待查 | **上移 `Admin/styles/page.scss` 共享**，ERP 六域样式 `@use` 路径同步改一行；核查结论：page.scss 零主题色硬编码（全部 `var(--color-*)`，仅语义色 danger `#d06666` 与按钮白 `#fff` 为约定允许项）——主题色定义本就不在该文件，MES 页面随 `theme-mes` CSS 变量级联自动换色，无需提取动作 |

## 1. 已就绪能力（不新建，直接消费）

| 能力 | 现状 |
|---|---|
| 服务端命令 | `wo.create/pick/start/report/cancel`、`eq.maintain/resume` 全量（D2）：配额守卫 5003、领料库存守卫 5006、报工守恒 5005、设备自动分配 5004/D8；`eq.occupy/release` 为引擎内部事件不经 dispatch |
| 查询 | `query.list` 资源 `workOrders / productionOrders / boms / inventoryItems / equipments / users`；`sort` 白名单 createdAt/approvedAt（WO 无 approvedAt，仅 createdAt 可排序） |
| 页面骨架 | ERP D4 定型模式：ListView 三件套 + StatCard + DetailDrawer + FormDialog + StatusBadge + Toast + v-perm + 域 MVC（apis/controller{index,model}/views） |
| 单据页样式 | `Admin/styles/page.scss`（本步从 ERP/styles 上移）：`.doc-list` / `.doc-create` 骨架，主题色全走 `var(--color-*)` |
| 演示数据 | WO-0001/0002（均 completed）、3 台设备 idle；演示推进全流程 = ERP 新建 MO → 审核 → 下达（L1）→ MES 开工单推进（L2/L5） |

## 2. MVC 接线约定（按域分治，与 ERP 同构）

```
MES/modules/Workorder/               # 三页共用一个域 controller（同 ERP List/Create 共用域 controller）
  apis/index.ts          # wo.* 命令 + query.list 封装（workOrders/productionOrders/boms/inventoryItems/users）
  controller/index.ts    # Controller（Inst 单例）：列表/新建/执行三页共享状态编排，命令后整体重查
  controller/model.ts    # reactive 状态：工单列表 / MO/BOM/库存字典 / 执行页选中工单 / 表单态
  views/List.vue         # 工单列表页
  views/Create.vue       # 工单新建页（本次新增路由）
  views/Execute.vue      # 工单执行页（工作台）
  views/styles/index@default.scss
MES/modules/Equipment/
  apis/index.ts          # eq.maintain/resume + query.list("equipments")
  controller/index.ts    # Controller（Inst 单例）
  controller/model.ts    # reactive 状态：设备列表 / 加载态
  views/List.vue         # 设备状态页
  views/styles/index@default.scss
```

- 数据流严格 `views → controller → apis → transportStub → core`（C15）；域内自治、跨域不互触。
- 需料对照的"现库存"= `query.list("inventoryItems")`；配额缺口 = `MO.qty + MO.scrappedQty − Σ有效工单.qty`（有效 = 非 cancelled，领域文档 §2.6）——客户端从既有查询数据计算，不加接口。
- 列表刷新时机：进入页面（onMounted）+ 任一命令成功后整体重查（pull 同步，本地不手改行数据）。
- `@use` 路径：MES 两域样式 `@use "../../../../styles/page.scss"`（Admin/styles 上移后的新家）。

## 3. 页面设计

### 3.1 工单列表页（wo:list）

- **StatCard**：工单总数 / 活动工单（created+picked+in_progress）/ 已完成 / 已取消。
- **筛选**：状态一维（全部/待领料/已领料/加工中/已完成/已已取消——WO 无归档概念，无归档筛选）；**排序**：创建时间服务端排序（`sort-change` → 重查带 sort，D24 模式）。
- **列**：单号 / 成品 / 批量 / 合格数 / 报废数 / 设备（equipmentId 或 —）/ 状态 / 创建人 / 创建时间（sortable）。
- **状态徽标**：created=待领料/info、picked=已领料/primary、in_progress=加工中/warning、completed=已完成/success、cancelled=已取消/danger。
- **抽屉**（row-click）：全字段 + BOM 快照号（bomId，D1 可追溯）+ pickedQty 领料占用小表 + 操作区：
  - created/picked/in_progress → [取消工单]（wo.cancel：全额退料 + 释放设备，D3；v-perm `wo:cancel`）
  - completed/cancelled → 无操作（终态，I12）。
- 工具条：[新建工单] 按钮（v-perm `wo:create`）→ 路由跳 Create 页。

### 3.2 工单新建页（wo:create，新增路由）

- `.doc-create` 骨架：**MO 下拉**（options = productionOrders 中 status ∈ released/in_production；项文案 `MO-0003 · AB × 剩余配额 2`）+ **批量数量**（number，预填 = 剩余配额；校验正整数且 ≤ 配额，服务端 5003 兜底）。
- 提交：busy 防重 → `wo.create` 成功 → Toast + 跳回工单列表（onMounted 自动刷新可见新单）；失败就地展示错误文案（5001/5002/5003/5008 → ERROR_MESSAGES）。
- 取消 = `router.back()`，无脏数据拦截（MVP，同 ERP）。

### 3.3 工单执行页（wo:execute，工作台）

```
┌ StatCard：活动工单 │ 加工中 │ 空闲设备 │ 维护中 ────────────┐
├──────────────────┬──────────────────────────────┤
│ 活动工单清单        │ WO-0003 · AA×10 · 已领料              │
│ （created/picked/  │ 所属 MO-0003 · BOM 快照 BOM-AA-v1     │
│  in_progress，     │ ┌ 需料对照（BOM 明细 × 批量）────┐    │
│  状态优先 + 时间）   │ │ 物料 │ 需料 │ 已领 │ 现库存 │判定│    │
│ 点击选中（高亮）     │ │ A    │ 20  │  0  │  80   │ ✓ │    │
│ 空态：暂无活动工单， │ └───────────────────────────┘    │
│ 请先在工单列表新建   │ 占用设备：—（开工后自动分配，D8）      │
│                   │ [领料] [开工(灰)] [报工(灰)] [取消]    │
└──────────────────┴──────────────────────────────┘
```

- 左列表用轻量清单（非分页表格，活动工单数量少）；右侧面板未选中时占位提示。
- **需料对照表**：需料 = BOM 明细 × 批量（按 WO.bomId 快照，D1）；现库存 = inventoryItems 关联；不足整行标红（语义色，服务端 5006 兜底）。
- **操作区按状态**（全部 v-perm 对应权限点）：
  - created → [领料]（wo.pick 一键全量领料；无参数）+ [取消]
  - picked → [开工]（wo.start 自动分配 id 最小空闲设备；无空闲回 5004）+ [取消]
  - in_progress → [报工]（FormDialog）+ [取消]
- **报工 FormDialog**：合格数/报废数两输入；合格数改动自动补报废数 = 批量 − 合格数（可再手改）；实时校验 `合格 ≥ 0、报废 ≥ 0、合格 + 报废 = 批量`（5005）；预填 合格 = 批量 / 报废 = 0。提交成功 Toast（成品已入库）+ 整体重查——L2 联动（MO 累计落账/自动转移、设备释放）服务端同一事务内完成，重查即见。
- 命令成功后同步右面板选中工单为最新快照（同 ERP 抽屉 syncCurrent 模式）。

### 3.4 设备状态页（eq:list）

- **StatCard**：设备总数 / 空闲 / 加工中 / 维护中。
- **筛选**：状态一维（全部/空闲/加工中/维护中）。
- **列**：设备 / 名称 / 状态（徽标：idle=空闲/success、occupied=加工中/primary、maintenance=维护中/warning）/ 当前工单（workOrderId 或 —，I9 双向引用展示）/ 操作。
- **操作列**（cell 插槽）：idle → [维护]（eq.maintain，v-perm `eq:maintain`）；maintenance → [恢复]（eq.resume，v-perm `eq:resume`）；occupied → —（维护非法，转移表 1002 拦截：须先完成/取消工单）。

## 4. 错误与加载约定（沿 D4）

- 失败：业务码 → `ERROR_MESSAGES[code]` 文案；展示位置：列表 = 工具条下方错误条，工作台/抽屉操作 = 就地，表单 = 表单顶部。
- 加载态：查询走 ListView/DataTable `loading`；命令 busy 防重 + 域 `Acting` 统一禁点（v1.2-r13 验收模式）。
- 空态：ListView `empty-text`。

## 5. 测试与验证

- 页面 spec（`tests/unit/modules/Admin/MES/` 镜像结构，2 个）：
  - `Workorder.spec.ts`：List（渲染行数/徽标/筛选/抽屉取消操作）、Create（MO 下拉仅 released/in_production、配额预填、校验拦截、提交参数组装、成功跳转）、Execute（左清单选中/需料对照充足与不足标色/按状态操作显隐/报工弹窗联动校验与提交参数）。
  - `Equipment.spec.ts`：渲染行数/状态徽标/当前工单列/维护恢复按钮按状态与权限显隐。
  - mock apis 层（vi.mock 域 apis，绕开真实 WebCrypto 延迟）；controller 不单独建 spec（同 D4 惯例）。
- 终验：三门（vitest/type-check/eslint）+ `npm run dev` 浏览器全链路目视（ERP 新建 MO → 审核 → 下达 → MES 新建工单 → 领料 → 开工 → 报工 → ERP MO 自动 completed → 设备页维护/恢复，全程 MES 橙主题）。

## 6. 执行切分（评审通过后）

| 步 | 内容 | 交付 |
|---|---|---|
| 0 | 本文档落档 + 架构文档变更记录登记 v1.2-r15（菜单表加工单新建页） | `docs:` |
| 1 | page.scss 上移 Admin/styles + ERP 六域 @use 路径更新 + menus.ts 加页 + Workorder 域 List/Create 全链路（apis/controller/model/两页/样式/spec） | `feat:`（模式定型步，最重） |
| 2 | Execute 工作台页 + spec 扩展 | `feat:` |
| 3 | Equipment 域全链路 + spec 收尾 | `feat:` |
| 每步 | 三门验证 + 提交；最后浏览器全链路 | |

## 7. 评审决议记录（2026-12-02，用户裁决）

1. **wo.create 入口 = 独立 Create 页**：菜单表新增"工单新建"页（路由 `mes/workorder/create`，组件 `MES/modules/Workorder/views/Create.vue`），页面访问点复用 `wo:create`（56 项不变）；架构文档登记 v1.2-r15。
2. **执行页 = 左列表 + 右面板工作台**（方案作者原案通过）。
3. **设备页 = ListView 表格**（同构优先于看板感）。
4. **page.scss 上移 Admin/styles 共享**；主题色核查结论：文件内零主题色定义（全部 `var(--color-*)` 消费），无提取动作，上移即共享——用户关切"主题色随系统切换"由既有 `theme-<sysPath>` CSS 变量级联机制天然满足。
