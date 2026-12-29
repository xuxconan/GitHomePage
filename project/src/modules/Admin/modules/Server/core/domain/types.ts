// 领域实体类型全集 —— 领域文档 §2 的代码化（权威类型处，其余层只能引用不得重定义）。
// 枚举一律 string 字面量联合 + 常量数组；BOM 生效后不可变（I7）→ 全 readonly。

/** 账户手机号格式（D33）：登录四要素（auth）与 user.create/update（engine）共用同一校验——单一来源 */
export const PHONE_PATTERN = /^1[3-9]\d{9}$/;

export type MaterialType = "raw" | "finished";

export interface Material {
  readonly code: string; // 主键即编码：原料 A/B，成品 AA/AB/BB
  name: string;
  readonly type: MaterialType;
  readonly safetyStock: number; // 仅 Dashboard 展示级告警（低于标红）
  readonly price: number; // 原料=基准价 / 成品=固定售价（D16）
}

/** 虚拟地理地址（d9 GIS 物流动线的数据基座）：虚构地址文本 + 真实经纬度（虚构地名配江浙沪一带真实坐标，d9 真实底图可直接落点） */
export interface GeoAddress {
  readonly text: string; // 虚构地址文本，如"庐州经济技术开发区智造大道 1 号"
  readonly lng: number; // 经度
  readonly lat: number; // 纬度
}

/** 虚拟供应商字典（d9 GIS 物流数据基座）：只读种子数据，无 CRUD 命令——
 *  采购单按 name 引用并把 address 快照进单据（单据审计不可变：字典后续改地址不影响历史单据） */
export interface Supplier {
  readonly name: string; // 唯一名（采购单 supplier 外键）
  readonly address: GeoAddress; // 发货地址（虚构地名 + 真实经纬度）
}

export type ShipmentStatus = "in_transit" | "arrived" | "completed";
// in_transit = PO 审批通过发运、按模拟时钟在途；arrived = 里程走满（动画停在终点，等收货）；
// completed = PO 收货/归档结单（GIS 不再绘制，计时自然跳过）
/** 运货单路线（G4a 路网最短路 或 直线×1.2 兜底，生成时一次成型不随路网更新漂移） */
export interface ShipmentRoute {
  readonly points: [number, number][]; // [lat, lng] 完整折线（含两端接驳段）
  readonly totalKm: number; // 全程里程（路网折线含接驳；兜底 = 直线 × 1.2 绕行系数）
}
/** 运货单（d9 G4b，2026-12-23 用户设计）：随 po.audit(pass) 生成，模拟时钟驱动运输进度。
 *  持久化最小面——已经过/未经过的点与里程、已用时/仍需时间全部由 progressKm 沿 route 派生，不冗余存储 */
export interface Shipment extends AuditFields {
  readonly id: string; // SH-{yyyyMMddHHmm}-{PO-xxxx}（生成时刻 + 采购单号，用户裁决命名规则）
  readonly poId: string; // 关联采购单
  readonly createdBy: string; // 继承 PO.createdBy（query own 数据权限自动过滤）
  supplier: string; // 供应商名称快照（GIS 展示冗余；编辑重审时随 PO 重置）
  shipFrom: GeoAddress; // 发货地址快照（GIS 展示冗余；编辑重审时随 PO 重置）
  route: ShipmentRoute; // 路线一次成型（编辑重审时重算）
  status: ShipmentStatus;
  departedAt: number; // 发运时刻 = po.audit(pass) 落账时刻（模拟时钟；编辑重审时重置）
  progressKm: number; // 已经过里程（沿 route 累计；≥ totalKm 即 arrived）
}

