import type { MenuNode } from "../../../modules/Server/core";
import Model from "./model";
import * as Const from "./const";
import { registerMenus, unregisterAll } from "../../../router/registry";

import {
  SendSmsCode,
  Login,
  Logout,
  HasSession,
  ClearSession,
  LoadMenus,
  CurrentUser,
  SaveRememberInfo,
  ReadRememberInfo,
  ClearRememberInfo,
} from "../apis";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  USERNAME = Const.USERNAME;
  PASSWORD = Const.PASSWORD;
  PHONE = Const.PHONE;

  Username = Model.Inst.Username;
  Password = Model.Inst.Password;
  Phone = Model.Inst.Phone;
  SmsCountdown = Model.Inst.SmsCountdown;
  SmsCDTimer = Model.Inst.SmsCDTimer;
  SmsCode = Model.Inst.SmsCode;
  SmsUuid = Model.Inst.SmsUuid;
  Remember = Model.Inst.Remember;
  Menus = Model.Inst.Menus;
  RoutesLoaded = Model.Inst.RoutesLoaded;
  Permissions = Model.Inst.Permissions;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    const cnst: any = Const;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key) return;
      const isConst = !!cnst[key];
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return isConst ? cnst[key] : model[key]; };
      descriptor.set = isConst ? undefined : (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  FillDemoAccount() {
    this.Username = this.USERNAME;
    this.Password = this.PASSWORD;
    this.Phone = this.PHONE;
  }

  // 发送前置校验：手机号本地拦截（不发请求），服务端另有兜底
  ValidatePhone() {
    if (this.Phone.trim() === "") {
      return "请输入手机号";
    }
    const PHONE_PATTERN = /^1[3-9]\d{9}$/;
    if (!PHONE_PATTERN.test(this.Phone.trim())) {
      return "请输入正确的手机号";
    }
    return "";
  }

  async SendSmsCode() {
    const result = await SendSmsCode(this.Phone.trim());
    if (result.code === 0) {
      this.SmsUuid = result.data.uuid;
    }
    return result;
  }

  CooldownSms(seconds: number) {
    this.SmsCountdown = seconds;
    if (this.SmsCDTimer) clearInterval(this.SmsCDTimer);
    const self = this;
    this.SmsCDTimer = setInterval(() => {
      self.SmsCountdown -= 1;
      if (self.SmsCountdown <= 0 && self.SmsCDTimer) 
        window.clearInterval(self.SmsCDTimer);
    }, 1000);
  }

  async Login() {
    const result = await Login({
      username: this.Username,
      password: this.Password,
      phone: this.Phone,
      uuid: this.SmsUuid,
      smsCode: this.SmsCode,
    });
    if (result.code === 0) {
      this.Permissions = [...result.data.user.permissions]; // SessionPayload.user.permissions（readonly → 拷贝）
      // 记住凭据（v1.2-r19）：勾选 → 加密写入并刷新 7 天有效期；未勾选 → 删除本地缓存
      if (this.Remember) await SaveRememberInfo(this.Username, this.Phone);
      else ClearRememberInfo();
    }
    return result;
  }

  async Logout() {
    const result = await Logout();
    // 全量清表单/会话态（v1.2-r20 修复：原漏清计时器/验证码/账密——登出后倒计时继续走、凭据残留内存）
    if (this.SmsCDTimer) {
      window.clearInterval(this.SmsCDTimer);
      this.SmsCDTimer = 0;
    }
    this.SmsCountdown = 0;
    this.SmsCode = "";
    this.SmsUuid = ""; // 验证码绑定会话一并清理（一次性语义）
    this.Username = "";
    this.Password = "";
    this.Phone = "";
    this.Menus = [];
    this.Permissions = [];
    this.RoutesLoaded = false;
    unregisterAll(); // 登出移除动态注册的路由（v1.2-r8）
    ClearSession();
    return result;
  }

  /** 会话判定（路由守卫复用）：读服务端签发的会话凭证，同步无 Pinia 依赖 */
  HasSession() {
    return HasSession();
  }

  /** 打开登录页装载记住的凭据（v1.2-r19）：过期/损坏数据在读时即删，不自动填入；有效则填入并勾选 */
  async LoadRemembered(): Promise<void> {
    const saved = await ReadRememberInfo();
    if (saved) {
      this.Username = saved.username;
      this.Phone = saved.phone;
      this.Remember = true;
    }
  }

  /** 拉取菜单并注册动态路由（登录后/刷新恢复时由守卫触发）；失败（会话失效等）返回 false */
  async LoadMenus(): Promise<boolean> {
    const result = await LoadMenus();
    if (result.code !== 0) {
      // 会话失效（1001 等）：清凭证与动态路由，交由守卫重定向登录页
      this.Menus = [];
      this.Permissions = [];
      this.RoutesLoaded = false;
      unregisterAll();
      ClearSession();
      return false;
    }
    this.Menus = result.data as MenuNode[];
    this.Permissions = [...(CurrentUser()?.permissions ?? [])]; // 刷新恢复路径：权限串随会话装载（v1.2-r12）
    registerMenus(this.Menus);
    this.RoutesLoaded = true;
    return true;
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