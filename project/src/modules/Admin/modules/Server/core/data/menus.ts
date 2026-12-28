// 菜单表（架构文档 v1.2-r8）：服务端静态菜单树——每项含菜单名/权限字符串/页面路由信息/子菜单；
// 有子菜单的节点仅展开不可跳转（无 route）。权限字符串与接口权限共用 PERMISSIONS 清单（领域 v1.7）。
// 组件路径约定：业务页在子模块下 <系统>/modules/<域>/views/<Page>.vue（v1.2-r10，域目录是框架非页面）。
// auth.menus 按登录用户角色的权限字符串列表过滤（超管 ["*"] 直通全部）；
// 组节点自底向上推导：子页面全不可见则组不返回（filterMenus 纯函数）。

interface MenuRouteInfo {
  /** 路由 path（相对 /admin 的子路径，如 erp/purchase/list） */
  path: string;
  /** 路由 name（动态注册/移除的锚点，全局唯一） */
  name: string;
  /** 组件相对路径（相对 src/modules/，如 ERP/modules/Purchase/views/List.vue） */
  component: string;
}

export interface MenuNode {
  /** 菜单名 */
  name: string;
  /** 权限字符串（页面/组各有专属权限点，见 PERMISSIONS） */
  permission: string;
  /** 页面路由信息（组节点无此字段——只能展开不能跳转） */
  route?: MenuRouteInfo;
  /** 是否是页面（v1.2-r10）：页面节点 true；系统/组是框架层级缺省 false——NavBar 返回沿面包屑向上只落 isPage 节点 */
  isPage?: boolean;
  /** 子菜单 */
  children?: MenuNode[];
}