export type BomStatus = "active" | "superseded";
export interface BomLine {
  readonly materialCode: string;
  qty: number;
}
// BOM 一经 active 全字段不可变（D7/I7）→ 全 readonly，仅允许 active → superseded
export interface Bom {
  readonly id: string; // 形如 BOM-AA-v1
  readonly productCode: string;
  readonly version: number; // 同产品内从 1 递增
  readonly lines: readonly BomLine[];
  readonly status: BomStatus;
  readonly ecoId: string | null; // 产生本版本的变更单；v1 种子为 null
  readonly createdAt: number;
}

export interface InventoryItem {
  materialCode: string;
  qty: number; // 恒 ≥ 0（I1）
  openingBalance: number; // 仅容量压缩写入（D18），日常命令恒不改
}

export type MovementDirection = "in" | "out";
export type MovementRefType =
  | "init"
  | "po_receiving"
  | "so_shipping"
  | "wo_picking"
  | "wo_return"
  | "wo_finished_in";
export interface InventoryMovement {
  readonly id: string; // MV-0001 递增
  readonly at: number;
  readonly materialCode: string;
  readonly qty: number; // 恒为正数
  readonly direction: MovementDirection;
  readonly refType: MovementRefType;
  readonly refId: string; // 来源单据 id
}

/** 操作日志（S1，2026-12-24 用户裁决：仅超管可见）：写命令与登录态身份事件的审计轨迹。
 *  append-only——engine 命令面零感知，由 transport 后置勾点统一落账（audit.service）：
 *  查询/短信不记（噪音）、demo 生成不记（直调 engine 不经勾点，月度重建不灌合成日志）；
 *  失败也记（驳回/越权/校验失败/登录失败正是审计价值），且记录即落盘（否则随"失败不落盘"语义丢失）。 */
export interface OperationLog {
  readonly id: string; // LOG-0001 递增
  readonly at: number;
  readonly userId: string; // 操作者 id；无身份场景（登录失败/无效 token 调用）为空串
  readonly displayName: string; // 操作者姓名快照（账户后续删除，历史日志仍可读人）
  readonly method: string; // 传输层方法名（CommandType | auth.*）；string 避免 domain → dtos 反向依赖
  readonly targetId: string; // 目标单据/账户 id（args.id 优先，缺省取成功结果 id；无目标空串）
  readonly code: number; // 业务返回码：0=成功，非 0=失败原因码
}

/** 通知类别（S3）：audit 审批结果 / state 单据状态变更 / account 账户安全 */
export type NotificationKind = "audit" | "state" | "account";

/** 站内通知（S3，ESS 个人工作台配套）：规则表在写命令成功后派生（notification.service NOTIFICATION_RULES，
 *  transport 后置勾点 fanOut，与命令同锁同盘）；title 文案派生时一次成型（快照，不随单据后续状态漂移）；
 *  只投递创建人等直接相关人，操作者 = 收件人时跳过（不自我通知）。read 是唯一可变字段
 * （notif.markRead / notif.markAllRead，self-scope 免权限点命令——沿 auth.changePassword 先例）。 */
export interface Notification {
  readonly id: string; // NT-0001 递增
  readonly recipientId: string; // 收件人（用户 id）；查询恒按当前会话用户过滤（self-scope，不走 dataScope）
  readonly kind: NotificationKind;
  readonly title: string; // 文案快照
  readonly refType?: string; // 关联对象类型（po/so/mo/eco/wo/user）——通知中心跳转用（S4 消费）
  readonly refId?: string; // 关联对象 id
  readonly createdAt: number;
  read: boolean;
}

/** 雇员性别 / 学历（H1，2026-12-25） */
export type EmployeeGender = "male" | "female";
export type EmployeeEducation = "专科" | "本科" | "硕士";

/** 职位档位（H1，用户裁决；D12 修订加 4 档）：1 基层（车间工人/职能专员）/ 2 主任 / 3 管理员 / 4 超管（厂长档，仅种子厂长职位）。
 *  准入规则：车间工人不接触系统（无账户）；职能基层（如人事专员）可有账户；有账户者默认 rank ≥ 2
 *  （人事专员为职能基层例外）。4 档只能由超管关联且不可新建/转授。 */
