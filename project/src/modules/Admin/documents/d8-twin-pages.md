# D8 数字孪生大屏实施方案(Three.js 关注梯度)

> 状态:已评审(2026-12-13,用户裁决见 §0)。冻结为本阶段实施依据;变更先改本文档再改码。
> 范围 = DTWIN 系统的数字孪生大屏页(`DTWIN/modules/Screen/`)+ 双系统菜单登记(DTWIN / GIS)。
> GIS 物流地图本阶段仅登记菜单与占位页,正式设计另立文档(d9)。
> 服务端(Server/core)**零变更**:孪生是纯客户端展示层,数据全部经既有 `query.list` 消费;领域规则仍以 domain-state-machine.md 为准,本文档只回答大屏怎么做。
> 定位(既有裁决,见 twin-gis 蓝图):**Three.js 能力展示大屏**——简单几何体代替美术素材,重点实现"关注梯度"交互与配置驱动的模型/代码解耦。

## 0. 评审决议(2026-12-12~13,用户裁决)

| # | 议题 | 决议 |
|---|---|---|
| 1 | 配置定位 | 配置文件是**模型与代码的唯一粘合点**:只声明"关注语义"(节点名/视角/回调/子级名单),**不描述几何**(无 id、无 shape 字段)。模型本体由 assets/prefabs 模型文件提供 |
| 2 | 节点标识 | 配置的 `name` = **场景树节点名**(查找键);不用它显示中文名——中文展示名在回调里作为参数传给方法处理(如 Toast/consoleLog) |
| 3 | 节点查找 | 在**父节点(当前关注节点)的场景子树**中**广度优先**搜索 name,可以不是直属子节点;**匹配到立即返回(重名取 BFS 首个)**;未命中 → 该配置项失效并 `console.error` 输出错误,不中断大屏 |
| 4 | 高亮方式 | hover 高亮 = **外轮廓发光 shader**(首期实现:背面壳膨胀描边——克隆几何 + BackSide + 纯色发光 ShaderMaterial,无需后处理管线;备选升级 OutlinePass+Bloom,见 §9) |
| 5 | 资产目录 | 域内建 `assets/`:**`assets/prefabs/`** 放模型文件(glb/gltf/json 等 Three.js 可识别格式);**`assets/setting/`** 放关注梯度配置文件(json) |
| 6 | 动态加载 | 配置节点新增 **`init_func`** 字段,语法与 hover_callback/click_callback 一致;**在执行其他配置操作(相机缓动、展开切换)之前先执行并等待其完成**,期间显示 Loading。用途:园区/建筑/楼层/车间随园区一次性加载(无需 init_func);设备/材料需读服务端数据动态加载(配置 init_func 调 controller 加载方法,异步) |
| 7 | 菜单可见性 | 数字孪生与 GIS **所有角色可见**:8 个非超管种子角色各追加两个系统的权限子树 |
| 8 | 系统缩写 | 数字孪生缩写 **DTWIN**(菜单/目录/路由/入口均用之);GIS 不变 |
| 9 | 命名 | 除用户修正项外,配置字段沿方案命名:focus / camera(position/distance/angle)/ children / hover_callback / click_callback / init_func / binding |
| 10 | 动画映射 | occupied=履带方块循环、maintenance=黄色慢闪、idle=基色静止;**预期目视后可能调整**,实现时保持映射集中可改 |
| 11 | three 依赖 | 引入 `three` + `@types/three`(纯 JS,无原生二进制);three chunk 不参与 IE 降级目标,接受 legacy 告警 |

## 1. 菜单、权限与入口

### 1.1 权限点(permissions.ts CATALOG_ROWS 追加,6 个)

