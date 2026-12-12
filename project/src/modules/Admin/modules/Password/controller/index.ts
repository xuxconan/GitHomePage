// 修改密码域 Controller（MVC，D41）：表单态编排 + client 预检 + 提交。
// 服务端为最终防线：原密码 8024 / 新密码策略 8011；成功后服务端已吊销该账户全部会话，
// 本地走 Logout 编排（清会话 + 触发清理链）并回登录页。
import AdminController from "../../../controller";

import type { BusinessResult } from "../../../modules/Server/core";

import Model from "./model";

import { ChangePassword } from "../apis";

// 与服务端同一策略（D36/D41）：6~32 位、不含空白字符
const PASSWORD_PATTERN = /^\S{6,32}$/;

class Controller {
  static Inst: Controller;
  static inst: Controller;

  OldPassword = Model.Inst.OldPassword;
  NewPassword = Model.Inst.NewPassword;
  ConfirmPassword = Model.Inst.ConfirmPassword;
  Submitting = Model.Inst.Submitting;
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

  /** 业务结果 → 用户文案（0 = 无错误） */
  MessageOf(result: BusinessResult<unknown>): string {
    if (result.code === 0) return "";
    return (
      AdminController.Inst.ERROR_MESSAGES[result.code]
      ?? AdminController.Inst.STATUS_MESSAGES[500]
      ?? "操作失败"
    );
  }

  /** 进入页面时清空表单态 */
  ResetForm(): void {
    this.OldPassword = "";
    this.NewPassword = "";
    this.ConfirmPassword = "";
    this.Error = "";
  }

  /** 提交前客户端预检（服务端校验为最终防线 8024/8011）；返回错误文案，"" = 通过 */
  ValidateForm(): string {
    if (this.OldPassword === "") return "请输入原密码";
    if (this.NewPassword === "") return "请输入新密码";
    if (!PASSWORD_PATTERN.test(this.NewPassword)) return "新密码须为 6~32 位且不含空白字符";
    if (this.ConfirmPassword === "") return "请再次输入新密码";
    if (this.NewPassword !== this.ConfirmPassword) return "两次输入的新密码不一致";
    return "";
  }

  /** 提交：成功返回 ""（调用方 Toast 后回登录页），失败返回错误文案就地显示 */
  async Submit(): Promise<string> {
    const invalid = this.ValidateForm();
    if (invalid) return invalid;
    this.Submitting = true;
    this.Error = "";
    try {
      const result = await ChangePassword(this.OldPassword, this.NewPassword);
      if (result.code !== 0) return this.MessageOf(result);
      return "";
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