export type PositionRank = 1 | 2 | 3 | 4;

/** 部门（H1；D12 动态 CRUD）：部门下可再挂子部门与职位，职位只能是叶子 */
export interface Department {
  readonly id: string; // DEP-01（种子）；新增 DEP-09 递增（seq.dep）
  name: string; // D12：部门名称可编辑（新增/改/删走 dept.* 命令，受范围权限约束）
  parentId: string | null; // 根部门为 null
}

/** 职位（H1；D12 动态 CRUD + 角色关联）：挂部门下（deptId 必须命中部门），rank 决定薪水基准带与证书池；
 *  roleId 与角色严格 1:1 关联（null = 未关联；员工入职时若已关联角色则自动建号） */
export interface Position {
  readonly id: string; // POS-01；新增 POS-15 递增（seq.pos）
  name: string;
  deptId: string;
  rank: PositionRank;
  roleId: string | null; // D12：关联角色（1:1；null = 未关联）
}

/** 雇员（H1，d8 文档 §6.1 预告的真实体落地）：公司全员主档——车间工人无账户（userId null，不接触系统），
 *  账户持有者经 userId 关联（创建账户时自动生成"待分配"档案行）。展示字段（地址/年龄/性别/证书/学历/薪水）
 *  在 emp.create 录入时人工填写（H2 修订：随机生成仅属于种子初始数据的静态取位）；
 *  photo 为占位字段（演示无实拍，恒空串，页面显示占位图）。
 *  待分配档案：deptId/positionId 为空串（账户先行、人事后补分配——编辑命令后续批次）。 */
export interface Employee {
  readonly id: string; // EE-0001 递增（seq.emp）
  name: string;
  pinyin: string; // D12：姓名拼音（小写字母 3~16；自动建号取作用户名，冲突追加序号）
  phone: string;
  photo: string;
  deptId: string; // "" = 待分配
  positionId: string; // "" = 待分配
  address: GeoAddress; // 供应商字典地址池随机快照（同一世界观）
  age: number; // 18~50
  gender: EmployeeGender;
  salary: number; // 按职位档位基准带随机
  certificates: string[]; // 证书名（按职位档位规则随机 0~1 张）
  education: EmployeeEducation; // 基层专科|本科随机，主任以上本科|硕士随机
  userId: string | null; // 关联账户；工人恒 null；D12：emp.audit 自动建号 / user.create(employeeId) 关联员工时回写
  workStatus: WorkStatus; // 在岗/请假/已离职（D11：rest 退役——在岗↔请假由请假系统自动驱动；resigned = 辞退审批通过后的归档态）
  annualLeaveDays: number; // 剩余年假（天，0.5 粒度）：初始 10；终审通过的年假/优先年假请假单扣减，不会低于 0（D11）
  leaderId: string | null; // 直属领导 employee id（D11：员工录入/编辑表单可选；请假单审批人；null = 未配置）
  readonly employeeNo: string; // EMP{yyyymmdd}{id 序号}（employeeNoOf，随 id 唯一）
  approvalId: string | null; // 待审批事项 id（D10，用户提案）：非 null = 有待审批人事变动——员工行在待审批期保持原值，通过时才被 audit.data 覆盖
  createdAt: number;
  createdBy: string;
  updatedAt: number;
}

/** 人事变动提案字段（D10；D11 修订）：emp.create 与 emp.update 共用校验矩阵；
 *  在岗状态不再由员工编辑控制（D11 撤销 D10 决议 #4，改由请假系统驱动）；新增直属领导 leaderId（可选） */
export interface EmployeeDraft {
  name: string;
  pinyin: string; // D12：姓名拼音（随提案走审批）
  phone: string;
  deptId: string;
  positionId: string;
  address: GeoAddress;
  age: number;
  gender: EmployeeGender;
  salary: number;
  certificates: string[];
  education: EmployeeEducation;
  leaderId: string | null;
}

