// 变更域 Controller（MVC，D6）：列表/新建两页共享编排——命令统一"成功后整体重查"
//（pull 同步，本地不手改行数据）；基线对照与新版本号预览为客户端派生（数据全部来自既有查询）。
// 领域差异（d6-plm-pages.md §2）：ECO 无 update/delete 命令——无编辑模式、终态不可删；
// submitted 后生效 BOM 若被并发变更，approve 由服务端基线漂移守卫（6004）拦截。
import AdminController from "../../../../../controller";

import type { Bom, BusinessResult, Eco, Material, UserName } from "../../../../Server/core";

import Model from "./model";

import {
  ApproveEco,
  CancelEco,
  CreateEco,
  QueryBoms,
  QueryEcos,
  QueryMaterials,
  QueryUsers,
  RejectEco,
  ReleaseEco,
  SubmitEco,
} from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Ecos = Model.Inst.Ecos;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;
  Materials = Model.Inst.Materials;
  Boms = Model.Inst.Boms;
  Users = Model.Inst.Users;
  ProductCode = Model.Inst.ProductCode;
  Lines = Model.Inst.Lines;
  Reason = Model.Inst.Reason;
  Submitting = Model.Inst.Submitting;
  CreateError = Model.Inst.CreateError;

  /** 最近一次服务端排序（v1.2-r20）：命令后重查保持排序；私有记账不入 Model（defineProperty 转发循环跳过） */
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
    this.Ecos = [];;
    this.Loading = false;;
    this.Acting = false;;
    this.Error = "";;
    this.Materials = [];;
    this.Boms = [];;
    this.Users = [];;
    this.ProductCode = "";;
    this.Lines = [];;
    this.Reason = "";;
    this.Submitting = false;;
    this.CreateError = "";;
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序，取消排序场景）；命令后内部重查走 reload 保持排序 */
  async LoadEcos(sort?: { field: "createdAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复模式）；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryEcos(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Ecos = result.data as Eco[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 引用字典（物料/BOM/用户）：列表与新建页共用，一次并行拉取 */
  async LoadRefs(): Promise<void> {
    const [materials, boms, users] = await Promise.all([QueryMaterials(), QueryBoms(), QueryUsers()]);
    if (materials.code === 0) this.Materials = materials.data as Material[];
    if (boms.code === 0) this.Boms = boms.data as Bom[];
    if (users.code === 0) this.Users = users.data as UserName[];
  }

  /** id → displayName（未装载/未命中回退 id） */
  NameOf(id: string | null): string {
    if (!id) return "—";
    return this.Users.find((u) => u.id === id)?.displayName ?? id;
  }

  /** 物料编码 → 名称（明细名称关联；未命中回退编码） */
  MaterialNameOf(code: string): string {
    return this.Materials.find((m) => m.code === code)?.name ?? code;
  }

  /** 产品的当前生效 BOM（无则 undefined——新建页基线对照警示，服务端 submit 4004 兜底） */
  ActiveBomOf(productCode: string): Bom | undefined {
    return this.Boms.find((b) => b.productCode === productCode && b.status === "active");
  }

  /** 发布后将生成的新 BOM 版本号（决议②弹窗预览）：客户端口径 = 同产品 max(version)+1，与服务端 eco.release 同式；
   * 无任何版本时从 v1 起（防御性，正常种子必有 v1） */
  NextBomIdOf(productCode: string): string {
    const versions = this.Boms.filter((b) => b.productCode === productCode).map((b) => b.version);
    return `BOM-${productCode}-v${Math.max(...versions, 0) + 1}`;
  }

  /** 当前表单明细是否与该产品 active BOM 完全相同（6003 客户端预检，D31；
   * 口径与服务端 sameLines 一致：逐行有序比较 materialCode + qty） */
  SameAsActiveBom(): boolean {
    const active = this.ActiveBomOf(this.ProductCode);
    if (!active) return false;
    return (
      active.lines.length === this.Lines.length &&
      active.lines.every(
        (l, i) => l.materialCode === this.Lines[i]!.materialCode && l.qty === this.Lines[i]!.qty,
      )
    );
  }

  // ── 新建表单 ──
  /** 进入新建页时清空表单态（拉引用字典后调用，保证下拉项就绪） */
  async ResetForm(): Promise<void> {
    this.ProductCode = "";
    this.Lines = [];
    this.Reason = "";
    this.CreateError = "";
    await this.LoadRefs();
  }

  /** 选择成品（决议①）：行明细深拷贝该产品 active BOM——基于现配方修改，改一行即产生实质变更；
   * 切换成品重载明细并清空原因；无 active BOM 时给一行空草稿由用户自录（警示文案在视图层） */
  PickCreateProduct(code: string): void {
    this.ProductCode = code;
    this.Reason = "";
    const active = this.ActiveBomOf(code);
    this.Lines = active ? active.lines.map((l) => ({ materialCode: l.materialCode, qty: l.qty })) : [];
  }

  AddLine(): void {
    this.Lines = [...this.Lines, { materialCode: "", qty: 1 }];
  }

  RemoveLine(index: number): void {
    this.Lines = this.Lines.filter((_, i) => i !== index);
  }

  ValidateForm(): string {
    if (!this.ProductCode) return "请选择被变更成品";
    if (this.Lines.length === 0) return "请至少添加一行变更明细";
    const seen = new Set<string>();
    for (const line of this.Lines) {
      if (!line.materialCode) return "行项目请选择物料";
      if (!(line.qty > 0) || !Number.isInteger(line.qty)) return "行项目数量必须为正整数";
      if (seen.has(line.materialCode)) return "同一物料请合并为一行";
      seen.add(line.materialCode);
    }
    if (this.SameAsActiveBom()) return "与当前生效 BOM 相同，无实质变更"; // 6003 预检（D31），文案与服务端一致
    return "";
  }

  /** 提交新建（无编辑模式——领域无 eco.update，draft 建错走取消重开） */
  async Submit(): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const result = await CreateEco({
        productCode: this.ProductCode,
        newLines: this.Lines,
        reason: this.Reason.trim(),
      });
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表状态推进 ──
  /** 提交审核（draft → submitted，落基线） */
  async SubmitForReview(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await SubmitEco(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 批准（submitted → approved；基线漂移由服务端 6004 拦截） */
  async Approve(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await ApproveEco(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 驳回（submitted → rejected 终态） */
  async Reject(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await RejectEco(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 发布变更（approved → released；生成新 BOM 版本并切换 active，返回新版本号供 Toast） */
  async Release(id: string): Promise<{ bomId: string } | { error: string }> {
    this.Acting = true;
    try {
      const result = await ReleaseEco(id);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      await this.reload();
      return { bomId: (result.data as { bomId: string }).bomId };
    } finally {
      this.Acting = false;
    }
  }

  /** 取消变更（draft → cancelled 终态，不可恢复） */
  async Cancel(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await CancelEco(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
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
    }
  }
});

export default Controller;