| code | name | parent | kind | 说明 |
|---|---|---|---|---|
| `menu:dtwin` | 数字孪生系统 | null | menu | 系统点,dependsOn `["dtwin:view"]` |
| `menu:dtwin-screen` | 数字孪生 | menu:dtwin | menu | 组点,dependsOn `["dtwin:view"]` |
| `dtwin:view` | 数字孪生大屏 | menu:dtwin-screen | page | 页面点 |
| `menu:gis` | GIS 物流系统 | null | menu | 系统点,dependsOn `["gis:view"]` |
| `menu:gis-map` | 物流展示 | menu:gis | menu | 组点,dependsOn `["gis:view"]` |
| `gis:view` | 物流地图 | menu:gis-map | page | 页面点 |

均非管理类、非超管专属;无新增命令,**COMMAND_PERMISSION 不动**。

### 1.2 菜单树(menus.ts MENU_TREE 追加两个顶层系统)

```
DTWIN · 数字孪生 (menu:dtwin)
└── 数字孪生 (menu:dtwin-screen)
    └── 数字孪生大屏 (dtwin:view)
        route: { path: "dtwin/screen", name: "dtwin-screen", component: "DTWIN/modules/Screen/views/Screen.vue" }, isPage: true
GIS · 物流展示 (menu:gis)
└── 物流展示 (menu:gis-map)
    └── 物流地图 (gis:view)
        route: { path: "gis/map", name: "gis-map", component: "GIS/modules/Map/views/Map.vue" }, isPage: true
```

三层结构与 ModuleLayout 的"系统→域组→页面"渲染约定一致,布局组件零改动;registry 按 sysPath(`dtwin` / `gis`)注册布局路由,NavBar 面包屑/返回沿 isPage 语义自动工作。

### 1.3 壳页入口(views/index.vue ALL_ENTRIES 追加)

```ts
{ label: "DTWIN", desc: "数字孪生", to: "/admin/dtwin", permission: "menu:dtwin" },
{ label: "GIS",   desc: "物流展示", to: "/admin/gis",   permission: "menu:gis" },
```

### 1.4 种子角色加码(全员可见,seed.ts)

8 个非超管角色(role-ops-manager / role-erp-admin / role-mes-admin / role-plm-admin / role-workshop-supervisor / role-erp-clerk / role-mes-operator / role-plm-engineer)权限数组各追加 `...subtreeOf("menu:dtwin"), ...subtreeOf("menu:gis")`。超管经 `["*"]` 通配天然可见。
**测试波及面**:种子变更可能波及 seed/permissions/HRM 相关断言(权限清单/数量),跑红后按"种子变更→断言同步"正当修复。

### 1.5 占位页

- `GIS/modules/Map/views/Map.vue`:极简占位(系统名 + "GIS 物流地图建设中"),保留至 GIS 立项(d9)替换。
- `DTWIN/modules/Screen/views/Screen.vue`:步骤②起被真 3D 大屏替换,步骤①先以同款占位保证菜单可点。
- 注意:此前已裁决删除 `.page-stub` 类,占位样式写各自 `views/styles/index@default.scss`,不复用已删类。

## 2. 目录结构