export type EmployeeAuditOp = "create" | "update" | "dismiss";

/** 人事变动待审批单（D10，2026-12-27 用户提案落地）：员工行 approvalId 指向本表行；
 *  通过时 data 覆盖员工行（dismiss 则置 workStatus=resigned），驳回仅清关联——
 *  create 驳回另需真删除员工行（其余员工行本就未被改动，无需还原）。审批完成后本表行删除 */
export interface EmployeeAudit {
  readonly id: string; // EA-0001 递增（seq.ea）
  readonly employeeId: string;
  readonly op: EmployeeAuditOp;
  data: EmployeeDraft | null; // create/update = 完整提案；dismiss = null
  readonly submittedBy: string; // 提交人（审批结果通知的收件人）
  readonly submittedAt: number;
}

/** 单据审计字段（领域文档 §2 前言）：各单据默认携带，操作人 = 登录用户（D12） */
export interface AuditFields {
  createdAt: number;
  createdBy: string;
  updatedAt: number;
}

export type PurchaseOrderStatus = "pending" | "approved" | "rejected" | "completed" | "archived";
export interface PurchaseOrderLine {
  materialCode: string;
  qty: number;
  receivedQty: number;
  price: number; // 待审核期恒为 0，审核通过时按基准价 ±10% 随机生成（D16）
}
export interface PurchaseOrder extends AuditFields {
  readonly id: string; // PO-0001 递增短号
  supplier: string; // 供应商名称快照（字典外键：落账时须命中 suppliers 字典）
  shipFrom: GeoAddress; // 供应商发货地址快照（创建/编辑时从字典复制，d9 GIS 动线起点；坐标不入客户端表单，服务端落账）
  lines: PurchaseOrderLine[];
  status: PurchaseOrderStatus;
  reviewedBy: string | null; // 审核人用户 id（D20）：审核（通过/驳回）时落账，待审核期为 null
  approvedAt: number | null; // 审核通过时间（D24）：audit(pass=true) 落账，驳回/重归待审核清 null
  deleted: boolean; // 软删除标记（D22 修订/D25）：delete 置 true，查询接口恒不返回已删除数据
}

export type SalesOrderStatus = "pending" | "approved" | "rejected" | "completed" | "archived";
export interface SalesOrderLine {
  productCode: string;
  qty: number;
  shippedQty: number;
  price: number; // 审核通过落账成品固定售价（D16）
}
export interface SalesOrder extends AuditFields {
  readonly id: string; // SO-0001
  customer: string;
  lines: SalesOrderLine[];
  status: SalesOrderStatus;
  reviewedBy: string | null; // 审核人用户 id（D20）
  approvedAt: number | null; // 审核通过时间（D24）
  deleted: boolean; // 软删除标记（D22 修订/D25）
}

export type ProductionOrderStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "released"
  | "in_production"
  | "completed"
  | "cancelled"
  | "archived";
export interface ProductionOrder extends AuditFields {
  readonly id: string; // MO-0001
  productCode: string; // 单产品单数量（D6）；v1.8/D21 起可编辑（pending/rejected 阶段）
  qty: number;
  completedQty: number; // 累计合格入库（工单报工累加）
  scrappedQty: number; // 累计报废
  status: ProductionOrderStatus;
  reviewedBy: string | null; // 审核人用户 id（D20）
  approvedAt: number | null; // 审核通过时间（D24）
  deleted: boolean; // 软删除标记（D22 修订/D25）
}

export type WorkOrderStatus = "created" | "picked" | "in_progress" | "completed" | "cancelled";
export interface WorkOrder extends AuditFields {
  readonly id: string; // WO-0001
  readonly productionOrderId: string;
  readonly productCode: string; // 冗余自 MO，便于看板
  readonly qty: number; // 本工单批量
  readonly bomId: string; // 创建时快照（D1），此后领料校验只用它
  pickedQty: Record<string, number>; // 领料占用：物料编码 → 数量，退料清零（D3）
  completedQty: number;
  scrappedQty: number;
  equipmentId: string | null; // 占用的设备（start 自动分配，D8）
  status: WorkOrderStatus;
}

