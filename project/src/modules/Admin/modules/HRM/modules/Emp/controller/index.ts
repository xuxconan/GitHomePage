// 员工档案 Controller（MVC，H2；D10 审批流扩展）：全员档案编排 + 录入/编辑表单状态——命令统一"成功后整体重查"
//（pull 同步，对齐 Account 惯例）。客户端只做表单预检，服务端逐项校验落档。
// D10：变动（录入/编辑/辞退）一律走待审批——emp.update/emp.dismiss 只提交提案（员工行保持原值），
// emp.audit 审批裁决；待审批队列仅 emp:audit 持有者装载与展示（职责分离决议 #2）。
import AdminController from "../../../../../controller";

import type {
  BusinessResult,
  Department,
  EmpCreateArgs,
  EmployeeAudit,
  Position,
} from "../../../../Server/core";

import { CurrentUser } from "../../../../Login/apis";

import {
  AuditEmployee,
  CreateEmployee,
  DismissEmployee,
  QueryDepartments,
  QueryEmployeeAudits,
  QueryEmployees,
  QueryPositions,
  UpdateEmployee,
  type EmployeeRow,
} from "../apis";

import Model from "./model";

/** 客户端预检与服务端同一格式（D17 手机号） */
const PHONE_PATTERN = /^1[3-9]\d{9}$/;

/** 职位档位 → 文案（rank 1 基层 / 2 主任 / 3 管理员 / 4 超管） */
export const RANK_TEXT: Readonly<Record<number, string>> = { 1: "基层", 2: "主任", 3: "管理员", 4: "超管" };

