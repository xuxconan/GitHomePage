// 部门管理域 Controller（MVC，D12）：部门/职位/角色/范围聚合装载 + 部门/职位 CRUD + 职位侧角色关联编排。
// 命令统一"成功后整体重查"（pull 同步）；范围规则以服务端 org.service 为准，本层只提供 UI 判定辅助。
import AdminController from "../../../../../controller";

import type { BusinessResult, Department, DeptScope, Position } from "../../../../Server/core";
import type { RoleNameRow } from "../apis";

import {
  BindPositionRole,
  CreateDepartment,
  CreatePosition,
  DeleteDepartment,
  DeletePosition,
  QueryDepartments,
  QueryDeptScopes,
  QueryPositions,
  QueryRoleNames,
  UpdateDepartment,
  UpdatePosition,
} from "../apis";

import Model from "./model";

export const RANK_TEXT: Readonly<Record<number, string>> = { 1: "基层", 2: "主任", 3: "管理员", 4: "超管" };

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Departments = Model.Inst.Departments;
  Positions = Model.Inst.Positions;
  Roles = Model.Inst.Roles;
  Scope = Model.Inst.Scope;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;

  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "reqSeq") return;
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

  /** 会话清理链（r26）：数据态归零 */
  Reset(): void {
    this.Departments = [];
    this.Positions = [];
    this.Roles = [];
    this.Scope = null;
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

  /** 聚合装载：部门/职位/角色/范围并发拉取，任一失败整体报错 */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const [departments, positions, roles, scopes] = await Promise.all([
        QueryDepartments(),
        QueryPositions(),
        QueryRoleNames(),
        QueryDeptScopes(),
      ]);
      if (seq !== this.reqSeq) return;
      const failed = [departments, positions, roles, scopes].find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      this.Departments = departments.data as Department[];
      this.Positions = positions.data as Position[];
      this.Roles = roles.data as RoleNameRow[];
      const scopeRows = scopes.data as DeptScope[];
      this.Scope = scopeRows[0] ?? null;
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 可写（账号角色已关联职位）——未关联职位只读 */
  CanWrite(): boolean {
    return this.Scope?.hasPosition === true;
  }

  /** 部门是否在可操作范围（未关联职位一律否） */
  CanEditDept(id: string): boolean {
    return this.CanWrite() && (this.Scope?.deptIds.includes(id) ?? false);
  }

  /** 职位是否在可操作范围（受保护职位仅超管可编辑自身） */
  CanEditPosition(id: string): boolean {
    return this.CanWrite() && (this.Scope?.positionIds.includes(id) ?? false);
  }

  /** 是否超管关联的受保护职位（不可从职位侧改关联/不可删） */
  IsProtectedPosition(id: string): boolean {
    return (this.Scope?.protectedPositionId ?? "") !== "" && this.Scope!.protectedPositionId === id;
  }

  /** 部门名（未命中回退 id） */
  DeptNameOf(id: string): string {
    return this.Departments.find((d) => d.id === id)?.name ?? id;
  }

  /** 角色名（未命中回退 id） */
  RoleNameOf(id: string): string {
    return this.Roles.find((r) => r.id === id)?.name ?? id;
  }

  /** 职位当前关联角色名（未关联返回 —） */
  PositionRoleText(pos: Position): string {
    if (!pos.roleId) return "—";
    return this.RoleNameOf(pos.roleId);
  }

  // ── 部门 CRUD ──
  async SaveDept(id: string | null, name: string, parentId: string | null): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = id === null
        ? await CreateDepartment({ name, parentId: parentId ?? "" })
        : await UpdateDepartment({ id, name, parentId });
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.LoadOverview();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async DeleteDept(id: string): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await DeleteDepartment(id);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.LoadOverview();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  // ── 职位 CRUD ──
  async SavePos(id: string | null, name: string, deptId: string, rank: number): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = id === null
        ? await CreatePosition({ name, deptId, rank: rank as 1 | 2 | 3 | 4 })
        : await UpdatePosition({ id, name, deptId, rank: rank as 1 | 2 | 3 | 4 });
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.LoadOverview();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async DeletePos(id: string): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await DeletePosition(id);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.LoadOverview();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  // ── 职位侧角色关联 ──
  async BindRole(positionId: string, roleId: string | null): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await BindPositionRole(positionId, roleId);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.LoadOverview();
      return "";
    } finally {
      this.Acting = false;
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
