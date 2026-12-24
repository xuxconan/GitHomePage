// 初始种子数据（领域文档 §6 / D37）：从零起步，完整演示"采购→生产→销售"全链路。
// admin 密码固定为 88888888，其余演示账户统一 123456，以下常量为其 SHA-256 hex（D15/C13）——
// 散列算法与种子强耦合：更换 hash 注入必须用同算法重算常量（单测把守一致性）。
// 生产环境应加盐慢哈希（bcrypt/argon2），属真实后端职责。
import { employeeNoOf } from "../domain/employee";
import { subtreeOf } from "../domain/permissions";
import type { DataScope, FactoryDb, Role, User } from "../domain/types";
import { DB_VERSION } from "./storage";

export const ADMIN_PASSWORD_HASH =
  "615ed7fb1504b0c724a296d7a69e6c7b2f9ea2c57c1d8206c5afdf392ebdfd25"; // sha256("88888888")
export const DEMO_PASSWORD_HASH =
  "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92"; // sha256("123456")
// 密码密文（D39，仅演示环境）：同一密码经密码保险库（security/vault.ts）加密后的密文，供超管"查看密码"时解密显示。
// 保险库密钥与种子强耦合：更换密钥须用新密钥重算这两个常量（单测把守——解密后的散列等于上面的散列常量，I19）。
export const ADMIN_PASSWORD_CIPHER = "LOq0eNvT5fyUvHDc.J5eCYVknRNDzrtpb098XPtoi7kj+zpeA"; // 保险库密文 of "88888888"
export const DEMO_PASSWORD_CIPHER = "3XtRU2DRky4oik0r.p9d6RB3/n/SHq8g2zyRVYjtxKiEQXQ=="; // 保险库密文 of "123456"

const NOW = 0; // 种子统一时间戳 0：真实时间只在运行期命令里产生（D9）

/** 能力展示大屏（d8，2026-12-13）：DTWIN / GIS 全员可见（用户裁决）——非超管角色各持两系统权限子树 */
const SHOWCASE = [...subtreeOf("menu:dtwin"), ...subtreeOf("menu:gis")];

/** 系统管理（S0 更名，2026-12-24：原 HRM_MANAGEMENT，D32/D40）：SYS 系统菜单点 + 管理类权限点 +
 *  角色管理菜单所依赖的权限目录查询（dependsOn）+ 交易监控（S1 用户裁决：管理员以上可见）；
 *  资源权限点 user:* / role:* 编码不变。操作日志不在此列——超管专属（S1），角色授予面拿不到 */
const SYS_MANAGEMENT = [
  "menu:sys",
  "menu:sys-account", "user:list", "user:create", "user:edit", "user:delete",
  "menu:sys-role", "role:list", "role:create", "role:edit", "role:delete",
  "permission:list",
  "menu:sys-tx", "tx:view",
] as const;

/** HRM 占位（S0，2026-12-24）：真人力资源系统规划中——占位入口的可见群体与更名前 HRM 完全一致
 *  （同批管理角色照旧持有 menu:hrm 子树；子树全量经权限目录派生，与 SHOWCASE 同法） */
const HRM_PLACEHOLDER = [...subtreeOf("menu:hrm")];

/** ESS · 个人工作台（S3，2026-12-25）：全员可见（用户裁决，同 DTWIN/GIS 能力展示先例）——
 *  全部非超管种子角色各持 ESS 子树（工作台/消息通知）；超管经通配天然可见 */
const PORTAL_SHOWCASE = [...subtreeOf("menu:portal")];

function role(id: string, name: string, level: number, dataScope: DataScope, permissions: string[]): Role {
  return { id, name, level, permissions, dataScope, deleted: false, createdAt: NOW, updatedAt: NOW };
}

function user(
  id: string, username: string, passwordHash: string, passwordCipher: string, phone: string, displayName: string, roleId: string,
): User {
  return {
    id, username, passwordHash, passwordCipher, phone, displayName,
    employeeNo: employeeNoOf(NOW, id), // 工号（v2.9/D43）：种子 createdAt=0 → EMP197001010001 起，规则一致性优先
    workStatus: "on_duty", // 工作状态（v2.9/D43）：默认在岗
    roleIds: [roleId], deleted: false, createdAt: NOW, updatedAt: NOW,
  };
}

