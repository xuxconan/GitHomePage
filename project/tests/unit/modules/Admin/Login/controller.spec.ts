// 会话清理链（r26，决议 22）：LoginController.ResetAll() 逐级调用全部业务域 controller 的 Reset()——
// 最上层调用一次即初始化全项目数据；登出 / 会话失效（LoadMenus 失败）/ 登录成功三个收口均触发。
// mock Login apis（会话凭证），各业务域 controller 走真实实例——清理链本身是真实逻辑。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LoginController from "@/modules/Admin/modules/Login/controller";
import ProductionController from "@/modules/Admin/modules/ERP/modules/Production/controller";
import PurchaseController from "@/modules/Admin/modules/ERP/modules/Purchase/controller";
import SalesController from "@/modules/Admin/modules/ERP/modules/Sales/controller";
import InventoryController from "@/modules/Admin/modules/ERP/modules/Inventory/controller";
import WorkorderController from "@/modules/Admin/modules/MES/modules/Workorder/controller";
import EquipmentController from "@/modules/Admin/modules/MES/modules/Equipment/controller";
import EcoController from "@/modules/Admin/modules/PLM/modules/Eco/controller";
import ProductController from "@/modules/Admin/modules/PLM/modules/Product/controller";
import AccountController from "@/modules/Admin/modules/HRM/modules/Account/controller";
import RoleController from "@/modules/Admin/modules/HRM/modules/Role/controller";
import PermissionController from "@/modules/Admin/modules/HRM/modules/Permission/controller";

vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  SendSmsCode: vi.fn(),
  Login: vi.fn(),
  Logout: vi.fn().mockResolvedValue({ code: 0, data: null }),
  HasSession: vi.fn(() => true),
  ClearSession: vi.fn(),
  LoadMenus: vi.fn(),
  CurrentUser: vi.fn(() => null),
  SaveRememberInfo: vi.fn(),
  ReadRememberInfo: vi.fn(),
  ClearRememberInfo: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/Login/apis";

/** 污染全部业务域 controller 的数据态（模拟上一位用户的会话残留） */
function polluteAll(): void {
  const row = { id: "X-1" };
  ProductionController.Inst.Orders = [{ ...row }] as never;
  PurchaseController.Inst.Orders = [{ ...row }] as never;
  SalesController.Inst.Orders = [{ ...row }] as never;
  InventoryController.Inst.Items = [{ ...row }] as never;
  WorkorderController.Inst.Orders = [{ ...row }] as never;
  EquipmentController.Inst.Equipments = [{ ...row }] as never;
  EcoController.Inst.Ecos = [{ ...row }] as never;
  ProductController.Inst.Boms = [{ ...row }] as never;
  AccountController.Inst.Accounts = [{ ...row }] as never;
  RoleController.Inst.Roles = [{ ...row }] as never;
  PermissionController.Inst.Permissions = [{ ...row }] as never;
  // 表单态一并污染
  AccountController.Inst.Username = "someone";
  RoleController.Inst.RoleName = "某角色";
  RoleController.Inst.Checked = ["po:list"];
  PermissionController.Inst.FilterKind = "api";
}

/** 逐域断言列表已清空（每域抽一个代表字段） */
function expectAllEmpty(): void {
  expect(ProductionController.Inst.Orders).toEqual([]);
  expect(PurchaseController.Inst.Orders).toEqual([]);
  expect(SalesController.Inst.Orders).toEqual([]);
  expect(InventoryController.Inst.Items).toEqual([]);
  expect(WorkorderController.Inst.Orders).toEqual([]);
  expect(EquipmentController.Inst.Equipments).toEqual([]);
  expect(EcoController.Inst.Ecos).toEqual([]);
  expect(ProductController.Inst.Boms).toEqual([]);
  expect(AccountController.Inst.Accounts).toEqual([]);
  expect(RoleController.Inst.Roles).toEqual([]);
  expect(PermissionController.Inst.Permissions).toEqual([]);
  expect(AccountController.Inst.Username).toBe("");
  expect(RoleController.Inst.RoleName).toBe("");
  expect(RoleController.Inst.Checked).toEqual([]);
  expect(PermissionController.Inst.FilterKind).toBe("");
}