export type EquipmentStatus = "idle" | "occupied" | "maintenance";
export interface Equipment {
  readonly id: string; // EQ-001
  readonly name: string;
  status: EquipmentStatus;
  workOrderId: string | null; // occupied 时指向加工中的工单（I9 双向一致）
}

export type EcoStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "released"
  | "rejected"
  | "cancelled"
  | "obsolete"; // 已失效（D30）：同基线竞争单被他单 approve/release 自动置入，终态
export interface Eco extends AuditFields {
  readonly id: string; // ECO-0001
  readonly productCode: string; // 被变更的成品
  baseBomId: string; // draft 期为空串，submit 时落账（陈旧检测基线，D7）
  readonly newLines: readonly BomLine[]; // 变更后的完整明细（非增量 diff）
  readonly reason: string;
  newBomId: string | null; // release 后回填
  status: EcoStatus;
}

export type WorkStatus = "on_duty" | "leave" | "resigned"; // 工作状态（v2.9/D43；D10 扩展；D11 修订）：在岗 / 请假 / 已离职——leave 由 leave.sync 按已通过请假单自动切换；resigned 仅 emp.audit 通过 dismiss 时产生（归档假删除，行保留）

export interface User {
  readonly id: string; // U-001 递增
  readonly username: string; // 登录名：3~20 位字母/数字/下划线，未删除账户内唯一；创建后不可修改（D33）
  passwordHash: string; // 不可逆散列（D15/C13），只比对不还原；密码策略 6~32 位不含空白（D36）；重置密码时更新
  passwordCipher: string; // 密码密文（D39，仅演示环境）：可逆加密的密码，供超管"查看密码"时解密显示；与 passwordHash 同步写入（I19），不参与登录比对
  phone: string; // 未删除账户内唯一，短信登录标识（D17）；账户管理里可修改
  displayName: string;
  // H3b（2026-12-26）：employeeNo/workStatus 已随雇员实体化迁往 Employee（账号↔雇员经 userId 关联，
  // 方案 B 双写过渡完成——工号与在岗状态是"人"的属性，归属雇员主档；DTWIN/员工档案页已消费真实体）
  roleIds: string[];
  deleted: boolean; // 软删除标记（D33，口径同 D25）：删除后不可登录、不可被管理
  createdAt: number;
  updatedAt: number;
}

/** 用户名字典的一行（query.list("users")，D35）：单据列表把创建人/审核人 id 翻成姓名用的最小投影；含已删除账户（D25 成文例外） */
export interface UserName {
  readonly id: string;
  readonly displayName: string;
}

/** 雇员列表的一行（query.list("employees")，H1 实体化）：真实体全字段 + displayName 兼容字段
 *  （DTWIN 宿舍/雇员卡消费 displayName/employeeNo/workStatus 等；薪水等敏感字段由 employee:list
 *  把守，准入随 HRM 收口——H2 起仅人事 + 更上级 + 超管） */
export interface EmployeeProfile extends Employee {
  readonly displayName: string;
  /** D10 待审批变动类型（employees 查询投影附带）：create = 待审批入职（员工表空壳行，展示数据来自待审批表，
   *  消费方须过滤——待审批入职不进 DTWIN 宿舍/车间）/ update / dismiss；null = 无待审批 */
  readonly pendingOp?: "create" | "update" | "dismiss" | null;
}

