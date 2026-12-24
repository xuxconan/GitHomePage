// 工单域 Controller（MVC，D5）：列表/新建/执行三页共享编排——命令统一"成功后整体重查"
//（pull 同步，本地不手改行数据）；需料对照与配额缺口为客户端派生（数据全部来自既有查询）。
import AdminController from "../../../../../controller";

import type {
  Bom,
  BusinessResult,
  Equipment,
  InventoryItem,
  InventoryMovement,
  ProductionOrder,
  UserName,
  WorkOrder,
} from "../../../../Server/core";

import Model from "./model";

import {
  CancelWo,
  CreateWo,
  PickWo,
  QueryBoms,
  QueryEquipments,
  QueryInventory,
  QueryMovements,
  QueryProductionOrders,
  QueryUsers,
  QueryWorkOrders,
  ReportWo,
  StartWo,
} from "../apis";

/** 活动工单（领域文档 §2.6）：created/picked/in_progress——工作台左清单与统计共用口径 */
export const ACTIVE_WO_STATUS: readonly WorkOrder["status"][] = ["created", "picked", "in_progress"];

/** 执行页需料对照行（呈现层派生，不改业务数据） */
export interface WoNeedLine {
  materialCode: string;
  need: number; // BOM 明细 × 批量（按创建时快照版本，D1）
  picked: number;
  stock: number;
  short: boolean; // 现库存不足（领料将被服务端 5006 拦截）
}