describe("会话清理链（r26，决议 22）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.Logout).mockResolvedValue({ code: 0, data: null });
    vi.mocked(apis.HasSession).mockReturnValue(true);
    polluteAll();
  });

  it("ResetAll()：最上层一次调用即初始化全部业务域 controller 的数据态", () => {
    LoginController.Inst.ResetAll();
    expectAllEmpty();
  });

  it("登出收口：Logout() 清 Login 自身表单/会话态，并经清理链初始化全部业务域数据", async () => {
    LoginController.Inst.Username = "zhangsan";
    LoginController.Inst.SmsCode = "123456";
    LoginController.Inst.DisplayName = "张三"; // 会话昵称一并清空（NavBar 显示名不残留）
    await LoginController.Inst.Logout();
    expect(LoginController.Inst.Username).toBe("");
    expect(LoginController.Inst.SmsCode).toBe("");
    expect(LoginController.Inst.DisplayName).toBe("");
    expect(LoginController.Inst.Menus).toEqual([]);
    expect(vi.mocked(apis.ClearSession)).toHaveBeenCalled();
    expectAllEmpty();
  });

  it("会话失效收口：LoadMenus 失败（1001）→ 清 Login 态并经清理链初始化全部业务域数据", async () => {
    vi.mocked(apis.LoadMenus).mockResolvedValue({ code: 1001 });
    const ok = await LoginController.Inst.LoadMenus();
    expect(ok).toBe(false);
    expect(LoginController.Inst.Menus).toEqual([]);
    expect(vi.mocked(apis.ClearSession)).toHaveBeenCalled();
    expectAllEmpty();
  });

  it("登录成功收口（切换账号防御）：Login 成功即初始化全部业务域数据", async () => {
    vi.mocked(apis.Login).mockResolvedValue({
      code: 0,
      data: { token: "t", user: { id: "U-001", username: "admin", displayName: "超级管理员", roleIds: [], permissions: ["*"], dataScope: "all", level: 9 } },
    });
    LoginController.Inst.Username = "admin";
    const result = await LoginController.Inst.Login();
    expect(result.code).toBe(0);
    expectAllEmpty(); // 上户残留被清，新会话从空态开始
  });
});

describe("发送验证码冷却恢复（v2.8/D42）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers(); // CooldownSms 启动真 interval——fake timers 挂起 tick，断言倒计时初值不被推进
    LoginController.Inst.SmsCountdown = 0;
    if (LoginController.Inst.SmsCDTimer) {
      window.clearInterval(LoginController.Inst.SmsCDTimer);
      LoginController.Inst.SmsCDTimer = 0;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("9001 + data：本地无倒计时 → 以服务端剩余秒恢复倒计时", async () => {
    vi.mocked(apis.SendSmsCode).mockResolvedValue({ code: 9001, data: { cooldownSeconds: 42 } });
    LoginController.Inst.Phone = "18500000006";
    const r = await LoginController.Inst.SendSmsCode();
    expect(r.code).toBe(9001);
    expect(LoginController.Inst.SmsCountdown).toBe(42);
  });

  it("本地倒计时进行中 → 以本地为准（服务端剩余秒不重置本地）", async () => {
    LoginController.Inst.CooldownSms(10); // 本地 10s
    vi.mocked(apis.SendSmsCode).mockResolvedValue({ code: 9001, data: { cooldownSeconds: 42 } });
    LoginController.Inst.Phone = "18500000006";
    await LoginController.Inst.SendSmsCode();
    expect(LoginController.Inst.SmsCountdown).toBe(10);
  });

  it("9001 无 data（不携带剩余秒）→ 仅返回错误，不启动倒计时", async () => {
    vi.mocked(apis.SendSmsCode).mockResolvedValue({ code: 9001 });
    LoginController.Inst.Phone = "18500000006";
    const r = await LoginController.Inst.SendSmsCode();
    expect(r.code).toBe(9001);
    expect(LoginController.Inst.SmsCountdown).toBe(0);
  });
});
