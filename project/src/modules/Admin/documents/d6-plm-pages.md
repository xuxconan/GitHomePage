# D6 PLM 页面实施方案

> 状态：已评审（2026-12-03，用户两项裁决落档见 §7）。冻结为本阶段实施依据；变更先改本文档再改码。
> 范围 = 菜单表已声明的 PLM 3 页（`PLM/modules/{Product,Eco}/views/`）。
> 服务端**零改动**：eco 六命令（create/submit/approve/release/reject/cancel）、错误码 6xxx、
> 权限点 `eco:*`/`bom:list`、query 资源 `ecos`/`boms` 在 D2 阶段已全量交付并有单测；
> 菜单表 PLM 分组（产品资料/BOM 版本、变更管理/变更列表+变更新建）与演示数据（ECO-0001 released → BOM-AB-v2）在 r8/C1 已预埋。

## 0. 评审决议对方案的修订（2026-12-03）

| # | 原方案待决点 | 决议 |
|---|---|---|
| 1 | 变更新建页行项目编辑器形态 | **载入现 BOM 为初始明细**：选中成品后自动预填该产品 active BOM 明细（深拷贝可改），页头基线对照显示"基于 BOM-xx-vN（当前生效）修改"；无 active BOM 显示警示文案但不阻断（服务端 submit 4004 兜底）——符合变更单真实工作流（基于现配方改），改一行即产生实质变更 |
| 2 | ECO 抽屉操作确认方式 | **混合式**：`eco.release`/`eco.cancel` 走 FormDialog 确认弹窗（release 弹窗预览将生成的新版本号，如"将生成 BOM-AB-v3 并替代 BOM-AB-v2"；cancel 提示草稿取消不可恢复）；`eco.submit`/`eco.approve`/`eco.reject` 同 ERP 审核流直接按钮（服务端守卫兜底） |

## 1. 已就绪能力（不新建，直接消费）

| 能力 | 现状 |
|---|---|
| 服务端命令 | `eco.create`（6001/6002 校验，draft 期 `baseBomId` 空串）/ `eco.submit`（active BOM 存在 4004 + 无实质变更 6003 + 落基线）/ `eco.approve`（基线漂移 6004）/ `eco.reject` / `eco.release`（生成 `BOM-<产品>-v<max+1>`、旧版置 superseded、回填 `newBomId`）/ `eco.cancel`——转移表 5 行 |
| 查询 | `query.list` 资源 `ecos` / `boms` / `materials` / `users`；`sort` 白名单 createdAt/approvedAt（Eco/BOM 均无 approvedAt，仅 createdAt 可服务端排序，D24） |
| 页面骨架 | ERP D4 / MES D5 定型模式：ListView 三件套 + StatCard + DetailDrawer + FormDialog + StatusBadge + Toast + v-perm + 域 MVC（apis/controller{index,model}/views） |
| 单据页样式 | `Admin/styles/page.scss` 共享骨架（`.doc-list` / `.doc-create`），颜色全走 `var(--color-*)`，随 `theme-plm` 紫（hsl 262）自动换肤 |
| 演示数据 | ECO-0001（AB：A×2+B×1，已 released，`newBomId`=BOM-AB-v2）；BOM 页开箱见 4 条（AA/AB/BB 三个 v1 + BOM-AB-v2 superseded 前 active→v2 接替） |

## 2. 领域差异点（决定 UI 与 ERP 审核流的分叉）

1. **无 `eco.update`/`eco.delete` 命令**：Create 页无 `query.id` 编辑模式；抽屉无编辑/删除按钮——draft 建错只能取消重开（ECO 单价低频，重开成本可接受）。
2. **Eco 无 `reviewedBy`/`approvedAt`/`deleted` 字段**：列表无审核人/审核时间列、无归档筛选（同 WO 口径）、软删除过滤对其无影响；`rejected`/`cancelled`/`released` 均为终态（转移表无出边）。
3. **`baseBomId` draft 期为空串**：列表/抽屉空串显示"—"；approve 的漂移守卫（6004）由服务端把守，UI 在 submitted 抽屉展示基线版本供人工核对。
4. **release 是 PLM 特有核心动作**（产生新 BOM 版本且不可逆）：确认弹窗预览 `NextBomIdOf(productCode)`（客户端从 boms 字典按 max(version)+1 推算，与服务端 release 同口径）。

## 3. MVC 接线约定（按域分治，与 ERP/MES 同构）