/** 请假类型（D11，用户裁决扩展集）：下拉必选——单一事实源，服务端校验与前端下拉共用 */
export const LEAVE_TYPES = ["事假", "病假", "年假", "婚假", "产假", "陪产假", "丧假", "调休", "其他"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export type LeaveHalf = "am" | "pm"; // 上午（09:00–12:00）/ 下午（13:00–17:00）
export type LeaveStatus = "pending" | "approved" | "rejected" | "invalidated"; // 待直属领导审批 / 已通过 / 已驳回 / 已失效（直属领导变更或领导离职时 pending 单失效）

/** 请假单（D11）：半天格模型——startDate+startHalf+days(0.5 步进) 为源，startAt/endAt 为派生快照
 *  （首半天格起点/末半天格终点，展示排序用）；跨周末以纯函数 leaveSlots 计算的半天格集合做重叠/活跃判定。
 *  单级审批（用户裁决简化）：提交→pending（通知直属领导 leaderId）→直属领导通过 approved / 驳回 rejected。
 *  不带 createdBy 字段：避免 dataScope=own 横拦审批人（审批人非创建人），可见性由 leaveRequests 资源专用过滤控制。 */
export interface LeaveRequest {
  readonly id: string; // LV-0001 递增（seq.lv）
  readonly employeeId: string; // 申请人 employee id
  readonly employeeNo: string; // 申请人工号快照
  readonly employeeName: string; // 申请人姓名快照
  readonly type: LeaveType;
  readonly startDate: string; // yyyy-MM-dd（工作日）
  readonly startHalf: LeaveHalf;
  readonly days: number; // 0.5 的整数倍，> 0，≤ 365
  readonly reason: string; // 事由（1~200 字）
  readonly useAnnualFirst: boolean; // 优先使用年假（与 type=年假 任一命中即扣年假）
  readonly leaderId: string; // 直属领导 employee id（提交时快照）
  readonly leaderName: string; // 直属领导姓名快照
  status: LeaveStatus;
  reviewedAt: number | null; // 直属领导裁决时刻（null = 未审；结果看 status）
  readonly submittedAt: number;
  updatedAt: number;
  readonly startAt: number; // 首半天格起点（ms）
  readonly endAt: number; // 末半天格终点（ms）
}

/** 请假上下文（query.list("leaveProfiles")，D11 self-scope）：当前登录员工的请假表单/列表前置信息
 *  （剩余年假 + 直属领导姓名，供申请页显示与"直属领导审批"行占位） */
export interface LeaveProfile {
  readonly employeeId: string;
  readonly employeeNo: string;
  readonly name: string;
  readonly deptName: string;
  readonly annualLeaveDays: number;
  readonly leaderId: string; // "" = 未配置直属领导
  readonly leaderName: string; // "" = 未配置直属领导
}

/** 考勤打卡记录（D10，2026-12-27，仅展示数据）：无命令面无增删改，由 attendance.service
 *  ensure 语义生成（登录触发、缺则生成/跨工作日则清空重生成，锚定真实时钟）。三要素快照
 *  （编号/姓名/时刻）+ employeeId 关联键——姓名可被编辑改掉，状态页按天聚合用 id 才稳；
 *  时间字段沿用流水类惯例 `at`，排序白名单零改动即 `at desc` 最新在前。 */
export interface Attendance {
  readonly id: string; // ATT-0001 递增（seq.att）
  readonly employeeId: string;
  readonly employeeNo: string; // 快照（用户口径三要素之一）
  readonly name: string; // 快照（同 OperationLog.displayName 惯例）
  readonly at: number; // 打卡时刻
}

export type DataScope = "all" | "department" | "own";
export interface Role {
  readonly id: string; // 内置角色为语义 id（role-superadmin 等）；页面创建的为 ROLE-0001 递增
  name: string;
  level: number; // 角色层级（D32）：正整数，越大越高；1 = 非管理层，≥ 2 = 管理层，内置超管 9
  permissions: string[]; // ["*"] 表示通配全部
  dataScope: DataScope; // 用户挂多角色时取最宽
  deleted: boolean; // 软删除标记（D33）：被未删除账户引用的角色不可删除
  createdAt: number;
  updatedAt: number;
}

/** 登录会话快照（领域文档 §2.11）：登录时从角色解析，localStorage 持有 */
export interface SessionUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string; // 展示名（列表显示创建人/审核人名字，D20）
  readonly roleIds: string[];
  readonly permissions: readonly string[]; // 角色并集
  readonly dataScope: DataScope;
  readonly level: number; // 账户层级 = 所挂角色最高 level（无角色 0），管理范围的判定依据（D32）
}