```
DTWIN/modules/Screen/
├── apis/index.ts                  # query.list 拉 equipments / workOrders / materials(复用既有资源)
├── controller/
│   ├── index.ts                   # TwinController(Inst 单例):配置装载、关注编排、回调注册表、轮询、Reset()
│   └── model.ts                   # reactive:配置树、关注栈、hoverId、状态快照、Loading/Error
├── assets/
│   ├── prefabs/                   # 模型文件(three 可识别:factory.json / *.glb / *.gltf)
│   └── setting/
│       └── factory.json           # 关注梯度配置(§3)
├── views/
│   ├── Screen.vue                 # 大屏页:canvas 容器 + 顶部返回/面包屑(name 链) + 角落刷新 + Loading 遮罩 + WebGL 降级提示
│   └── styles/index@default.scss  # 域私有样式(用户既有风格,不内联 SFC)
└── engine/                        # 3D 引擎:纯 TS,不 import vue/pinia/vue-router(可 vitest 裸测)
    ├── types.ts                   # TwinConfig 节点结构 + parseConfig 校验(纯函数)
    ├── scene-locator.ts           # BFS 节点查找(§3.3):匹配即返回、未命中报错失效
    ├── focus.ts                   # 关注状态机:路径栈、下钻/回退编排、三态可见性集合计算(纯逻辑)
    ├── camera-rig.ts              # 相机滑轨:缓动 tween + distance.min/max + angle.polar/azimuth 限制(基于 OrbitControls)
    ├── picker.ts                  # raycast 拾取:hover/click → 命中节点(ghost 不参与拾取)
    ├── highlight.ts               # 外轮廓发光:背面壳膨胀描边 shader(克隆几何 + BackSide + ShaderMaterial)
    ├── callback-expr.ts           # 回调表达式:词法 + 递归下降 parser + executor(§4)
    ├── bindings.ts                # binding(设备状态)→ 材质/动画决策映射(集中、可改)
    ├── animator.ts                # 状态驱动动画:履带方块循环、维护慢闪(§6)
    ├── loader.ts                  # prefab 装载:按扩展名分发 GLTFLoader / ObjectLoader,loadAsync + 幂等缓存
    └── world.ts                   # 引擎装配:renderer/scene/灯光/背景地面/渲染循环 + 上述模块接线(唯一有状态单例;WebGL 不可用时降级)
project/scripts/gen-twin-prefabs.mjs # 演示 prefab 生成脚本(node + three,产出 ObjectLoader JSON 简单几何组合)
tests/unit/modules/Admin/DTWIN/*.spec.ts
```

引擎经接口与 controller 解耦:world/focus 接受 `getCallback(name)` 注册表与配置,不 import controller(依赖倒置,回调注册表由 controller 注入)。

## 3. 关注梯度配置(assets/setting/*.json)

### 3.1 节点结构

```jsonc
// 根节点(厂区):无 name(最上层不需要名称)
{
  "focus": { "x": 0, "y": 0, "z": 0 },             // 关注中心坐标(缺省 → 节点世界包围盒中心)
  "camera": {
    "position": { "x": 90, "y": 60, "z": 90 },     // 关注后相机初始位置(缺省 → 包围盒中心按半径自动退距)
    "distance": { "min": 30, "max": 200 },         // 滑轨远近限制(缺省 → 继承父节点)
    "angle": { "polar": [0.15, 1.45], "azimuth": [-3.14159, 3.14159] }  // 角度限制(弧度,缺省 → 继承父节点)
  },
  "init_func": "loadFactory()",                    // 可选:进入前等待执行(根节点 = 页面初始化时)
  "children": [
    {
      "name": "Building_A",                        // 场景树节点名 = 查找键(与 prefab 内节点命名一致)
      "focus": { "x": -30, "y": 4, "z": 0 },       // 相对父节点局部坐标系;引擎换算世界坐标
      "camera": { "position": { "x": -30, "y": 26, "z": 34 }, "distance": { "min": 10, "max": 80 }, "angle": { "polar": [0.2, 1.4], "azimuth": [-1.2, 1.2] } },
      "hover_callback": "consoleLog(\"hover Building_A\")",       // 可选
      "click_callback": "consoleLog(\"enter Building_A\")|refreshStatus()",  // 可选
      "init_func": null,                            // 建筑/楼层/车间随园区加载,无需 init_func
      "binding": null,                              // 可选:{ "resource": "equipments", "id": "EQ-001" }(§6)
      "children": [ { "name": "Floor_1", "camera": { ... }, "children": [ ... ] } ]
    }
  ]
}
```

字段语义对照用户需求:关注模型名称 = `name`(最上层无)、关注中心坐标 = `focus`、关注后相机初始位置 = `camera.position`、滑轨远近限制 = `camera.distance`、滑轨角度限制 = `camera.angle`(极角 polar + 方位角 azimuth 弧度区间)、下级关注模型列表 = `children`(递归同构)、hover/click 回调 = `hover_callback` / `click_callback`、动态加载前置 = `init_func`。

