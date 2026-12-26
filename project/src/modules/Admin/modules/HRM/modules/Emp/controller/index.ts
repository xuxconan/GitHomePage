// 员工档案 Controller（MVC，H2）：全员档案编排 + 录入表单状态——命令统一"成功后整体重查"
//（pull 同步，对齐 Account 惯例）。客户端只做表单预检（姓名/电话/部门/职位），随机展示字段
//（地址/年龄/性别/证书/学历/薪水）由服务端 emp.create 按职位规则生成，前端不填不猜。
import AdminController from "../../../../../controller";

import type { BusinessResult, Department, Employee, Position } from "../../../../Server/core";

import Model from "./model";

import { CreateEmployee, QueryDepartments, QueryEmployees, QueryPositions } from "../apis";

/** 客户端预检与服务端同一格式（D17 手机号） */
const PHONE_PATTERN = /^1[3-9]\d{9}$/;

/** 职位档位 → 文案（rank 1 基层 / 2 主任 / 3 管理员，H1 用户裁决三档） */
export const RANK_TEXT: Readonly<Record<number, string>> = { 1: "基层", 2: "主任", 3: "管理员" };

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Employees = Model.Inst.Employees;
  Departments = Model.Inst.Departments;
  Positions = Model.Inst.Positions;
  Name = Model.Inst.Name;
  Phone = Model.Inst.Phone;
  DeptId = Model.Inst.DeptId;
  PositionId = Model.Inst.PositionId;
  Address = Model.Inst.Address;
  Age = Model.Inst.Age;
  Gender = Model.Inst.Gender;
  Salary = Model.Inst.Salary;
  Certificates = Model.Inst.Certificates;
  Education = Model.Inst.Education;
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
    this.Name = "";
    this.Phone = "";
    this.DeptId = "";
    this.PositionId = "";
    this.Address = "";
    this.Age = "";
    this.Gender = "";
    this.Salary = "";
    this.Certificates = "";
    this.Education = "";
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

  /** 聚合装载：档案 + 两字典并发拉取，任一失败整体报错（对齐 Txmon 宁缺毋错） */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const [employees, departments, positions] = await Promise.all([
        QueryEmployees(),
        QueryDepartments(),
        QueryPositions(),
      ]);
      if (seq !== this.reqSeq) return;
      const failed = [employees, departments, positions].find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      this.Employees = employees.data as Employee[];
      this.Departments = departments.data as Department[];
      this.Positions = positions.data as Position[];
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

  /** 录入员工：全字段客户端预检 → 命令 → 成功后整体重查并复位表单；失败返回文案（走 Toast）。
   *  H2 修订（用户裁决）：地址/年龄/性别/证书/学历/薪水全部人工填写——随机生成仅属于种子初始数据 */
  async Create(): Promise<string> {
    if (this.Name.trim() === "") return "请填写姓名";
    if (!PHONE_PATTERN.test(this.Phone)) return "手机号格式不正确";
    if (this.DeptId === "") return "请选择部门";
    if (this.PositionId === "") return "请选择职位";
    const address = this.Address.trim();
    if (address === "") return "请填写住址";
    const age = Number(this.Age);
    if (!Number.isInteger(age) || age < 16 || age > 65) return "年龄须为 16~65 的整数";
    if (this.Gender === "") return "请选择性别";
    const salary = Number(this.Salary);
    if (!Number.isInteger(salary) || salary <= 0) return "薪水须为正整数（元）";
    if (this.Education === "") return "请选择学历";
    const certificates = this.Certificates.split(/[、,，]/).map((c) => c.trim()).filter((c) => c !== "");
    this.Acting = true;
    this.Error = "";
    try {
      const result = await CreateEmployee({
        name: this.Name.trim(),
        phone: this.Phone,
        deptId: this.DeptId,
        positionId: this.PositionId,
        address,
        age,
        gender: this.Gender as "male" | "female",
        salary,
        certificates,
        education: this.Education as "专科" | "本科" | "硕士",
      });
      const error = this.MessageOf(result);
      if (error) return error;
      await this.reload();
      this.Name = "";
      this.Phone = "";
      this.DeptId = "";
      this.PositionId = "";
      this.Address = "";
      this.Age = "";
      this.Gender = "";
      this.Salary = "";
      this.Certificates = "";
      this.Education = "";
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 内部重查（命令成功后）：静默刷新（A7 对齐） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Error = "";
    try {
      const result = await QueryEmployees();
      if (seq !== this.reqSeq) return;
      if (result.code === 0) {
        this.Employees = result.data as Employee[];
      } else {
        this.Error = this.MessageOf(result);
      }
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
