// 权限目录域 Controller（MVC，D7）：权限查询页只读编排——拉目录、按系统分段、两维筛选。
// 权限目录是服务端数据（d7 决议⑤）：本域不内置任何权限数据，也没有命令（变更须改服务端 PERMISSION_CATALOG）。
import AdminController from "../../../../../controller";

import type { BusinessResult, PermissionDef } from "../../../../Server/core";

import Model from "./model";

import { QueryPermissions } from "../apis";

/** 按系统分段的一行展示数据（d7 §4.5）：段 = 系统菜单点之下的全部权限点，保持目录先序 */
export interface PermissionSegment {
  system: PermissionDef;
  rows: PermissionDef[];
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Permissions = Model.Inst.Permissions;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  FilterKind = Model.Inst.FilterKind;
  FilterSystem = Model.Inst.FilterSystem;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  /** 会话清理（r26 清理链，决议 22）：Model 数据态归零——登出/会话失效/切换账号时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Permissions = [];;
    this.Loading = false;;
    this.Error = "";;
    this.FilterKind = "";;
    this.FilterSystem = "";;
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

  /** 权限目录查询入口：进入页面时调用；失败保留上次快照，错误条展示文案 */
  async LoadPermissions(): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryPermissions();
      if (result.code === 0) {
        this.Permissions = result.data as PermissionDef[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      this.Loading = false;
    }
  }

  /** 权限目录行（未命中 undefined） */
  DefOf(code: string): PermissionDef | undefined {
    return this.Permissions.find((p) => p.code === code);
  }

  /** 权限编码 → 名称（未命中回退编码；上级名称、依赖权限列用） */
  NameOf(code: string): string {
    return this.DefOf(code)?.name ?? code;
  }

  /** 系统菜单点（目录中 parent 为 null 的行；分段标题与"所属系统"筛选项的来源，按目录顺序） */
  Systems(): PermissionDef[] {
    return this.Permissions.filter((p) => p.parent === null);
  }

  /** 权限点所在的系统菜单点（沿 parent 链走到顶；不在目录内返回 null） */
  SystemOf(code: string): PermissionDef | null {
    let cur = this.DefOf(code);
    while (cur && cur.parent) cur = this.DefOf(cur.parent);
    return cur ?? null;
  }

  /** 按系统分段的展示数据：每个系统一段（段标题 = 系统菜单点，段内保持"业务域、权限点"的目录先序），
   * 按筛选态（类别 / 所属系统）过滤；没有符合行的段不返回 */
  Segments(): PermissionSegment[] {
    const kind = this.FilterKind;
    const system = this.FilterSystem;
    const segments: PermissionSegment[] = [];
    for (const root of this.Systems()) {
      if (system && root.code !== system) continue;
      const rows = this.Permissions.filter(
        (p) => this.SystemOf(p.code) === root && (!kind || p.kind === kind),
      );
      if (rows.length > 0) segments.push({ system: root, rows });
    }
    return segments;
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    }
  }
});

export default Controller;
