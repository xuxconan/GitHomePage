// 设备域 Controller（MVC，D5）：查询 + 维护/恢复编排；命令成功后整体重查（pull 同步）。
import AdminController from "../../../../../controller";

import type { BusinessResult, Equipment } from "../../../../Server/core";

import Model from "./model";

import { MaintainEq, QueryEquipments, ResumeEq } from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Equipments = Model.Inst.Equipments;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;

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
    this.Equipments = [];;
    this.Loading = false;;
    this.Acting = false;;
    this.Error = "";;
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

  async LoadEquipments(): Promise<void> {
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryEquipments();
      if (result.code === 0) {
        this.Equipments = result.data as Equipment[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      this.Loading = false;
    }
  }

  /** 转维护（D8：occupied 须先完成/取消工单，服务端 1002 拦截） */
  async Maintain(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await MaintainEq(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.LoadEquipments();
      return "";
    } finally {
      this.Acting = false;
    }
  }

  /** 恢复可用 */
  async Resume(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await ResumeEq(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.LoadEquipments();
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
