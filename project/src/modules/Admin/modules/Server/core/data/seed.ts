// 初始种子数据（领域文档 §6 / D37）：从零起步，完整演示"采购→生产→销售"全链路。
// admin 密码固定为 88888888，其余演示账户统一 123456，以下常量为其 SHA-256 hex（D15/C13）——
// 散列算法与种子强耦合：更换 hash 注入必须用同算法重算常量（单测把守一致性）。
// 生产环境应加盐慢哈希（bcrypt/argon2），属真实后端职责。
import { employeeNoOf } from "../domain/employee";
import { subtreeOf } from "../domain/permissions";
import type {
  DataScope,
  Department,
  Employee,
  EmployeeEducation,
  EmployeeGender,
  FactoryDb,
  GeoAddress,
  Position,
  Role,
  User,
} from "../domain/types";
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
  "menu:sys-dept", "dept:list", "dept:manage", // D12：部门管理（部门/职位 CRUD + 角色关联 + 范围权限）
  "permission:list",
  "menu:sys-tx", "tx:view",
] as const;

/** HRM 准入（H1，2026-12-25 用户裁决）：员工数据由人事部门处理——其他部门管理员收回，
 *  仅"更上级的管理员"（业务经理，level 3）与人事管理员持有；超管经通配天然可见。
 *  D10 职责分离（决议 #2，2026-12-27）：审批权上收——emp:audit 归业务经理+超管；
 *  人事操作（emp:edit/emp:dismiss）归人事管理员+超管。代价：业务经理不再"全覆盖"
 *  人事管理员（canManageRole 需权限全集拥有），其角色/账户归超管直管 */
const HR_SUBTREE = [...subtreeOf("menu:hrm")];
const HR_SUBTREE_OPS = HR_SUBTREE.filter((p) => p !== "emp:edit" && p !== "emp:dismiss");
const HR_SUBTREE_HR = HR_SUBTREE.filter((p) => p !== "emp:audit");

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
    roleIds: [roleId], deleted: false, createdAt: NOW, updatedAt: NOW,
  };
}

// ── 雇员种子（H1，2026-12-25）：部门树 / 职位 / 全员主档 ──
// 世界观地址池（与供应商字典同源同一世界观，虚构地名 + 真实经纬度）；雇员住址静态取位（确定性优先）
const ADDR: Readonly<Record<string, GeoAddress>> = {
  luzhou: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 },
  baoshan: { text: "上海市宝山区铁力路 58 号", lng: 121.49, lat: 31.41 },
  gusu: { text: "苏州市姑苏区平江路 200 号", lng: 120.62, lat: 31.32 },
  mingzhou: { text: "宁波市鄞州区首南中路 99 号", lng: 121.55, lat: 29.82 },
  xicheng: { text: "无锡市新吴区长江路 21 号", lng: 120.37, lat: 31.55 },
  kunshan: { text: "昆山市玉山镇前进中路 88 号", lng: 120.98, lat: 31.39 },
  huzhou: { text: "湖州市吴兴区红旗路 101 号", lng: 120.09, lat: 30.87 },
  tongzhou: { text: "南通市崇川区工农南路 6 号", lng: 120.86, lat: 31.98 },
};

const department = (id: string, name: string, parentId: string | null): Department =>
  ({ id, name, parentId });

/** 角色↔职位 1:1 种子关联（D12）：引导管理员范围；POS-08 操作工 / POS-11 质检员 / POS-12 仓管员 不关联
 *  （用于演示"职位未关联角色 → 通知领导创建角色并关联员工"流程） */
const POSITION_ROLE: Readonly<Record<string, string>> = {
  "POS-01": "role-superadmin",
  "POS-02": "role-ops-manager",
  "POS-03": "role-erp-admin",
  "POS-04": "role-erp-clerk",
  "POS-05": "role-mes-admin",
  "POS-06": "role-workshop-supervisor",
  "POS-07": "role-mes-operator",
  "POS-09": "role-plm-admin",
  "POS-10": "role-plm-engineer",
  "POS-13": "role-hr-admin",
  "POS-14": "role-hr-assistant",
};