### 3.2 坐标与缺省规则

- 配置坐标统一为**节点自身局部坐标系**(经自身 localToWorld 换算世界坐标;v1.1 实施修订:原方案为"相对父节点",改自身系后**模型挪位配置零改动**,更符合配置驱动;根节点局部 = 世界)。
- `focus` 缺省 → 该节点世界包围盒中心;`camera.position` 缺省 → 包围盒中心沿默认对角方向按包围盒半径退距;`distance`/`angle` 缺省 → 继承父节点同字段。
- `angle`/`distance` 区间接受 `[min,max]` 数组或 `{min,max}` 对象两种形态(parseConfig 归一化为对象——未归一化会使滑轨取 `.min` 得 undefined,经 clamp 产生 NaN 永久污染相机,实施期缺陷③)。
- 配置解析(parseConfig)校验结构并产出归一化配置(表达式字符串留到执行期解析),坏结构 → console.error + 该项失效,不中断大屏。

### 3.3 节点查找(决议 #3)

配置树是"关注梯度"逻辑树,模型文件场景树是物理树,两者仅靠 `name` 连接:
- 定位 `children` 名单中的 name 时,在**当前关注节点的场景子树**中**广度优先**搜索(从其直接子级逐层入队),**首个 name 匹配立即返回**(即使存在重名);
- 未命中 → `console.error("[DTWIN] 未找到节点: <name>")`,该配置项**失效**(不进可关注名单、不可点击),大屏继续运行;
- 进入节点时一次性解析其 children 名单并缓存(关注期间复用,返回时释放)。

## 4. 回调表达式(决议 #6,§0)

### 4.1 文法(递归下降)

```
expr  := chain ("|" chain)*                       // | 最低优先级:各链并行启动
chain := unit ("&" unit)*                         // & :链内顺序执行,上一个完成才下一个
unit  := call | "(" expr ")"                      // 括号组作为一个执行步:组内并行,全部完成该步才算完成
call  := ident "(" [ literal ("," literal)* ] ")" // ident = [A-Za-z_$][\w$]*
literal := "string" | number | true | false | null
```

- 示例 `foo1("string1", 2)|foo2()&(foo3()|foo4())|foo5()` 解析为 `parallel[ chain[foo1], chain[foo2, group(parallel[foo3,foo4])], chain[foo5] ]` → foo1/foo2/foo5 同时启动,foo2 完成后并行执行 foo3、foo4(与用户语义一致;语法为扩展预留,当前配置只用简单形式)。
- 解析错误(括号不平、非法 token 等)→ console.error + 整条表达式失效,不中断大屏。

### 4.2 执行语义

- 方法名在 **controller 回调注册表** `Record<方法名, (...args) => void | Promise>` 查找;查不到 → `console.warn` 跳过该 call;执行抛错 → console.error,不中断兄弟分支。
- 方法返回 Promise 则 await(顺序链与括号组因此成立);同步返回值忽略。
- **init_func 时点**:进入节点(focus 下钻)时序 = ① 执行 init_func(若配置)并 await 完成,期间 Loading 遮罩 → ② 相机缓动 + 展开/半透明切换 → ③ click_callback(并行,不阻塞)。根节点 init_func 在页面初始化构建场景前执行。加载失败 → 解除 Loading、console.error、**中止本次下钻**(层级保持不变)。

### 4.3 首期注册表(controller 方法)

| 方法 | 签名 | 用途 |
|---|---|---|
| `consoleLog` | `(...args: unknown[])` | 测试输出控制台(用户指定先写这个) |
| `loadFactory` | `() => Promise` | 园区 prefab 装载(根 init_func);幂等,已载直接 resolve |
| `loadEquipments` | `() => Promise` | 读服务端 equipments → 按 prefab 实例化设备节点(设备级 init_func) |
| `loadMaterials` | `() => Promise` | 同上,材料节点(材料级 init_func,备选) |
| `refreshStatus` | `() => Promise` | 立即拉取状态快照并驱动 bindings/animator |

