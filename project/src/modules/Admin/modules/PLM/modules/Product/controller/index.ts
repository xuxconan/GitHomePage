// 产品资料域 Controller（MVC，D6）：BOM 只读列表编排——仅查询（BOM 无独立命令，
// 唯一变更入口是 ECO release）；明细名称关联走物料字典。
import AdminController from "../../../../../controller";

import type { Bom, BusinessResult, Material } from "../../../../Server/core";

import Model from "./model";

import { QueryBoms, QueryMaterials } from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Boms = Model.Inst.Boms;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;

  /** 最近一次服务端排序（v1.2-r20）：无命令场景重查仅经本入口；私有记账不入 Model（defineProperty 转发循环跳过） */
  private lastSort?: { field: "createdAt"; order: "asc" | "desc" };
  /** 请求序号（A5）：stub 波动下快速连点排序，旧响应晚到不得覆盖新排序 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "lastSort" || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  /** 会话清理（r26 清理链，决议 22）：Model 数据态归零——登出/会话失效/切换账号时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Boms = [];;
    this.Loading = false;;
    this.Error = "";;
    this.Materials = [];;
    this.lastSort = undefined;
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序，取消排序场景）；过期响应丢弃（A5） */
  async LoadBoms(sort?: { field: "createdAt"; order: "asc" | "desc" }): Promise<void> {
    const seq = ++this.reqSeq;
    this.lastSort = sort;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryBoms(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Boms = result.data as Bom[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  async LoadMaterials(): Promise<void> {
    const result = await QueryMaterials();
    if (result.code === 0) this.Materials = result.data as Material[];
  }

  /** 物料编码 → 名称（明细名称关联；未命中回退编码） */
  MaterialNameOf(code: string): string {
    return this.Materials.find((m) => m.code === code)?.name ?? code;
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