/** 审批权限点（D10 职责分离）：待审批队列的装载与展示条件 */
const AUDIT_PERMISSION = "emp:audit";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Employees = Model.Inst.Employees;
  Departments = Model.Inst.Departments;
  Positions = Model.Inst.Positions;
  Audits = Model.Inst.Audits;
  EditId = Model.Inst.EditId;
  Name = Model.Inst.Name;
  Pinyin = Model.Inst.Pinyin;
  Phone = Model.Inst.Phone;
  DeptId = Model.Inst.DeptId;
  PositionId = Model.Inst.PositionId;
  Address = Model.Inst.Address;
  Age = Model.Inst.Age;
  Gender = Model.Inst.Gender;
  Salary = Model.Inst.Salary;
  Certificates = Model.Inst.Certificates;
  Education = Model.Inst.Education;
  LeaderId = Model.Inst.LeaderId;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;

  /** 请求序号（A5）：刷新/录入交错时旧响应晚到不得覆盖 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => {
        return model[key];
      };
      descriptor.set = (val) => {
        model[key] = val;
      };
      Object.defineProperty(self, key, descriptor);
    });
  }

  /** 会话清理（r26 清理链）：Model 数据态归零——登出/会话失效时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Employees = [];
    this.Departments = [];
    this.Positions = [];
    this.Audits = [];
    this.EditId = "";
    this.Name = "";
    this.Pinyin = "";
    this.Phone = "";
    this.DeptId = "";
    this.PositionId = "";
    this.Address = "";
    this.Age = "";
    this.Gender = "";
    this.Salary = "";
    this.Certificates = "";
    this.Education = "";
    this.LeaderId = "";
    this.Loading = false;
    this.Acting = false;
    this.Error = "";
    this.reqSeq = 0;
  }

  /** 业务结果 → 用户文案（0 = 无错误） */
  MessageOf(result: BusinessResult<unknown>): string {
    if (result.code === 0) return "";
    return (
      AdminController.Inst.ERROR_MESSAGES[result.code]
      ?? AdminController.Inst.STATUS_MESSAGES[500]
      ?? "操作失败"
    );
  }

  /** 会话是否持有审批权限（emp:audit 或通配）——待审批队列装载/面板渲染条件（职责分离决议 #2） */
  CanAudit(): boolean {
    const user = CurrentUser();
    return !!user && (user.permissions.includes("*") || user.permissions.includes(AUDIT_PERMISSION));
  }

  /** 聚合装载：档案 + 两字典 + 审批队列（emp:audit 才拉）并发拉取，任一失败整体报错（对齐 Txmon 宁缺毋错） */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const wantAudits = this.CanAudit();
      const [employees, departments, positions, audits] = await Promise.all([
        QueryEmployees(),
        QueryDepartments(),
        QueryPositions(),
        wantAudits
          ? QueryEmployeeAudits()
          : Promise.resolve({ code: 0, data: [] } as BusinessResult<EmployeeAudit[]>),
      ]);
      if (seq !== this.reqSeq) return;
      const failed = [employees, departments, positions, ...(wantAudits ? [audits] : [])].find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      this.Employees = employees.data as EmployeeRow[];
      this.Departments = departments.data as Department[];
      this.Positions = positions.data as Position[];
      this.Audits = audits.data as EmployeeAudit[];
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 部门名（待分配档案返回"待分配"） */
  DeptNameOf(deptId: string): string {
    if (deptId === "") return "待分配";
    return this.Departments.find((d) => d.id === deptId)?.name ?? deptId;
  }

  /** 职位名（待分配档案返回"—"） */
  PositionNameOf(positionId: string): string {
    if (positionId === "") return "—";
    return this.Positions.find((p) => p.id === positionId)?.name ?? positionId;
  }

  /** 档位文案（经职位查 rank；待分配返回"—"） */
  RankTextOf(positionId: string): string {
    const rank = this.Positions.find((p) => p.id === positionId)?.rank;
    return rank === undefined ? "—" : RANK_TEXT[rank] ?? String(rank);
  }

  /** 录入表单：职位级联（只列所选部门的职位） */
  PositionsOf(deptId: string): Position[] {
    return this.Positions.filter((p) => p.deptId === deptId);
  }

  /** 候选人是否在当前员工的直属领导链上（含本人；带环路防护） */
  private LeadsTo(candidate: EmployeeRow, targetId: string): boolean {
    const byId = new Map(this.Employees.map((e) => [e.id, e]));
    const visited = new Set<string>();
    let cur: EmployeeRow | undefined = candidate;
    while (cur) {
      if (cur.id === targetId) return true;
      if (visited.has(cur.id)) return false;
      visited.add(cur.id);
      cur = cur.leaderId ? byId.get(cur.leaderId) : undefined;
    }
    return false;
  }

  /** 直属领导候选（D12 修订）：必须先选部门；本部门或直属上级部门 rank>=2 的在职有账户员工；排除本人与下级防环路 */
  LeaderCandidatesOf(deptId: string, selfId: string): EmployeeRow[] {
    if (deptId === "") return [];
    const dept = this.Departments.find((d) => d.id === deptId);
    if (!dept) return [];
    const parentId = dept.parentId;
    return this.Employees.filter((e) => {
      if (e.id === selfId || e.userId === null || e.workStatus === "resigned") return false;
      const pos = this.Positions.find((p) => p.id === e.positionId);
      if (!pos || pos.rank < 2) return false;
      if (pos.deptId !== deptId && (parentId === null || pos.deptId !== parentId)) return false;
      if (selfId !== "" && this.LeadsTo(e, selfId)) return false;
      return true;
    });
  }

  /** 直属领导客户端预检（服务端为最终防线；leave:approve 权限由服务端校验）：返回 "" 合法 */
  LeaderProblemOf(leaderId: string, deptId: string, selfId: string): string {
    if (leaderId === "") return "";
    const leader = this.Employees.find((e) => e.id === leaderId);
    if (!leader) return "直属领导不存在";
    if (leader.id === selfId) return "直属领导不能是本人";
    if (leader.userId === null || leader.workStatus === "resigned") return "直属领导须为在职且已开通账户的员工";
    const pos = this.Positions.find((p) => p.id === leader.positionId);
    const dept = this.Departments.find((d) => d.id === deptId);
    if (!pos || pos.rank < 2 || !dept) return "直属领导不在候选范围内";
    if (pos.deptId !== dept.id && (dept.parentId === null || pos.deptId !== dept.parentId)) {
      return "直属领导不在候选范围内（须为所选部门或直属上级部门的非基层职位员工）";
    }
    if (selfId !== "" && this.LeadsTo(leader, selfId)) return "不能选择自己的下级作为直属领导（会形成环路）";
    return "";
  }

  /** 录入/编辑共用表单预检并收集档案字段（失败返回 error，成功返回 args；H2 修订：全字段人工填写） */
  private collectForm(): { error: string; args: EmpCreateArgs | null } {
    if (this.Name.trim() === "") return { error: "请填写姓名", args: null };
    const pinyin = this.Pinyin.trim().toLowerCase();
    if (!/^[a-z]{3,16}$/.test(pinyin)) return { error: "姓名拼音须为 3~16 位小写字母（如 zhangsan）", args: null };
    if (!PHONE_PATTERN.test(this.Phone)) return { error: "手机号格式不正确", args: null };
    if (this.DeptId === "") return { error: "请选择部门", args: null };
    if (this.PositionId === "") return { error: "请选择职位", args: null };
    const selectedPosition = this.Positions.find((p) => p.id === this.PositionId);
    if (selectedPosition && selectedPosition.rank !== 4 && this.LeaderId === "") {
      return { error: "请选择直属领导（厂长级除外）", args: null };
    }
    const leaderProblem = this.LeaderProblemOf(this.LeaderId, this.DeptId, this.EditId);
    if (leaderProblem) return { error: leaderProblem, args: null };
    const address = this.Address.trim();
    if (address === "") return { error: "请填写住址", args: null };
    const age = Number(this.Age);
    if (!Number.isInteger(age) || age < 16 || age > 65) return { error: "年龄须为 16~65 的整数", args: null };
    if (this.Gender === "") return { error: "请选择性别", args: null };
    const salary = Number(this.Salary);
    if (!Number.isInteger(salary) || salary <= 0) return { error: "薪水须为正整数（元）", args: null };
    if (this.Education === "") return { error: "请选择学历", args: null };
    const certificates = this.Certificates.split(/[、,，]/).map((c) => c.trim()).filter((c) => c !== "");
    return {
      error: "",
      args: {
        name: this.Name.trim(),
        pinyin,
        phone: this.Phone,
        deptId: this.DeptId,
        positionId: this.PositionId,
        address,
        age,
        gender: this.Gender as "male" | "female",
        salary,
        certificates,
        education: this.Education as "专科" | "本科" | "硕士",
        leaderId: this.LeaderId === "" ? null : this.LeaderId, // D11：直属领导（"" = 暂不设置）
      },
    };
  }

  /** 表单字段整体复位（录入成功/编辑成功/打开录入前） */
  private resetForm(): void {
    this.EditId = "";
    this.Name = "";
    this.Pinyin = "";
    this.Phone = "";
    this.DeptId = "";
    this.PositionId = "";
    this.Address = "";
    this.Age = "";
    this.Gender = "";
    this.Salary = "";
    this.Certificates = "";
    this.Education = "";
    this.LeaderId = "";
  }

  /** 打开录入表单（清空全部字段，editId 归零 = 录入模式） */
  OpenCreate(): void {
    this.resetForm();
    this.Error = "";
  }

  /** 打开编辑表单（D10；D11 修订）：回填当前档案全字段 + 直属领导（在岗状态只读，不可编辑） */
  OpenEdit(emp: EmployeeRow): void {
    this.EditId = emp.id;
    this.Name = emp.name;
    this.Pinyin = emp.pinyin;
    this.Phone = emp.phone;
    this.DeptId = emp.deptId;
    this.PositionId = emp.positionId;
    this.Address = emp.address.text;
    this.Age = String(emp.age);
    this.Gender = emp.gender;
    this.Salary = String(emp.salary);
    this.Certificates = emp.certificates.join("、");
    this.Education = emp.education;
    this.LeaderId = emp.leaderId ?? "";
    this.Error = "";
  }

  /** 录入员工（emp.create 管理类；D10 起提交入职审批）：全字段预检 → 命令 → 成功后整体重查并复位表单 */
  async Create(): Promise<string> {
    const { error, args } = this.collectForm();
    if (error || !args) return error;
    this.Acting = true;
    this.Error = "";
    try {
      const result = await CreateEmployee(args);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.reload();
      this.resetForm();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 编辑员工（emp.update，D10 提交编辑提案；D11：提案含直属领导、不含在岗状态）：预检同录入 → 成功后重查并复位 */
  async Update(): Promise<string> {
    if (this.EditId === "") return "未选择编辑目标";
    const { error, args } = this.collectForm();
    if (error || !args) return error;
    this.Acting = true;
    this.Error = "";
    try {
      const result = await UpdateEmployee({ id: this.EditId, ...args });
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.reload();
      this.resetForm();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 辞退员工（emp.dismiss，D10 提交辞退提案）：成功后重查（员工行仍显示在职，审批通过才置已离职归档） */
  async Dismiss(id: string): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await DismissEmployee(id);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 审批人事变动（emp.audit，D10 职责分离归审批人）：通过应用/归档/入职，驳回还原/真删 → 成功后重查 */
  async Audit(id: string, pass: boolean): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await AuditEmployee(id, pass);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 内部重查（命令成功后）：静默刷新（A7 对齐）；审批队列随 emp:audit 持有者一并刷新 */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Error = "";
    try {
      const wantAudits = this.CanAudit();
      const [employees, audits] = await Promise.all([
        QueryEmployees(),
        wantAudits
          ? QueryEmployeeAudits()
          : Promise.resolve({ code: 0, data: [] } as BusinessResult<EmployeeAudit[]>),
      ]);
      if (seq !== this.reqSeq) return;
      if (employees.code === 0) {
        this.Employees = employees.data as EmployeeRow[];
      } else {
        this.Error = this.MessageOf(employees);
      }
      if (wantAudits && audits.code === 0) this.Audits = audits.data as EmployeeAudit[];
    } finally {
      void seq;
    }
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    },
  },
});

export default Controller;