## 5. 关注梯度状态机与可见性三态

### 5.1 状态机

- `关注栈 pathStack`(root 起):**focus(name)** — 目标必须是当前关注节点 children 名单中解析成功的项;入栈 →(§4.2 时序)。**back()** — 出栈 → 相机缓动回父节点视角 → 下级隐藏、ghost 恢复。栈深 1(root)时返回按钮置灰、右键无效。
- 触发:点击模型(可关注判定)下钻;**右键 contextmenu(preventDefault)= back()**;顶部"返回上级"按钮 = back()。
- **可关注判定**:hover/click 命中的场景节点 ∈ 当前关注节点 children 名单解析结果(BFS 缓存);名单外节点不响应(不高亮、点击无效)。

### 5.2 可见性三态(任一时刻,场景中每个节点居其一;v1.1 定稿为字面语义)

| 态 | 范围 | 表现 |
|---|---|---|
| **normal** | 当前关注节点的下级模型(栈顶展开集)及其子树 + 容器链(链上跳过关注栈对象) | 正常材质,可 hover/click |
| **ghost** | **其余一切**(已进入内部时全场兜底):被注视对象自身的壳、兄弟分支、道路装饰等 | 半透明(不透明度 ~0.18);**不参与拾取** |
| **hidden** | 展开集各自的下一级名单命中对象(下下级内容)及其子树 | `visible = false`(不渲染) |

- 覆盖优先级:hidden > normal > ghost。
- 初始(root 不兜底):建筑们 normal(壳/楼板随行),楼层以下 hidden,厂区装饰默认正常——"第一层只展示建筑模型,其他都隐藏" ✓
- 下钻建筑 A:楼层们 normal;A 壳、兄弟建筑、道路 ghost;车间 hidden——"除下级模型外其他都半透明化" ✓(注视对象自身壳也 ghost,用户语义字面执行)
- 进入车间:设备 normal(动态名单),楼板/壳/兄弟 ghost。
- **背景由引擎提供**(`__` 前缀:地面网格/灯光/雾),不属于配置树,三态永不作用。
- 三态集合计算是纯函数(focus.ts),单测断言集合划分;恢复规则:back() 后按新栈顶重算三态。

## 6. 数据联动与动画(决议 #10)

### 6.1 binding 与动态名单注册

### 6.1 binding 与动态名单注册

> **loadEmployees 数据源（2026-12-16 用户裁决）**：暂用账户数据——新增查询资源 `employees`（权限点 `employee:list`，独立于 `user:list`，架构 r30），目前只返回**未删除账户**的 `{ id, displayName }`（雇员 = 在职账户，不做管理范围过滤——宿舍展示公司全员）；**将来会有真正的雇员实体，接口与权限随迁**。注意：该权限点当前无人持有（超管通配除外）——普通角色点宿舍时 loadEmployees 无权限报错 → click 守卫"报错停止不进层"，正好演示越权防护。

- 配置节点可选 `"binding": { "resource": "equipments", "id": "EQ-001" }`;**缺省规则**:节点 name 直接作为 equipments 的数据 id 匹配(名字即数据 id,如设备节点 name = "EQ-001")。
- **动态名单注册**(v1.1 实施定稿):设备/材料不入静态配置——装载方法(LoadEquipments/LoadMaterials)读服务端快照实例化后,把动态生成的节点配置(含 binding 与下级 init_func)**运行期注册到父配置节点**(`dynamicChildren: Map<配置节点, 子配置[]>`);resolveEntries 消费"静态 children + 动态名单",BFS/位姿推导对动态节点一视同仁——**动态节点零配置即可关注**(视角全缺省推导)。
- 演示映射(后续换真映射只动 controller 的 EQUIPMENT_SLOTS):EQ-001→A_WS_1、EQ-002→A_WS_2、EQ-003→B_WS_1;每台设备旁挂一箱原料(材料配置由 loadMaterials 注册到设备配置)。
- 加载时机经配置声明(决议 6):车间配置 `init_func="loadEquipments()"`、设备配置 `init_func="loadMaterials()"`(动态生成时写入),均幂等。
- 快照来源:`apis/index.ts` 经 `query.list` 拉 `equipments` / `materials`;装载即同步一次 + **10s 轮询** + 大屏右上手动刷新按钮;离开页面清 timer 与场景态(重进重载);`Reset()`(r26 清理链)清空快照与关注栈。