const position = (id: string, name: string, deptId: string, rank: Position["rank"]): Position =>
  ({ id, name, deptId, rank, roleId: POSITION_ROLE[id] ?? null });

/** 直属领导种子映射（D11 用户裁决：员工表 leaderId 显式字段）：全部领导均为在职、关联有效账户且位于
 *  「本部门或直属上级部门的非基层职位」（D12 修订候选规则）；部门负责人直属厂长 EE-0001 */
const LEADER_OF: Readonly<Record<string, string | null>> = {
  "EE-0001": null, // D12：超级管理员（厂长）无上级领导（同时不再显示请假申请入口）
  "EE-0002": "EE-0001", // 赵六 → 超级管理员
  "EE-0003": "EE-0001", // 孙七（采购管理员）→ 厂长（直属上级部门 DEP-01）
  "EE-0004": "EE-0001", // 周八（制造管理员）→ 厂长
  "EE-0005": "EE-0001", // 吴九（工艺管理员）→ 厂长
  "EE-0006": "EE-0004", // 刘洋（装配车间主任）→ 周八
  "EE-0007": "EE-0003", // 张三（采购主任）→ 孙七
  "EE-0008": "EE-0004", // 李四（制造主任）→ 周八
  "EE-0009": "EE-0005", // 王五（工艺主任）→ 吴九
  "EE-0010": "EE-0001", // 何敏（人事管理员）→ 厂长
  "EE-0011": "EE-0010", // 苏晓（人事专员）→ 何敏
  "EE-0012": "EE-0006", // 冯建军（操作工）→ 刘洋
  "EE-0013": "EE-0006", // 马长顺（操作工）→ 刘洋
  "EE-0014": "EE-0006", // 赵春梅（操作工）→ 刘洋
  "EE-0015": "EE-0001", // 孙玉梅（质检员）→ 厂长
  "EE-0016": "EE-0001", // 周建国（质检员）→ 厂长
  "EE-0017": "EE-0001", // 吴天佑（仓管员）→ 厂长
  "EE-0018": "EE-0001", // 郑小红（仓管员）→ 厂长
};

/** 姓名拼音种子（D12：自动建号用户名取拼音；种子账户用户名沿用原值） */
const PINYIN_OF: Readonly<Record<string, string>> = {
  "EE-0001": "chaojiguanliyuan",
  "EE-0002": "zhaoliu",
  "EE-0003": "sunqi",
  "EE-0004": "zhouba",
  "EE-0005": "wujiu",
  "EE-0006": "liuyang",
  "EE-0007": "zhangsan",
  "EE-0008": "lisi",
  "EE-0009": "wangwu",
  "EE-0010": "hemin",
  "EE-0011": "suxiao",
  "EE-0012": "fengjianjun",
  "EE-0013": "machangshun",
  "EE-0014": "zhaochunmei",
  "EE-0015": "sunyumei",
  "EE-0016": "zhoujianguo",
  "EE-0017": "wutianyou",
  "EE-0018": "zhengxiaohong",
};

function employee(
  id: string, userId: string | null, name: string, phone: string, deptId: string, positionId: string,
  address: GeoAddress, age: number, gender: EmployeeGender, salary: number, certificates: string[],
  education: EmployeeEducation,
): Employee {
  return {
    id, name, pinyin: PINYIN_OF[id] ?? "", phone, photo: "", deptId, positionId, address: { ...address }, age, gender, salary,
    certificates, education, userId, workStatus: "on_duty",
    annualLeaveDays: 10, // D11：每员工初始 10 天年假
    leaderId: LEADER_OF[id] ?? null,
    employeeNo: employeeNoOf(NOW, id),
    approvalId: null, // 种子无待审批事项（D10）
    createdAt: NOW, createdBy: "", updatedAt: NOW,
  };
}