export function buildSeedDb(): FactoryDb {
  return {
    version: DB_VERSION,
    seq: { po: 0, so: 0, mo: 0, wo: 0, eco: 0, mv: 0, log: 0, nt: 0, u: 9, role: 0 }, // u=9：U-001~U-009 已被种子账户占用
    materials: [
      { code: "A", name: "原材料 A", type: "raw", safetyStock: 50, price: 10 },
      { code: "B", name: "原材料 B", type: "raw", safetyStock: 50, price: 25 },
      { code: "AA", name: "成品 AA", type: "finished", safetyStock: 0, price: 80 },
      { code: "AB", name: "成品 AB", type: "finished", safetyStock: 0, price: 70 },
      { code: "BB", name: "成品 BB", type: "finished", safetyStock: 0, price: 60 },
    ],
    // 虚拟供应商字典（d9 GIS 物流数据基座，2026-12-22）：虚构企业名/路名 + 江浙沪一带真实经纬度散布
    //（庐州 = 虚构市名取合肥古称，坐标沿合肥市区，与 FACTORY_ADDRESS 同城）；只读，无 CRUD 命令。
    suppliers: [
      { name: "华东原料", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 } },
      { name: "吴淞冶金", address: { text: "上海市宝山区铁力路 58 号", lng: 121.49, lat: 31.41 } },
      { name: "姑苏化工", address: { text: "苏州市姑苏区平江路 200 号", lng: 120.62, lat: 31.32 } },
      { name: "明州塑胶", address: { text: "宁波市鄞州区首南中路 99 号", lng: 121.55, lat: 29.82 } },
      { name: "锡澄电子", address: { text: "无锡市新吴区长江路 21 号", lng: 120.37, lat: 31.55 } },
      { name: "昆山精密", address: { text: "昆山市玉山镇前进中路 88 号", lng: 120.98, lat: 31.39 } },
      { name: "湖州纺织", address: { text: "湖州市吴兴区红旗路 101 号", lng: 120.09, lat: 30.87 } },
      { name: "通州建材", address: { text: "南通市崇川区工农南路 6 号", lng: 120.86, lat: 31.98 } },
    ],
    boms: [
      {
        id: "BOM-AA-v1", productCode: "AA", version: 1,
        lines: [{ materialCode: "A", qty: 2 }],
        status: "active", ecoId: null, createdAt: NOW,
      },
      {
        id: "BOM-AB-v1", productCode: "AB", version: 1,
        lines: [
          { materialCode: "A", qty: 1 },
          { materialCode: "B", qty: 1 },
        ],
        status: "active", ecoId: null, createdAt: NOW,
      },
      {
        id: "BOM-BB-v1", productCode: "BB", version: 1,
        lines: [{ materialCode: "B", qty: 2 }],
        status: "active", ecoId: null, createdAt: NOW,
      },
    ],
    inventoryItems: [
      // 全部 0 开局（领域文档 §6）：余量恒等式为 openingBalance + Σ流水
      { materialCode: "A", qty: 0, openingBalance: 0 },
      { materialCode: "B", qty: 0, openingBalance: 0 },
      { materialCode: "AA", qty: 0, openingBalance: 0 },
      { materialCode: "AB", qty: 0, openingBalance: 0 },
      { materialCode: "BB", qty: 0, openingBalance: 0 },
    ],
    movements: [],
    operationLogs: [], // 操作日志（S1）：transport 后置勾点追加，种子恒空
    notifications: [], // 站内通知（S3）：种子恒空——demo 生成尾部补代表性通知（notification.service append）
    shipments: [], // 运货单由 po.audit(pass) 命令面生成（G4b），种子恒空
    purchaseOrders: [],
    salesOrders: [],
    productionOrders: [],
    workOrders: [],
    equipments: [
      { id: "EQ-001", name: "CNC-01", status: "idle", workOrderId: null },
      { id: "EQ-002", name: "CNC-02", status: "idle", workOrderId: null },
      { id: "EQ-003", name: "ASM-01", status: "idle", workOrderId: null },
    ],
    ecos: [],
    // 演示角色矩阵（D37）：不设专职系统管理员角色——各系统管理员都持有账户与角色管理（S0 更名后归 SYS），只管得动自己权限覆盖到的对象
    roles: [
      role("role-superadmin", "超级管理员", 9, "all", ["*"]),
      role("role-ops-manager", "业务经理", 3, "all", [
        ...subtreeOf("menu:erp"), ...subtreeOf("menu:mes"), ...subtreeOf("menu:plm"),
        ...SYS_MANAGEMENT, ...HRM_PLACEHOLDER,
        ...SHOWCASE, ...PORTAL_SHOWCASE,
      ]),
      role("role-erp-admin", "ERP 管理员", 2, "all", [...subtreeOf("menu:erp"), ...SYS_MANAGEMENT, ...HRM_PLACEHOLDER, ...SHOWCASE, ...PORTAL_SHOWCASE]),
      role("role-mes-admin", "MES 管理员", 2, "all", [...subtreeOf("menu:mes"), ...SYS_MANAGEMENT, ...HRM_PLACEHOLDER, ...SHOWCASE, ...PORTAL_SHOWCASE]),
      role("role-plm-admin", "PLM 管理员", 2, "all", [...subtreeOf("menu:plm"), ...SYS_MANAGEMENT, ...HRM_PLACEHOLDER, ...SHOWCASE, ...PORTAL_SHOWCASE]),
      // 车间主管：MES 全部 + 生产订单/库存/BOM 列表只读（跨系统角色，只有同时拥有这些权限的角色能管）
      role("role-workshop-supervisor", "车间主管", 1, "all", [
        ...subtreeOf("menu:mes"),
        "menu:erp", "menu:erp-production", "mo:list", "menu:erp-inventory", "inventory:list",
        "menu:plm", "menu:plm-product", "bom:list",
        ...SHOWCASE, ...PORTAL_SHOWCASE,
      ]),
      // 专员建单、管理员审核（职责分离）：非管理层不含审核、删除、归档
      role("role-erp-clerk", "ERP 专员", 1, "own", [
        "menu:erp",
        "menu:erp-purchase", "po:list", "po:create", "po:edit", "po:receive",
        "menu:erp-sales", "so:list", "so:create", "so:edit", "so:ship",
        "menu:erp-production", "mo:list", "mo:create", "mo:edit", "mo:release", "mo:cancel",
        "menu:erp-inventory", "inventory:list",
        ...SHOWCASE, ...PORTAL_SHOWCASE,
      ]),
      role("role-mes-operator", "MES 操作员", 1, "own", [
        "menu:mes",
        "menu:mes-workorder", "wo:list", "wo:execute", "wo:create", "wo:pick", "wo:start", "wo:report", "wo:cancel",
        "menu:mes-equipment", "eq:list",
        ...SHOWCASE, ...PORTAL_SHOWCASE,
      ]),
      role("role-plm-engineer", "PLM 工程师", 1, "own", [
        "menu:plm",
        "menu:plm-product", "bom:list",
        "menu:plm-eco", "eco:list", "eco:create", "eco:submit",
        ...SHOWCASE, ...PORTAL_SHOWCASE,
      ]),
    ],
    users: [
      user("U-001", "admin", ADMIN_PASSWORD_HASH, ADMIN_PASSWORD_CIPHER, "18500000000", "超级管理员", "role-superadmin"),
      user("U-002", "zhaoliu", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000001", "赵六", "role-ops-manager"),
      user("U-003", "sunqi", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000002", "孙七", "role-erp-admin"),
      user("U-004", "zhouba", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000003", "周八", "role-mes-admin"),
      user("U-005", "wujiu", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000004", "吴九", "role-plm-admin"),
      user("U-006", "liuyang", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000005", "刘洋", "role-workshop-supervisor"),
      user("U-007", "zhangsan", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000006", "张三", "role-erp-clerk"),
      user("U-008", "lisi", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000007", "李四", "role-mes-operator"),
      user("U-009", "wangwu", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000008", "王五", "role-plm-engineer"),
    ],
  };
}
