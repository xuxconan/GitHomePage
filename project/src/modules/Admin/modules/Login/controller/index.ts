import type { MenuNode } from "../../../modules/Server/core";
import Model from "./model";
import * as Const from "./const";
import { registerMenus, unregisterAll } from "../../../router/registry";

// 会话清理链（r26，决议 22）：Login 为最上层入口，逐级调用全部业务域 controller 的 Reset()——
// 只需在最上层调用一次即可初始化全项目数据（登出 / 会话失效 / 切换账号时防止残留上户数据）
import ProductionController from "../../ERP/modules/Production/controller";
import PurchaseController from "../../ERP/modules/Purchase/controller";
import SalesController from "../../ERP/modules/Sales/controller";
import InventoryController from "../../ERP/modules/Inventory/controller";
import WorkorderController from "../../MES/modules/Workorder/controller";
import EquipmentController from "../../MES/modules/Equipment/controller";
import EcoController from "../../PLM/modules/Eco/controller";
import ProductController from "../../PLM/modules/Product/controller";
import AccountController from "../../SYS/modules/Account/controller";
import RoleController from "../../SYS/modules/Role/controller";
import PermissionController from "../../SYS/modules/Permission/controller";
import TxmonController from "../../SYS/modules/Txmon/controller";
import OplogController from "../../SYS/modules/Oplog/controller";
import EssWorkbenchController from "../../ESS/modules/Workbench/controller";
import EssNotifController from "../../ESS/modules/Notif/controller";
import EssLeaveController from "../../ESS/modules/Leave/controller";
import DeptController from "../../SYS/modules/Dept/controller";
import { startLeaveSync } from "../../ESS/modules/Leave/sync";
import EmpController from "../../HRM/modules/Emp/controller";
import TwinController from "../../DTWIN/modules/Screen/controller";
import GisMapController from "../../GIS/modules/Map/controller";
import GisShipmentController from "../../GIS/modules/Shipment/controller";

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
  DisplayName = Model.Inst.DisplayName;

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
    } else if (result.code === 9001) {
      // 冷却被拒（v2.8/D42）：服务端 data 携带剩余冷却秒数——本地无倒计时时（如登出后再发，
      // 倒计时随页面销毁丢失）以服务端剩余 CD 恢复倒计时；本地倒计时进行中则以本地为准
      const remain = (result.data as { cooldownSeconds?: number } | undefined)?.cooldownSeconds;
      if (remain && this.SmsCountdown <= 0) this.CooldownSms(remain);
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
      this.DisplayName = result.data.user.displayName; // 会话昵称（响应式，NavBar 用户菜单显示名）
      this.ResetAll(); // 清理链（r26）：切换账号防御——登录成功即初始化全项目数据（幂等）
      void startLeaveSync(); // D11：登录进入 Admin 系统即同步请假在岗状态并排定时器（ResetAll 刚刚停过旧调度）
      // 记住凭据（v1.2-r19）：勾选 → 加密写入并刷新 7 天有效期；未勾选 → 删除本地缓存
      if (this.Remember) await SaveRememberInfo(this.Username, this.Phone);
      else ClearRememberInfo();
    }
    return result;
  }

  /** 全项目数据初始化（r26 清理链，决议 22）：逐级调用全部业务域 controller 的 Reset()。
   *  触发点 = 登出 / 会话失效（LoadMenus 失败）/ 登录成功（切换账号防御） */
  ResetAll() {
    ProductionController.Inst.Reset();
    PurchaseController.Inst.Reset();
    SalesController.Inst.Reset();
    InventoryController.Inst.Reset();
    WorkorderController.Inst.Reset();
    EquipmentController.Inst.Reset();
    EcoController.Inst.Reset();
    ProductController.Inst.Reset();
    AccountController.Inst.Reset();
    DeptController.Inst.Reset(); // D12：部门管理域数据态归零
    RoleController.Inst.Reset();
    PermissionController.Inst.Reset();
    TxmonController.Inst.Reset(); // 交易监控(S2):聚合快照归零
    OplogController.Inst.Reset(); // 操作日志(S2):审计快照归零
    EssWorkbenchController.Inst.Reset(); // ESS 工作台(S4):个人聚合快照归零
    EssNotifController.Inst.Reset(); // ESS 通知中心(S4):通知快照归零
    EssLeaveController.Inst.Reset(); // ESS 请假域(D11):上下文/请假单快照与表单归零
    EmpController.Inst.Reset(); // HRM 员工档案(H2):档案快照与录入表单归零
    TwinController.Inst.Reset(); // DTWIN 大屏(r28):引擎销毁 + 数据态归零
    GisMapController.Inst.Reset(); // GIS 物流地图(d9):数据态归零
    GisShipmentController.Inst.Reset(); // GIS 运货单列表(d9 G4b):数据态归零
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
    this.DisplayName = "";
    this.RoutesLoaded = false;
    this.ResetAll(); // 清理链（r26）：业务域 controller 数据态归零，防切换账号残留上户数据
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
      this.DisplayName = "";
      this.RoutesLoaded = false;
      this.ResetAll(); // 清理链（r26）：会话失效同样初始化全项目数据
      unregisterAll();
      ClearSession();
      return false;
    }
    this.Menus = result.data as MenuNode[];
    this.Permissions = [...(CurrentUser()?.permissions ?? [])]; // 刷新恢复路径：权限串随会话装载（v1.2-r12）
    this.DisplayName = CurrentUser()?.displayName ?? ""; // 刷新恢复路径：昵称随会话装载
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