export function buildSeedDb(): FactoryDb {
  return {
    version: DB_VERSION,
    seq: { po: 0, so: 0, mo: 0, wo: 0, eco: 0, mv: 0, log: 0, nt: 0, emp: 18, u: 11, role: 0, att: 0, ea: 0, lv: 0, dep: 8, pos: 14, al: 0 }, // u=11：U-001~U-011 已被种子账户占用；emp=18：EE-0001~0018 种子雇员；att/ea：考勤与人事审批发号（D10）；lv：请假单发号（D11）；dep/pos/al：部门/职位/账号待办发号（D12）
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
        ...SYS_MANAGEMENT, ...HR_SUBTREE_OPS, // 更上级的管理员（level 3）：HRM 准入保留 + 审批权上收（D10 决议 #2）
        ...SHOWCASE, ...PORTAL_SHOWCASE,
      ]),
      role("role-erp-admin", "ERP 管理员", 2, "all", [...subtreeOf("menu:erp"), ...SYS_MANAGEMENT, ...SHOWCASE, ...PORTAL_SHOWCASE]), // H1：HRM 准入收回（归人事部）
      role("role-mes-admin", "MES 管理员", 2, "all", [...subtreeOf("menu:mes"), ...SYS_MANAGEMENT, ...SHOWCASE, ...PORTAL_SHOWCASE]), // H1：HRM 准入收回（归人事部）
      role("role-plm-admin", "PLM 管理员", 2, "all", [...subtreeOf("menu:plm"), ...SYS_MANAGEMENT, ...SHOWCASE, ...PORTAL_SHOWCASE]), // H1：HRM 准入收回（归人事部）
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
      // 人事部两层（H1 用户裁决）：管理员持 HRM 子树操作系统；专员为职能基层——可接触系统
      //（处理请假/申请等事务，v1 仅 ESS），区别于车间工人（无账户）
      role("role-hr-admin", "人事管理员", 2, "all", [...HR_SUBTREE_HR, ...SHOWCASE, ...PORTAL_SHOWCASE]), // D10：无 emp:audit（不可自批，职责分离）
      role("role-hr-assistant", "人事专员", 1, "own", [...PORTAL_SHOWCASE]),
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
      user("U-010", "hemin", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000009", "何敏", "role-hr-admin"),
      user("U-011", "suxiao", DEMO_PASSWORD_HASH, DEMO_PASSWORD_CIPHER, "18500000010", "苏晓", "role-hr-assistant"),
    ],
    // ── 部门树（H1 静态字典，用户裁决：部门下可挂子部门与职位，职位只能是叶子）──
    departments: [
      department("DEP-01", "庐州智造厂", null),
      department("DEP-02", "总经办", "DEP-01"),
      department("DEP-03", "采购部", "DEP-01"),
      department("DEP-04", "制造部", "DEP-01"),
      department("DEP-05", "工艺部", "DEP-01"),
      department("DEP-06", "品质部", "DEP-01"),
      department("DEP-07", "仓储部", "DEP-01"),
      department("DEP-08", "人事部", "DEP-01"),
    ],
    // ── 职位（叶子；rank：1 基层 / 2 主任 / 3 管理员 / 4 超管（厂长档））──
    positions: [
      position("POS-01", "厂长", "DEP-01", 4),
      position("POS-02", "运营经理", "DEP-02", 3),
      position("POS-03", "采购管理员", "DEP-03", 3),
      position("POS-04", "采购主任", "DEP-03", 2),
      position("POS-05", "制造管理员", "DEP-04", 3),
      position("POS-06", "装配车间主任", "DEP-04", 2),
      position("POS-07", "制造主任", "DEP-04", 2),
      position("POS-08", "一线操作工", "DEP-04", 1),
      position("POS-09", "工艺管理员", "DEP-05", 3),
      position("POS-10", "工艺主任", "DEP-05", 2),
      position("POS-11", "质检员", "DEP-06", 1),
      position("POS-12", "仓管员", "DEP-07", 1),
      position("POS-13", "人事管理员", "DEP-08", 3),
      position("POS-14", "人事专员", "DEP-08", 1),
    ],
    // ── 全员主档（18 人 = 11 账户持有者 + 7 车间工人）：账户持有者职位 ≥主任档（H1 用户裁决），
    //    人事专员为职能基层例外（有账户）；车间工人 userId=null（不接触系统）。随机展示字段为
    //    种子静态取位（确定性优先），emp.create 录入的走服务端随机。地址静态取自世界观地址池。
    employees: [
      employee("EE-0001", "U-001", "超级管理员", "18500000000", "DEP-01", "POS-01", ADDR.luzhou, 45, "male", 22000, ["注册安全工程师证书"], "硕士"),
      employee("EE-0002", "U-002", "赵六", "18500000001", "DEP-02", "POS-02", ADDR.huzhou, 39, "male", 16500, ["高级工程师职称证书"], "本科"),
      employee("EE-0003", "U-003", "孙七", "18500000002", "DEP-03", "POS-03", ADDR.baoshan, 41, "male", 15200, ["注册安全工程师证书"], "本科"),
      employee("EE-0004", "U-004", "周八", "18500000003", "DEP-04", "POS-05", ADDR.luzhou, 44, "male", 15600, ["高级工程师职称证书"], "本科"),
      employee("EE-0005", "U-005", "吴九", "18500000004", "DEP-05", "POS-09", ADDR.gusu, 40, "male", 14800, [], "硕士"),
      employee("EE-0006", "U-006", "刘洋", "18500000005", "DEP-04", "POS-06", ADDR.luzhou, 37, "male", 11000, ["中级工程师职称证书"], "本科"),
      employee("EE-0007", "U-007", "张三", "18500000006", "DEP-03", "POS-04", ADDR.xicheng, 32, "male", 9800, [], "本科"),
      employee("EE-0008", "U-008", "李四", "18500000007", "DEP-04", "POS-07", ADDR.luzhou, 35, "male", 10500, ["ISO 9001 内审员证书"], "本科"),
      employee("EE-0009", "U-009", "王五", "18500000008", "DEP-05", "POS-10", ADDR.mingzhou, 33, "male", 10200, [], "硕士"),
      employee("EE-0010", "U-010", "何敏", "18500000009", "DEP-08", "POS-13", ADDR.luzhou, 36, "female", 14500, ["ISO 9001 内审员证书"], "本科"),
      employee("EE-0011", "U-011", "苏晓", "18500000010", "DEP-08", "POS-14", ADDR.luzhou, 27, "female", 5800, [], "本科"),
      employee("EE-0012", null, "冯建军", "13600002001", "DEP-04", "POS-08", ADDR.luzhou, 45, "male", 6200, ["熔化焊接与热切割特种作业操作证"], "专科"),
      employee("EE-0013", null, "马长顺", "13600002002", "DEP-04", "POS-08", ADDR.luzhou, 42, "male", 6800, [], "专科"),
      employee("EE-0014", null, "赵春梅", "13600002003", "DEP-04", "POS-08", ADDR.luzhou, 26, "female", 5900, ["装配钳工职业资格证"], "本科"),
      employee("EE-0015", null, "孙玉梅", "13600002004", "DEP-06", "POS-11", ADDR.tongzhou, 31, "female", 7100, ["质量检验员（中级）职业资格证"], "本科"),
      employee("EE-0016", null, "周建国", "13600002005", "DEP-06", "POS-11", ADDR.luzhou, 47, "male", 6600, ["ISO 9001 内审员证书"], "专科"),
      employee("EE-0017", null, "吴天佑", "13600002006", "DEP-07", "POS-12", ADDR.kunshan, 29, "male", 6100, ["叉车驾驶证 N1"], "专科"),
      employee("EE-0018", null, "郑小红", "13600002007", "DEP-07", "POS-12", ADDR.luzhou, 24, "female", 6400, [], "本科"),
    ],
    attendances: [], // 考勤打卡记录（D10）：种子恒空——attendance.service ensure 按真实时钟生成（锚定当前系统时间，不进种子 NOW=0 确定性原则）
    employeeAudits: [], // 人事变动待审批单（D10）：种子恒空——emp.create/update/dismiss 命令面产生
    leaveRequests: [], // 请假单（D11）：种子恒空——leave.apply 命令面产生
    accountLinkRequests: [], // 账号待办（D12）：种子恒空——入职审批遇职位未关联角色时产生
  };
}