### 6.2 状态 → 表现映射(bindings.ts 集中定义,预期目视后调整)

| 设备状态 | 材质/动画 |
|---|---|
| `idle` | 基色(灰蓝),静止 |
| `occupied` | 工作色(青绿);**履带动画**:设备子树中 name 含 "belt"(大小写不敏感)的 Mesh 上生成 N 个小方块沿带循环移动;无 belt 节点则整体缓慢升降脉动 |
| `maintenance` | 黄色慢闪(自发光正弦调制) |

- 工单进度柱(`completedQty/qty`)列为备选项,首期不做。
- 状态变化 → animator 增删动画、highlight/材质换色;在 ERP/MES 页面改状态 → 下轮轮询(或手动刷新)后大屏随之变化。

## 7. 渲染与交互实现要点

- **world.ts**:`WebGLRenderer`(antialias)+ `PerspectiveCamera` + 环境光/平行光 + 引擎背景地面(网格)+ 雾;`requestAnimationFrame` 渲染循环;`OrbitControls` 承载滑轨限制,camera-rig 在其上做**缓动 tween**(关注切换/返回时禁用用户输入,缓动完成恢复)。
- **highlight.ts**:克隆命中节点几何 → 放大 ~1.05 倍 + `BackSide` + 纯色发光 `ShaderMaterial`(轮廓色可配,默认青色)→ 挂原节点同位置;hover 进入挂/移除卸;ghost 不拾取。
- **loader.ts**:按扩展名分发——`.glb`/`.gltf` → GLTFLoader,`.json` → ObjectLoader;vite `?url` import 取资产 URL;`loadAsync` + 幂等缓存(name → 已载根)。
- **prefab 结构约定**:每次 load* 装载的 prefab 根挂到引擎场景的实例容器 Group 下;配置树的 BFS 查找作用于"引擎场景 = 背景 + 全部已载实例"的合并树。
- **演示资产**:`project/scripts/gen-twin-prefabs.mjs`(node + three)生成 ObjectLoader JSON 的简单几何组合(厂房=box+屋顶、楼层=叠层 box、车间=隔间、设备=box+cylinder+传送带细长 box、材料=小方块组),一次生成入库;后续替换美术资产(glB)时配置与代码零改动。
- **WebGL 降级**:renderer 创建失败(无 WebGL 环境,如 jsdom)→ world 返回不可用标记,Screen.vue 显示降级提示,不白屏(单测环境安全)。

## 8. 测试规划

| spec | 覆盖 |
|---|---|
| `callback-expr.spec` | 文法解析(优先级/\|&/括号组/字面量/转义/错误容忍)、执行语义(顺序:受控 Promise 断言 foo2 完成后 foo3/4 才启动;并行:同时启动;注册表缺失跳过) |
| `focus.spec` | 状态机(root 起步/下钻/回退/栈底返回无效/非法目标)、三态集合划分(active/ghost/hidden)各场景断言 |
| `types.spec`(parseConfig) | 结构校验、缺省补齐(继承父节点)、坏结构失效不抛出 |
| `scene-locator.spec` | BFS 次序(重名取浅层首个)、跨层查找、未命中 console.error + 失效 |
| `bindings.spec` | 状态→材质/动画决策映射、name 缺省匹配与显式 binding |
| `builder/world 冒烟` | Group 树构建断言(THREE 对象无需 GL 上下文);WebGL 降级路径 |
| `Screen.vue` | jsdom 挂载冒烟(降级提示路径) |

