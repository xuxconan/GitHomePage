// 员工档案业务 API（MVC apis 层，H2；D10 审批流扩展）：query.list（employees 真实体全字段投影，
// employee:list 把守；D10 附 pendingOp 派生徽标字段：create 待审批入职的空壳行在投影中以提案数据
// 展示 / update / dismiss；null = 无待审批）+ departments/positions 静态字典（登录态）
// + emp.create/update/dismiss/audit（管理类；人事变动经待审批单生效——通过才覆盖/归档，驳回还原/真删）。
import type {
  Department,
  EmpCreateArgs,
  EmpUpdateArgs,
  Employee,
  EmployeeAudit,
  Position,
} from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 员工列表行（D10）：服务端在全字段投影上附 displayName（兼容字段）与 pendingOp（待审批变动类型徽标——
 *  create 待审批入职、update 编辑、dismiss 辞退；null = 无待审批） */
export type EmployeeRow = Employee & {
  readonly displayName?: string;
  readonly pendingOp?: "create" | "update" | "dismiss" | null;
};

/** 全员档案列表（HR 全局视图，不做管理范围过滤；创建时间倒序；待审批 create 行以提案数据展示） */
export function QueryEmployees() {
  return transportStub.request<EmployeeRow[]>("query.list", { resource: "employees", sort: { field: "createdAt", order: "desc" } });
}

/** 部门树（表单下拉与筛选用） */
export function QueryDepartments() {
  return transportStub.request<Department[]>("query.list", { resource: "departments" });
}

/** 职位字典（表单下拉与筛选用） */
export function QueryPositions() {
  return transportStub.request<Position[]>("query.list", { resource: "positions" });
}

/** 待审批人事变动队列（D10，emp:audit 把守：仅审批人可查） */
export function QueryEmployeeAudits() {
  return transportStub.request<EmployeeAudit[]>("query.list", { resource: "employeeAudits" });
}

/** 录入员工（emp:create 管理类；D10 起待审批——通过才入职，驳回真删除） */
export function CreateEmployee(args: EmpCreateArgs) {
  return transportStub.request<{ id: string; auditId: string }>("emp.create", args);
}

/** 编辑员工（D10：提交编辑提案，待审批通过才应用；员工行待审批期保持原值） */
export function UpdateEmployee(args: EmpUpdateArgs) {
  return transportStub.request<{ id: string; auditId: string }>("emp.update", args);
}

/** 辞退员工（D10：提交辞退提案，待审批通过置已离职归档（假删除），驳回保持在职） */
export function DismissEmployee(id: string) {
  return transportStub.request<{ id: string; auditId: string }>("emp.dismiss", { id });
}

/** 审批人事变动（D10：pass=true 通过应用/归档/入职；false 驳回还原/真删除；职责分离归审批人） */
export function AuditEmployee(id: string, pass: boolean) {
  return transportStub.request<{ id: string }>("emp.audit", { id, pass });
}