export const MENU_TREE: readonly MenuNode[] = [
  {
    // ESS · 员工自助（S4，2026-12-25）：个人工作台 + 消息通知——全员可见（S3 权限目录/种子已就绪）；
    // 入口置于最前（用户裁决）。通知数据接口与 notif.* 命令免权限点（self-scope），页面点只把守菜单。
    name: "ESS · 员工自助",
    permission: "menu:portal",
    children: [
      {
        name: "工作台",
        permission: "menu:portal-workbench",
        children: [
          {
            name: "个人工作台",
            permission: "workbench:view",
            route: { path: "ess/workbench", name: "ess-workbench", component: "ESS/modules/Workbench/views/Workbench.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "消息通知",
        permission: "menu:portal-notif",
        children: [
          {
            name: "通知中心",
            permission: "notif:view",
            route: { path: "ess/notif/center", name: "ess-notif-center", component: "ESS/modules/Notif/views/Center.vue" },
            isPage: true,
          },
        ],
      },
      {
        // 请假管理（D11，2026-12-27）：请假申请 / 请假单列表 / 请假审批（从列表待审批行进入）
        name: "请假管理",
        permission: "menu:portal-leave",
        children: [
          {
            name: "请假申请",
            permission: "leave:apply",
            route: { path: "ess/leave/apply", name: "ess-leave-apply", component: "ESS/modules/Leave/views/Apply.vue" },
            isPage: true,
          },
          {
            name: "请假单列表",
            permission: "leave:list",
            route: { path: "ess/leave/list", name: "ess-leave-list", component: "ESS/modules/Leave/views/List.vue" },
            isPage: true,
          },
          {
            name: "请假审批",
            permission: "leave:approve",
            route: { path: "ess/leave/approve", name: "ess-leave-approve", component: "ESS/modules/Leave/views/Approve.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    name: "ERP · 企业资源计划",
    permission: "menu:erp",
    children: [
      {
        name: "采购管理",
        permission: "menu:erp-purchase",
        children: [
          {
            name: "采购单列表",
            permission: "po:list",
            route: { path: "erp/purchase/list", name: "erp-purchase-list", component: "ERP/modules/Purchase/views/List.vue" },
            isPage: true,
          },
          {
            name: "采购单新建",
            permission: "po:create",
            route: { path: "erp/purchase/create", name: "erp-purchase-create", component: "ERP/modules/Purchase/views/Create.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "销售管理",
        permission: "menu:erp-sales",
        children: [
          {
            name: "销售单列表",
            permission: "so:list",
            route: { path: "erp/sales/list", name: "erp-sales-list", component: "ERP/modules/Sales/views/List.vue" },
            isPage: true,
          },
          {
            name: "销售单新建",
            permission: "so:create",
            route: { path: "erp/sales/create", name: "erp-sales-create", component: "ERP/modules/Sales/views/Create.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "生产管理",
        permission: "menu:erp-production",
        children: [
          {
            name: "生产订单列表",
            permission: "mo:list",
            route: { path: "erp/production/list", name: "erp-production-list", component: "ERP/modules/Production/views/List.vue" },
            isPage: true,
          },
          {
            name: "生产订单新建",
            permission: "mo:create",
            route: { path: "erp/production/create", name: "erp-production-create", component: "ERP/modules/Production/views/Create.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "库存管理",
        permission: "menu:erp-inventory",
        children: [
          {
            name: "库存查询",
            permission: "inventory:list",
            route: { path: "erp/inventory/list", name: "erp-inventory-list", component: "ERP/modules/Inventory/views/List.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    name: "MES · 制造执行",
    permission: "menu:mes",
    children: [
      {
        name: "工单管理",
        permission: "menu:mes-workorder",
        children: [
          {
            name: "工单列表",
            permission: "wo:list",
            route: { path: "mes/workorder/list", name: "mes-workorder-list", component: "MES/modules/Workorder/views/List.vue" },
            isPage: true,
          },
          {
            name: "工单新建",
            permission: "wo:create",
            route: { path: "mes/workorder/create", name: "mes-workorder-create", component: "MES/modules/Workorder/views/Create.vue" },
            isPage: true,
          },
          {
            name: "工单执行",
            permission: "wo:execute",
            route: { path: "mes/workorder/execute", name: "mes-workorder-execute", component: "MES/modules/Workorder/views/Execute.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "设备管理",
        permission: "menu:mes-equipment",
        children: [
          {
            name: "设备状态",
            permission: "eq:list",
            route: { path: "mes/equipment/list", name: "mes-equipment-list", component: "MES/modules/Equipment/views/List.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    name: "PLM · 产品生命周期",
    permission: "menu:plm",
    children: [
      {
        name: "产品资料",
        permission: "menu:plm-product",
        children: [
          {
            name: "BOM 版本",
            permission: "bom:list",
            route: { path: "plm/product/bom", name: "plm-product-bom", component: "PLM/modules/Product/views/BomList.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "变更管理",
        permission: "menu:plm-eco",
        children: [
          {
            name: "变更列表",
            permission: "eco:list",
            route: { path: "plm/eco/list", name: "plm-eco-list", component: "PLM/modules/Eco/views/List.vue" },
            isPage: true,
          },
          {
            name: "变更新建",
            permission: "eco:create",
            route: { path: "plm/eco/create", name: "plm-eco-create", component: "PLM/modules/Eco/views/Create.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    // SYS · 系统管理（S0 更名，2026-12-24：原 HRM——账户与角色管理本质是系统管理，非人力资源；
    // 整系统更名并移至入口末位，资源权限点 user:* / role:* 编码不变，仅菜单结构点随系统更名）
    name: "SYS · 系统管理",
    permission: "menu:sys",
    children: [
      {
        name: "账户管理",
        permission: "menu:sys-account",
        children: [
          {
            name: "账户列表",
            permission: "user:list",
            route: { path: "sys/account/list", name: "sys-account-list", component: "SYS/modules/Account/views/List.vue" },
            isPage: true,
          },
          {
            name: "账户新建",
            permission: "user:create",
            route: { path: "sys/account/create", name: "sys-account-create", component: "SYS/modules/Account/views/Create.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "角色管理",
        permission: "menu:sys-role",
        children: [
          {
            name: "角色列表",
            permission: "role:list",
            route: { path: "sys/role/list", name: "sys-role-list", component: "SYS/modules/Role/views/List.vue" },
            isPage: true,
          },
          {
            name: "角色新建",
            permission: "role:create",
            route: { path: "sys/role/create", name: "sys-role-create", component: "SYS/modules/Role/views/Create.vue" },
            isPage: true,
          },
        ],
      },
      {
        // 部门管理（D12）：部门/职位动态 CRUD + 职位↔角色 1:1 关联；范围由账号角色关联职位决定
        name: "部门管理",
        permission: "menu:sys-dept",
        children: [
          {
            name: "部门与职位",
            permission: "dept:list",
            route: { path: "sys/dept/list", name: "sys-dept-list", component: "SYS/modules/Dept/views/List.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "权限管理",
        permission: "menu:sys-permission",
        children: [
          {
            name: "权限查询",
            permission: "permission:list",
            route: { path: "sys/permission/list", name: "sys-permission-list", component: "SYS/modules/Permission/views/List.vue" },
            isPage: true,
          },
        ],
      },
      {
        // 交易监控（S2）：管理类——管理员以上可见（种子经 SYS_MANAGEMENT）；单页组
        name: "交易监控",
        permission: "menu:sys-tx",
        children: [
          {
            name: "交易总览",
            permission: "tx:view",
            route: { path: "sys/tx/overview", name: "sys-tx-overview", component: "SYS/modules/Txmon/views/Overview.vue" },
            isPage: true,
          },
        ],
      },
      {
        // 操作日志（S2）：超管专属——菜单组与页面点均 superadminOnly（S1 用户裁决）
        name: "操作日志",
        permission: "menu:sys-log",
        children: [
          {
            name: "日志查询",
            permission: "log:list",
            route: { path: "sys/log/list", name: "sys-log-list", component: "SYS/modules/Oplog/views/List.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    // DTWIN · 数字孪生(d8,2026-12-13):Three.js 关注梯度大屏——组件路径协议 <系统>/modules/<域>/views/<Page>.vue
    name: "DTWIN · 数字孪生",
    permission: "menu:dtwin",
    children: [
      {
        name: "数字孪生",
        permission: "menu:dtwin-screen",
        children: [
          {
            name: "数字孪生大屏",
            permission: "dtwin:view",
            route: { path: "dtwin/screen", name: "dtwin-screen", component: "DTWIN/modules/Screen/views/Screen.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    // GIS · 物流展示(d8 登记,d9 落地地图+运货单)：双页系统(ModuleLayout 自动出侧边栏)
    name: "GIS · 物流展示",
    permission: "menu:gis",
    children: [
      {
        name: "物流展示",
        permission: "menu:gis-map",
        children: [
          {
            name: "物流地图",
            permission: "gis:view",
            route: { path: "gis/map", name: "gis-map", component: "GIS/modules/Map/views/Map.vue" },
            isPage: true,
          },
        ],
      },
      {
        name: "运货管理",
        permission: "menu:gis-shipment",
        children: [
          {
            name: "运货单列表",
            permission: "shipment:list",
            route: { path: "gis/shipment/list", name: "gis-shipment-list", component: "GIS/modules/Shipment/views/List.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
  {
    // HRM · 人力资源（H2 真实系统落地，2026-12-25）：员工档案管理——准入收口（H1 用户裁决：
    // 人事管理员 + 更上级业务经理 + 超管；三部门管理员收回）；S0 占位页（hr:view）随本批退役。
    // D10（2026-12-27）起增考勤管理组，HRM 变多页系统（ModuleLayout 自动渲染侧边栏）。
    name: "HRM · 人力资源",
    permission: "menu:hrm",
    children: [
      {
        name: "员工管理",
        permission: "menu:hrm-home",
        children: [
          {
            name: "员工档案",
            permission: "emp:list",
            route: { path: "hrm/emp/list", name: "hrm-emp-list", component: "HRM/modules/Emp/views/List.vue" },
            isPage: true,
          },
        ],
      },
      {
        // 考勤管理（D10）：考勤记录（展示打卡流水）/ 考勤状态（按天派生全员出勤），
        // attendances 查询资源由 att:list 把守（两页面点 dependsOn 均含它，依赖封闭）
        name: "考勤管理",
        permission: "menu:hrm-att",
        children: [
          {
            name: "考勤记录",
            permission: "att:list",
            route: { path: "hrm/att/list", name: "hrm-att-list", component: "HRM/modules/Att/views/List.vue" },
            isPage: true,
          },
          {
            name: "考勤状态",
            permission: "att:status",
            route: { path: "hrm/att/status", name: "hrm-att-status", component: "HRM/modules/Att/views/Daily.vue" },
            isPage: true,
          },
        ],
      },
    ],
  },
];

/** 菜单树按权限过滤（纯函数）：超管 ["*"] 直通；页面按权限点保留；组自底向上（无可见子级则剔除）。
 *  D12 hidden：额外隐藏的权限点集合（如未配置直属领导的员工隐藏 leave:apply，通配超管同样生效） */
export function filterMenus(tree: readonly MenuNode[], permissions: readonly string[], hidden: readonly string[] = []): MenuNode[] {
  const wildcard = permissions.includes("*");
  const hiddenSet = new Set(hidden);
  const visible = (permission: string) => !hiddenSet.has(permission) && (wildcard || permissions.includes(permission));

  function walk(nodes: readonly MenuNode[]): MenuNode[] {
    const out: MenuNode[] = [];
    for (const node of nodes) {
      if (node.children) {
        const children = walk(node.children);
        if (children.length > 0 && visible(node.permission)) {
          out.push({ ...node, children });
        }
      } else if (visible(node.permission)) {
        out.push({ ...node });
      }
    }
    return out;
  }

  return walk(tree);
}