```
PLM/modules/Eco/                    # 变更域：列表 + 新建两页共用一个域 controller
  apis/index.ts          # eco.* 六命令 + query.list（ecos/materials/boms/users）封装
  controller/index.ts    # Controller（Inst 单例）：列表/新建编排 + 状态推进（lastSort 私有记账 + reload 保持排序，v1.2-r20 模式）
  controller/model.ts    # reactive 状态：ecos / 字典（materials/boms/users）/ 表单态
  views/List.vue         # 变更列表页
  views/Create.vue       # 变更新建页
  views/styles/index@default.scss
PLM/modules/Product/                # 产品资料域：BOM 只读页
  apis/index.ts          # query.list（boms/materials）
  controller/index.ts    # Controller（Inst 单例）
  controller/model.ts    # reactive 状态：boms / materials 字典
  views/BomList.vue      # BOM 版本页（只读）
  views/styles/index@default.scss
```

- 数据流严格 `views → controller → apis → transportStub → core`（C15）；域内自治、跨域只读引用走各自 apis（Eco 新建页成品/原料字典 = `query.list("materials")`，同 d4 §2 约定）。
- 列表刷新时机：进入页面（onMounted）+ 任一命令成功后整体重查（pull 同步，本地不手改行数据）。
- `@use` 路径：两域样式 `@use "../../../../../../styles/page.scss"`（views/styles/ 六层上跳至 Admin/styles，同 MES 实测路径）。

## 4. 页面设计

### 4.1 变更列表页（eco:list）

- **StatCard**：变更单总数 / 草稿（draft）/ 审批中（submitted）/ 已发布（released）。
- **筛选**：状态一维（全部/草稿/审批中/已批准/已驳回/已发布/已取消——ECO 无归档概念，无归档筛选）；**排序**：创建时间服务端排序（`sort-change` → 重查带 sort，D24 模式）。
- **列**：单号 / 产品 / 变更明细摘要（`A×2 + B×1` 形式，同 ERP 行项目摘要）/ 基线版本（baseBomId，draft 空串显示—）/ 新版本（newBomId，未发布显示—）/ 状态 / 创建人 / 创建时间（sortable）。
- **状态徽标**：draft=草稿/info、submitted=审批中/primary、approved=已批准/warning（待发布提醒）、released=已发布/success、rejected=已驳回/danger、cancelled=已取消/info。
- **抽屉**（row-click）：meta（产品/状态/创建人·时间/基线版本/新版本）+ 变更后明细小表（物料编码/名称/数量，materials 字典关联）+ 操作区（全部 `v-perm` + `controller.Acting` 统一禁点）：
  - draft → [提交审核]（eco.submit 直接按钮）+ [取消变更]（eco.cancel 确认弹窗：草稿取消不可恢复）
  - submitted → [批准]（eco.approve 直接）+ [驳回]（eco.reject 直接）
  - approved → [发布变更]（eco.release 确认弹窗：预览"将生成 BOM-xx-v(n+1) 并替代 BOM-xx-vn"）
  - 终态（rejected/cancelled/released）→ 无操作。
- **Toast 文案**：提交"变更单已提交审批，基线已锁定"；批准"变更单已批准"；驳回"变更单已驳回"；发布"已发布，新版本 BOM-xx-vN 已生效"（release 返回 `{ id, bomId }`）；取消"变更单已取消"。
- 工具条：[新建变更单] 按钮（v-perm `eco:create`）→ 路由跳 Create 页。

### 4.2 变更新建页（eco:create）

- `.doc-create` 骨架：**被变更成品下拉**（options = materials 中 `type === "finished"`；项文案 `AB · 成品 AB`）+ **基线对照行**（选中后显示"基于 BOM-AB-v2（当前生效）修改"；无 active BOM 显示警示"该产品暂无生效 BOM，提交审核将无法通过"，不阻断建草稿）+ **变更后明细行项目编辑器**（原料下拉 `type === "raw"` + 正整数数量 + 添加/移除行）+ **变更原因**（文本，可选）。
- **载入现 BOM（决议①）**：`PickCreateProduct(code)` → 行明细深拷贝该产品 active BOM lines（可增删改）；切换成品时重载明细并清空原因。
- 提交：busy 防重 → client 预检（成品必选/至少一行/行物料必选/数量正整数/同一物料合并为一行）→ `eco.create` 成功 → Toast `ECO-xxxx 创建成功（草稿）` + 跳回变更列表；失败就地展示错误文案（6001/6002 → ERROR_MESSAGES）。**无编辑模式**（领域无 eco.update）。
- 取消（返回）= `router.back()`，无脏数据拦截（MVP，同 ERP）。
- "与现 BOM 相同 → 6003"不做 client 预检（服务端 submit 守卫兜底，抽屉提交时报文案——create 期允许与现 BOM 相同的草稿存在，与领域一致）。