export type SeqKind = "po" | "so" | "mo" | "wo" | "eco" | "mv" | "log" | "nt" | "emp" | "u" | "role" | "att" | "ea" | "lv" | "dep" | "pos" | "al";

/** 全库形状（架构文档 §5）：core 持有的唯一事实源，整体序列化进 localStorage */
export interface FactoryDb {
  readonly version: number; // 存储版本，迁移预留
  seq: Record<SeqKind, number>;
  materials: Material[];
  suppliers: Supplier[]; // 虚拟供应商字典（只读种子，无 CRUD）
  shipments: Shipment[]; // 运货单（po.audit(pass) 生成，模拟时钟推进）
  boms: Bom[];
  inventoryItems: InventoryItem[];
  movements: InventoryMovement[];
  operationLogs: OperationLog[]; // 操作日志（S1）：transport 后置勾点追加，append-only 不删不改
  notifications: Notification[]; // 站内通知（S3）：规则表写命令成功后派生，read 唯一可变
  purchaseOrders: PurchaseOrder[];
  salesOrders: SalesOrder[];
  productionOrders: ProductionOrder[];
  workOrders: WorkOrder[];
  equipments: Equipment[];
  ecos: Eco[];
  users: User[];
  roles: Role[];
  departments: Department[]; // 部门树（H1，静态字典）
  positions: Position[]; // 职位（H1，静态字典，叶子）
  employees: Employee[]; // 雇员主档（H1）：车间工人无账户、账户持有者经 userId 关联
  attendances: Attendance[]; // 考勤打卡记录（D10，仅展示）：attendance.service ensure 生成，种子恒空
  employeeAudits: EmployeeAudit[]; // 人事变动待审批单（D10）：员工行 approvalId 关联，审批完成即删行
  leaveRequests: LeaveRequest[]; // 请假单（D11）：leave.apply 提交，直属领导单级审批，种子恒空
  accountLinkRequests: AccountLinkRequest[]; // 待关联员工的账号待办（D12）：入职职位未关联角色时产生，账户关联后删除
}

/** 账号待办（D12，collection accountLinkRequests）：员工入职时其职位未关联角色 → 沿 leaderId 向上找
 *  有账户且持 SYS 管理权限的领导，把待处理员工挂到该领导名下（通知）；领导在账户新建页选择员工关联，
 *  成功后删除本行。独立集合便于 self-scope 查询/去重/清理（不污染 User 行）。 */
export interface AccountLinkRequest {
  readonly id: string; // AL-0001（seq.al）
  readonly leaderUserId: string; // 接收通知/负责关联的领导账户 user id
  readonly employeeId: string; // 待关联员工 employee id
  readonly createdAt: number;
}

/** 待关联员工下拉投影（query.list("accountLinkRequests")，D12 self-scope；服务端 join 员工/职位/部门） */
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

/** 部门管理操作范围（query.list("deptScopes")，D12 self-scope）：未关联职位 hasPosition=false 只读；
 *  非超管：可操作部门=基准职位所在部门子树，可操作职位=子树内 rank 严格小于基准档位；
 *  超管：全部门 + 全职位（maxRank=4，不随基准职位收缩） */
export interface DeptScope {
  readonly hasPosition: boolean;
  readonly isSuperadmin: boolean;
  readonly deptIds: string[];
  readonly positionIds: string[];
  readonly maxRank: number; // 基准职位档位（无关联职位为 0）
  readonly protectedPositionId: string; // 超管角色关联的职位 id（"" = 无）——受保护不可被非超管操作
}