每步完成跑三门:`npm run lint` / `npm run type-check` / `npm run test`。

## 9. 风险与备选

| 风险 | 处置 |
|---|---|
| three 新版不支持 IE11,legacy 插件 ES5 降级告警 | 接受告警(WebGL 本身 IE11 不可用);browserslist 不动 |
| three 体积(~600KB min) | 页面经 viewLoader 懒加载,只进 DTWIN chunk |
| 膨胀描边观感不足(自遮挡/轮廓断裂) | 备选升级 `OutlinePass + Bloom`(postprocessing 管线),接口不变只换实现 |
| 动画映射观感不符预期 | 决议 #10:映射集中于 bindings/animator,目视后快速调 |
| 半透明/隐藏边界观感争议 | 三态规则已文档化,透明度/是否拾取为常量,目视后可调 |

## 10. 实施步骤(每步独立可验证,三门全绿 + 目视)

| 步骤 | 内容 | 验收 |
|---|---|---|
| ① 菜单与权限 | §1 全部:6 权限点、菜单树、入口按钮、8 角色加码、两占位页、架构文档变更记录(+1 r28)、测试波及修复 | admin 登录见双入口,9 账户均可进菜单;三门全绿 |
| ② 引擎骨架 | `npm i three @types/three`;engine 骨架(types/scene-locator/world/camera-rig/loader)+ 生成脚本 + factory.json(root 总览)+ Screen.vue 壳(canvas/Loading/返回按钮布局占位) | 大屏显示厂区总览,可旋转缩放,远近/角度限制生效;WebGL 降级提示路径可用 |
| ③ 关注梯度 | focus 状态机 + picker + highlight + 三态可见性 + 缓动;返回按钮 + 右键 | 全链路目视:总览→建筑→楼层→车间→设备→材料,hover 高亮、click 下钻、其他半透明、逐级返回 |
| ④ 回调表达式 | callback-expr parser/executor + controller 注册表(consoleLog 等)+ 配置接线(init_func 时序 + Loading) | hover/click 控制台按表达式输出;init_func 等待加载完成后才切换 |
| ⑤ 状态联动 | apis + 轮询 + bindings + animator(履带循环/维护慢闪/基色)+ 刷新按钮 | MES 改设备状态 → ≤10s(或手动刷新)大屏模型与动画随之变化 |

GIS 正式设计(Leaflet/离线瓦片/物流动线)另立 d9,不在本阶段。

## 变更记录

| 日期 | 版本 | 说明 |
|---|---|---|
| 2026-12-13 | v1.1 | 实施定稿(步骤①~⑤全部落地并目视):①§3.2 配置坐标改**节点自身局部系**(模型挪位配置零改动)②§5.2 三态改**字面语义**(下级模型 normal、其余一切 ghost、下下级 hidden;root 态不兜底)③§6.1 **动态名单注册**机制(设备/材料运行期注册到父配置节点,零配置即可关注)④区间数组归一化(normalize,防滑轨 NaN)⑤实施期三大缺陷记录:ObjectLoader 白名单外几何(EdgesGeometry 无 fromJSON)反序列化抛错;渲染循环首帧先于相机落位 → OrbitControls 零距离 offset 产生 NaN 永久污染相机(位姿必须先于 start() 落位);prefab 生成脚本 node 下不刷 updateMatrixWorld → toJSON 序列化的 matrix 全为单位阵(toJSON 存 matrix 非 position)⑥目视记录:hover 外轮廓发光描边生效;三级下钻/两级返回/右键返回全链路;eq.maintain → 黄色慢闪;完整工单链(po→mo→wo→start)→ occupied 履带三方块循环 |
| 2026-12-13 | v1.0 | 初稿:双系统菜单登记 + 数字孪生大屏设计(用户裁决 §0 全部 11 条) |