### 4.3 BOM 版本页（bom:list，只读）

- **StatCard**：BOM 总数 / 生效版本（active）/ 已替代版本（superseded）。
- **筛选**：状态一维（全部/生效/已替代）；**排序**：创建时间服务端排序。
- **列**：版本号（id）/ 产品 / 版本（version）/ 明细摘要 / 状态徽标（active=生效/success、superseded=已替代/info）/ 产生变更单（ecoId 或"—（种子版本）"）/ 创建时间（sortable）。
- **抽屉**（row-click，只读）：meta（产品/版本/状态/产生变更单/创建时间）+ 明细小表（物料编码/名称/单件用量）——无操作区（BOM 无独立命令，唯一变更入口是 ECO release，I7 生效后不可变）。

## 5. 错误与加载约定（沿 D4/D5）

- 失败：业务码 → `ERROR_MESSAGES[code]` 文案；展示位置：列表 = 工具条下方错误条，抽屉/弹窗操作 = 就地，表单 = 表单顶部。
- 加载态：查询走 ListView/DataTable `loading`；命令 busy 防重 + 域 `Acting` 统一禁点。
- 空态：ListView `empty-text`。

## 6. 测试与验证

- 页面 spec（`tests/unit/modules/Admin/PLM/` 镜像结构，2 个）：
  - `Eco.spec.ts`：List（渲染行数/徽标文案/筛选过滤/抽屉操作按状态显隐——draft 显提交+取消、submitted 显批准+驳回、approved 显发布、终态无按钮/发布弹窗预览版本号/取消弹窗文案）、Create（选成品载入 active BOM 明细预填/基线对照文案/校验拦截——空成品空行不发货请求/提交参数组装/成功跳转）。
  - `Product.spec.ts`：BomList（渲染行数/状态徽标/筛选/抽屉明细名称关联/种子版本显示）。
  - mock apis 层（vi.mock 域 apis，绕开真实 WebCrypto 延迟）；controller 不单独建 spec（D4/D5 惯例）；controller/model 模块级单例——beforeEach 重置表单态防跨用例泄漏。
- 终验：三门（vitest/type-check/eslint）+ `npm run dev` 浏览器全链路目视（登录 → PLM 紫主题 → BOM 版本页 4 条 → 变更新建选 AB 载入 BOM-AB-v2 明细 → 改数量提交 → 列表抽屉提交审核 → 批准 → 发布弹窗预览 v3 → 发布 → BOM 页见 v3 且 v2 已替代 → ERP 新建 AB 生产单审核下达 → MES 开工单领料按 v3（L3 联动））。

## 7. 执行切分（评审通过后）

| 步 | 内容 | 交付 |
|---|---|---|
| 0 | 本文档落档 + 架构文档变更记录登记 v1.2-r21 | `docs:` |
| 1 | Eco 域全链路（apis/controller/model/List/Create/样式） | `feat:`（模式定型步，最重） |
| 2 | Product/BomList 只读页 + 两域 spec 收尾 | `feat:` |
| 每步 | 三门验证 + 提交；最后浏览器全链路 | |

## 8. 评审决议记录（2026-12-03，用户裁决）

1. **变更新建页 = 载入现 BOM 为初始明细**（方案作者推荐案通过）：选中成品自动预填 active BOM 明细 + 基线对照文案；无 active BOM 警示不阻断。
2. **操作确认 = 混合式**：release/cancel 确认弹窗（release 预览新版本号），submit/approve/reject 直接按钮（同 ERP 审核流）。

## 9. 修订决议（2026-12-03 第二轮，用户实测指正，领域 v2.3 / 架构 v1.2-r22）

3. **create 预检推翻原案**：§4.2 原文"『与现 BOM 相同 → 6003』不做 client 预检"废止——服务端 `eco.create` 即拦 6003（D31），客户端 ValidateForm 同步预检（文案一致，服务端为最终防线）。
4. **已失效 UI（D30）**：Eco 状态增 `obsolete`（已失效/info）——STATUS_META、筛选项各加一条；终态无操作（操作区 v-if 链自然落入）；同基线竞争单在他单批准/发布时被服务端自动置入，列表重查即见。
5. **release I6 修复**（服务端缺陷，非 UI 议题）：替代对象由 `baseBomId` 改为当前 active 版本 + 漂移防御守卫——发布弹窗的 `NextBomIdOf` 预览口径不变（max(version)+1 与服务端同式）。