/** 工单材料台账行（D26：流水按 refId 聚合的呈现层视图） */
export interface WoMovementLine {
  at: number;
  materialCode: string;
  qty: number;
  direction: InventoryMovement["direction"];
  refType: InventoryMovement["refType"];
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Orders = Model.Inst.Orders;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;
  ProductionOrders = Model.Inst.ProductionOrders;
  Boms = Model.Inst.Boms;
  InventoryItems = Model.Inst.InventoryItems;
  Users = Model.Inst.Users;
  Equipments = Model.Inst.Equipments;
  Movements = Model.Inst.Movements;
  SelectedId = Model.Inst.SelectedId;
  CreateMoId = Model.Inst.CreateMoId;
  CreateQty = Model.Inst.CreateQty;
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
    this.Orders = [];;
    this.Loading = false;;
    this.Acting = false;;
    this.Error = "";;
    this.ProductionOrders = [];;
    this.Boms = [];;
    this.InventoryItems = [];;
    this.Users = [];;
    this.Equipments = [];;
    this.Movements = [];;
    this.SelectedId = "";;
    this.CreateMoId = "";;
    this.CreateQty = 0;;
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序）；命令后内部重查走 reload 保持排序 */
  async LoadOrders(sort?: { field: "createdAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复）；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryWorkOrders(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Orders = result.data as WorkOrder[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 引用字典（MO/BOM/库存/用户/设备/流水）：列表与执行页共用，一次并行拉取 */
  async LoadRefs(): Promise<void> {
    const [mos, boms, inventory, users, equipments, movements] = await Promise.all([
      QueryProductionOrders(),
      QueryBoms(),
      QueryInventory(),
      QueryUsers(),
      QueryEquipments(),
      QueryMovements(),
    ]);
    if (mos.code === 0) this.ProductionOrders = mos.data as ProductionOrder[];
    if (boms.code === 0) this.Boms = boms.data as Bom[];
    if (inventory.code === 0) this.InventoryItems = inventory.data as InventoryItem[];
    if (users.code === 0) this.Users = users.data as UserName[];
    if (equipments.code === 0) this.Equipments = equipments.data as Equipment[];
    if (movements.code === 0) this.Movements = movements.data as InventoryMovement[];
  }

  /** id → displayName（未装载/未命中回退 id） */
  NameOf(id: string | null): string {
    if (!id) return "—";
    return this.Users.find((u) => u.id === id)?.displayName ?? id;
  }

  /** 可开工单的 MO：released / in_production 且剩余配额 > 0（新建页下拉筛选项；服务端守卫为准，v1.2-r20 补配额 0 过滤） */
  OpenableMos(): ProductionOrder[] {
    return this.ProductionOrders.filter(
      (m) => (m.status === "released" || m.status === "in_production") && this.QuotaLeftOf(m) > 0,
    );
  }

  /** 按状态找 MO（不滤配额）：新建校验/预填用——配额不足走 ValidateCreate 的配额提示而非"不可开工单" */
  private StartedMoOf(id: string): ProductionOrder | undefined {
    return this.ProductionOrders.find((m) => m.id === id && (m.status === "released" || m.status === "in_production"));
  }

  /** 补产配额缺口（领域文档 §3.4/D2/D29）：额度消耗 = Σ有效工单.qty + Σ取消工单.申报和
   *（取消补报的产出已消耗产能），缺口 = MO.qty + MO.scrappedQty − 额度消耗 */
  QuotaLeftOf(mo: ProductionOrder): number {
    const used = this.Orders
      .filter((w) => w.productionOrderId === mo.id)
      .reduce((sum, w) => sum + (w.status === "cancelled" ? w.completedQty + w.scrappedQty : w.qty), 0);
    return mo.qty + mo.scrappedQty - used;
  }

  /** 工单的 BOM 快照（D1：领料校验永远用创建时版本；未命中返回 undefined） */
  BomOf(wo: WorkOrder): Bom | undefined {
    return this.Boms.find((b) => b.id === wo.bomId);
  }

  /** 物料现库存（无记录 = 0） */
  StockOf(materialCode: string): number {
    return this.InventoryItems.find((i) => i.materialCode === materialCode)?.qty ?? 0;
  }

  /** 需料对照行：BOM 明细 × 批量 vs 已领 vs 现库存（不足标红，服务端 5006 兜底） */
  NeedLinesOf(wo: WorkOrder): WoNeedLine[] {
    const bom = this.BomOf(wo);
    if (!bom) return [];
    return bom.lines.map((line) => {
      const need = line.qty * wo.qty;
      const stock = this.StockOf(line.materialCode);
      return {
        materialCode: line.materialCode,
        need,
        picked: wo.pickedQty[line.materialCode] ?? 0,
        stock,
        short: stock < need,
      };
    });
  }

  /** 活动工单（工作台左清单口径）：状态优先 created → picked → in_progress，同状态按创建时间倒序 */
  ActiveOrders(): WorkOrder[] {
    const rank = (s: WorkOrder["status"]): number => {
      const i = ACTIVE_WO_STATUS.indexOf(s);
      return i === -1 ? ACTIVE_WO_STATUS.length : i;
    };
    return this.Orders
      .filter((w) => ACTIVE_WO_STATUS.includes(w.status))
      .sort((a, b) => rank(a.status) - rank(b.status) || b.createdAt - a.createdAt);
  }

  /** 执行页当前选中工单：仅活动工单可选中（终态不属于工作台语境）——
   * 报工/取消后工单离开活动态，面板随重查自动落空（结果经 Toast 反馈，终态详情看列表页抽屉） */
  Selected(): WorkOrder | null {
    if (!this.SelectedId) return null;
    const wo = this.Orders.find((w) => w.id === this.SelectedId);
    return wo && ACTIVE_WO_STATUS.includes(wo.status) ? wo : null;
  }

  // ── 执行页操作 ──
  SelectForExecute(id: string): void {
    this.SelectedId = id;
  }

  /** 报工数量守恒校验（5005 的客户端预检）：合格 ≥ 0、报废 ≥ 0、合格 + 报废 = 批量 */
  ValidateReport(wo: WorkOrder, qualified: number, defective: number): string {
    if (!Number.isInteger(qualified) || qualified < 0) return "合格数必须为非负整数";
    if (!Number.isInteger(defective) || defective < 0) return "报废数必须为非负整数";
    if (qualified + defective !== wo.qty) return `合格数 + 报废数必须等于批量 ${wo.qty}`;
    return "";
  }

  /** 取消结清申报校验（5009/5010 的客户端预检，D26/D28/D29）：非负整数且 合格 + 报废 ≤ 批量；
   * 未开工（created/picked）无产出申报恒为 0 */
  ValidateCancel(wo: WorkOrder, qualified: number, defective: number): string {
    if (!Number.isInteger(qualified) || qualified < 0) return "合格数必须为非负整数";
    if (!Number.isInteger(defective) || defective < 0) return "报废数必须为非负整数";
    if ((wo.status === "created" || wo.status === "picked") && (qualified > 0 || defective > 0)) {
      return "未开工工单无产出，申报须为 0（未开始部分将全额退回）";
    }
    if (qualified + defective > wo.qty) return `申报产出超过工单批量 ${wo.qty}`;
    return "";
  }

  /** 工单材料台账（D26）：流水按 refId 聚合（领料出库/退料入库/成品入库），时间升序 */
  MovementLinesOf(id: string): WoMovementLine[] {
    return this.Movements
      .filter((m) => m.refId === id)
      .map((m) => ({ at: m.at, materialCode: m.materialCode, qty: m.qty, direction: m.direction, refType: m.refType }))
      .sort((a, b) => a.at - b.at);
  }

  async Pick(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await PickWo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await Promise.all([this.reload(), this.LoadRefs()]); // 库存/设备字典同步刷新（需料对照"现库存"列即时更新）
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async Start(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await StartWo(id);
      if (result.code !== 0) return this.MessageOf(result);
      await Promise.all([this.reload(), this.LoadRefs()]); // 设备占用变化 → StatCard 空闲/维护数即时更新
      return "";
    } finally {
      this.Acting = false;
    }
  }

  async Report(id: string, qualified: number, defective: number): Promise<string> {
    this.Acting = true;
    try {
      const result = await ReportWo(id, qualified, defective);
      if (result.code !== 0) return this.MessageOf(result);
      await Promise.all([this.reload(), this.LoadRefs()]); // 成品入库 + 设备释放同步刷新
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 取消结清（D26）：申报产出 + 退料 + 释放设备；重查后工单离开活动态，工作台面板自动落空 */
  async Cancel(id: string, qualified = 0, defective = 0): Promise<string> {
    this.Acting = true;
    try {
      const result = await CancelWo(id, qualified, defective);
      if (result.code !== 0) return this.MessageOf(result);
      await Promise.all([this.reload(), this.LoadRefs()]); // 退料/成品入库 + 设备释放同步刷新
      return "";
    } finally {
      this.Acting = false;
    }
  }

  // ── 新建表单 ──
  /** 选择 MO：批量预填补产配额缺口（可手改；无缺口 = 0 不拦截提交，服务端 5003 兜底） */
  PickCreateMo(id: string): void {
    this.CreateMoId = id;
    const mo = this.StartedMoOf(id);
    this.CreateQty = mo ? this.QuotaLeftOf(mo) : 0;
  }

  /** 进入新建页时清空表单态（拉引用字典后调用，保证下拉项就绪） */
  async ResetForm(): Promise<void> {
    this.CreateMoId = "";
    this.CreateQty = 0;
    this.CreateError = "";
    await this.LoadRefs();
  }

  ValidateCreate(): string {
    if (!this.CreateMoId) return "请选择生产订单";
    if (!(this.CreateQty > 0) || !Number.isInteger(this.CreateQty)) return "工单批量必须为正整数";
    const mo = this.StartedMoOf(this.CreateMoId);
    if (!mo) return "该生产订单当前不可开工单（须已下达且未完工）";
    if (this.CreateQty > this.QuotaLeftOf(mo)) return `超出补产配额，剩余 ${this.QuotaLeftOf(mo)}`;
    return "";
  }

  async Submit(): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateCreate();
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const result = await CreateWo(this.CreateMoId, this.CreateQty);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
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
