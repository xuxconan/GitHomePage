// 账户域页面（D7，d7-hrm-pages.md §4.1/§4.2）：列表（StatCard/层级筛选/抽屉操作按权限显隐/重置密码结果弹窗/
// 删除确认/密码列：按权限渲染、掩码与眼睛）+ 新建/编辑（校验拦截/角色复选框/提交参数/编辑回填与只读账号）。mock apis 层（对齐 ERP/MES/PLM 域
// spec 模式），controller 走真实实例；v-perm 用按授权清单显隐的指令桩，验证页面把正确的权限串绑到了按钮上。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Directive, DirectiveBinding } from "vue";

import List from "@/modules/Admin/modules/SYS/modules/Account/views/List.vue";
import Create from "@/modules/Admin/modules/SYS/modules/Account/views/Create.vue";
import AccountController from "@/modules/Admin/modules/SYS/modules/Account/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { AccountRow } from "@/modules/Admin/modules/SYS/modules/Account/apis";
import type { Role, SessionUser } from "@/modules/Admin/modules/Server/core";

const MOCK_ROLES: Role[] = [
  { id: "role-erp-admin", name: "ERP 管理员", level: 2, permissions: ["menu:erp"], dataScope: "all", deleted: false, createdAt: 1700000000000, updatedAt: 1700000000000 },
  { id: "role-erp-clerk", name: "ERP 专员", level: 1, permissions: ["menu:erp"], dataScope: "own", deleted: false, createdAt: 1700000001000, updatedAt: 1700000001000 },
];

function makeAccount(partial: Partial<AccountRow> & { id: string }): AccountRow {
  return {
    username: "user",
    phone: "18500000099",
    displayName: "账户",
    roleIds: ["role-erp-clerk"],
    deleted: false,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    level: 1,
    ...partial,
  };
}

// 服务端投影：User 去掉 passwordHash / passwordCipher + 派生层级（D35/D39）
const MOCK_ACCOUNTS: AccountRow[] = [
  makeAccount({ id: "U-003", username: "sunqi", displayName: "孙七", phone: "18500000002", roleIds: ["role-erp-admin"], level: 2 }),
  makeAccount({ id: "U-007", username: "zhangsan", displayName: "张三", phone: "18500000006", createdAt: 1700000001000 }),
  makeAccount({ id: "U-010", username: "multi", displayName: "多角色", phone: "18500000010", roleIds: ["role-erp-admin", "role-erp-clerk"], level: 2, createdAt: 1700000002000 }),
];

vi.mock("@/modules/Admin/modules/SYS/modules/Account/apis", () => ({
  QueryAccounts: vi.fn(),
  QueryRoles: vi.fn(),
  QueryAccountLinkRequests: vi.fn(),
  CreateUser: vi.fn(),
  UpdateUser: vi.fn(),
  ResetUserPassword: vi.fn(),
  RevealUserPassword: vi.fn(),
  DeleteUser: vi.fn(),
}));

// 当前会话用户（密码列的渲染条件读会话权限；缺省无会话 = 不持有 user:reveal）
vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  CurrentUser: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/SYS/modules/Account/apis";
import { CurrentUser } from "@/modules/Admin/modules/Login/apis";

function restubApis(): void {
  vi.mocked(apis.QueryAccounts).mockResolvedValue({ code: 0, data: MOCK_ACCOUNTS });
  vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: MOCK_ROLES });
  vi.mocked(apis.QueryAccountLinkRequests).mockResolvedValue({ code: 0, data: [] });
  vi.mocked(apis.CreateUser).mockResolvedValue({ code: 0, data: { id: "U-011" } });
  vi.mocked(apis.UpdateUser).mockResolvedValue({ code: 0, data: { id: "U-003" } });
  vi.mocked(apis.ResetUserPassword).mockResolvedValue({ code: 0, data: { id: "U-003", password: "135790" } });
  vi.mocked(apis.DeleteUser).mockResolvedValue({ code: 0, data: { id: "U-003" } });
  vi.mocked(apis.RevealUserPassword).mockResolvedValue({ code: 0, data: { id: "U-007", password: "123456" } });
  vi.mocked(CurrentUser).mockReturnValue(null); // 缺省无会话：不持有查看密码权限
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/sys/account/list", name: "sys-account-list", component: List },
      { path: "/admin/sys/account/create", name: "sys-account-create", component: Create },
    ],
  });
}

const NOOP_PERM = { perm: {} };

/** 按授权清单显隐的 v-perm 指令桩（指令逻辑由 perm.spec 专测；这里只验证页面把正确的权限串绑到了按钮上） */
function permOf(granted: readonly string[]): Directive<HTMLElement, string> {
  return {
    mounted(el: HTMLElement, binding: DirectiveBinding<string>): void {
      if (!granted.includes("*") && !granted.includes(binding.value)) el.parentNode?.removeChild(el);
    },
  };
}

function resetModel(): void {
  const c = AccountController.Inst;
  c.Accounts = [];
  c.Loading = false;
  c.Acting = false;
  c.Revealing = false;
  c.Error = "";
  c.Roles = [];
  c.PendingLinks = [];
  c.LinkedEmployeeId = "";
  c.LinkedProfile = false;
  c.Username = "";
  c.DisplayName = "";
  c.Phone = "";
  c.Password = "";
  c.RoleIds = [];
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

type Wrapper = Awaited<ReturnType<typeof mountList>>["wrapper"];

/** 列表页：v-perm 用授权清单指令桩（缺省超管通配），Teleport 用 stub 使抽屉/弹窗可断言 */
async function mountList(perms: readonly string[] = ["*"]) {
  const router = freshRouter();
  await router.push("/admin/sys/account/list");
  await router.isReady();
  const wrapper = mount(List, {
    global: { plugins: [router], directives: { perm: permOf(perms) }, stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

/** 新建/编辑页：带 query 即编辑模式 */
async function mountCreate(query = "") {
  const router = freshRouter();
  await router.push(query ? `/admin/sys/account/create?id=${query}` : "/admin/sys/account/create");
  await router.isReady();
  const wrapper = mount(Create, {
    global: { plugins: [router], directives: NOOP_PERM },
  });
  await flushPromises();
  return { wrapper, router };
}

async function openDrawer(wrapper: Wrapper, index: number): Promise<void> {
  await wrapper.findAll(".data-table__row")[index]!.trigger("click");
  await flushPromises();
}

const ops = (wrapper: Wrapper, text: string) => wrapper.findAll(".doc-list__op").find((b) => b.text() === text)!;

const field = (wrapper: Wrapper, label: string) => wrapper.find(`input[aria-label="${label}"]`);

async function submit(wrapper: Wrapper): Promise<void> {
  await wrapper.find(".doc-create__submit").trigger("click");
  await flushPromises();
}

describe("账户列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("渲染全部账户行：账号/姓名/手机号/角色名顿号分隔 + 层级徽标与数值", async () => {
    const { wrapper } = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain("sunqi");
    expect(rows[0]!.text()).toContain("孙七");
    expect(rows[0]!.text()).toContain("18500000002");
    expect(rows[0]!.text()).toContain("管理层"); // StatusBadge 文案（层级 ≥ 2）
    expect(rows[0]!.text()).toContain("2 级");
    expect(rows[1]!.text()).toContain("非管理层");
    expect(rows[2]!.text()).toContain("ERP 管理员、ERP 专员"); // 多角色顿号分隔
    wrapper.unmount();
  });

  it("StatCard：账户总数 / 管理层账户 / 非管理层账户 / 可管理角色数", async () => {
    const { wrapper } = await mountList();
    const stats = wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""));
    expect(stats).toEqual(["账户总数3", "管理层账户2", "非管理层账户1", "可管理角色数2"]);
    wrapper.unmount();
  });

  it("层级筛选：管理层 / 非管理层（按派生的账户层级）", async () => {
    const { wrapper } = await mountList();
    // FilterBar 编辑态选中后须点「筛选」应用（两层筛选 v1.2-r13）
    await wrapper.find("select").setValue("management");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(2);

    await wrapper.find("select").setValue("non-management");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("zhangsan");
    wrapper.unmount();
  });

  it("创建时间排序：服务端排序重查（D24）", async () => {
    const { wrapper } = await mountList();
    await wrapper.find(".data-table__th.is-sortable").trigger("click"); // desc（最近优先）
    await flushPromises();
    expect(vi.mocked(apis.QueryAccounts).mock.lastCall?.[0]).toEqual({ field: "createdAt", order: "desc" });
    wrapper.unmount();
  });

  it("抽屉操作按权限显隐：user:edit → 编辑 + 重置密码；user:delete → 删除账户；无对应权限点不渲染", async () => {
    const viewer = await mountList(["user:list"]);
    await openDrawer(viewer.wrapper, 0);
    expect(viewer.wrapper.findAll(".doc-list__op")).toHaveLength(0);
    expect(viewer.wrapper.find(".doc-list__new").exists()).toBe(false); // 工具条「新建账户」绑 user:create
    viewer.wrapper.unmount();

    const editor = await mountList(["user:list", "user:edit"]);
    await openDrawer(editor.wrapper, 0);
    expect(editor.wrapper.findAll(".doc-list__op").map((b) => b.text())).toEqual(["编辑", "重置密码"]);
    expect(editor.wrapper.find(".doc-list__new").exists()).toBe(false);
    editor.wrapper.unmount();

    const creator = await mountList(["user:list", "user:delete"]);
    await openDrawer(creator.wrapper, 0);
    expect(creator.wrapper.findAll(".doc-list__op").map((b) => b.text())).toEqual(["删除账户"]);
    creator.wrapper.unmount();
  });

  it("抽屉 meta：账号/姓名/手机号/角色/层级/创建时间", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    const meta = wrapper.find(".doc-list__meta").text();
    expect(meta).toContain("sunqi");
    expect(meta).toContain("18500000002");
    expect(meta).toContain("ERP 管理员");
    expect(meta).toContain("管理层 · 2 级");
    wrapper.unmount();
  });

  it("编辑：跳新建页编辑模式（query.id）", async () => {
    const { wrapper, router } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "编辑").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("sys-account-create");
    expect(router.currentRoute.value.query).toEqual({ id: "U-003" });
    wrapper.unmount();
  });

  it("重置密码：确认弹窗 → ResetUserPassword → 结果弹窗显示随机新密码（不走 Toast）", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "重置密码").trigger("click");
    expect(wrapper.find(".form-dialog__body").text()).toContain("sunqi"); // 确认弹窗
    expect(vi.mocked(apis.ResetUserPassword)).not.toHaveBeenCalled(); // 确认前不发请求

    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.ResetUserPassword)).toHaveBeenCalledWith("U-003");
    const result = wrapper.find(".form-dialog__body").text();
    expect(result).toContain("135790"); // 随机 6 位数字明文（仅本次响应返回）
    expect(result).toContain("仅显示一次");
    expect(useToasts().items).toHaveLength(0); // 结果在弹窗内，不走 Toast

    await wrapper.find(".form-dialog__btn--primary").trigger("click"); // 我已记下
    expect(wrapper.find(".form-dialog").exists()).toBe(false);
    wrapper.unmount();
  });

  it("重置密码失败（8009 不在管理范围内）：错误在确认弹窗就地显示，不出结果弹窗", async () => {
    vi.mocked(apis.ResetUserPassword).mockResolvedValue({ code: 8009 });
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "重置密码").trigger("click");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(wrapper.find(".doc-list__receive-error").text()).toBe("该账户不在你的管理范围内");
    expect(wrapper.find(".sys-account__password").exists()).toBe(false);
    expect(useToasts().items).toHaveLength(0);
    wrapper.unmount();
  });

  it("操作进行中操作区禁点（Acting busy，防重复请求）", async () => {
    let resolveReset!: (v: { code: 0; data: { id: string; password: string } }) => void;
    vi.mocked(apis.ResetUserPassword).mockImplementation(
      () => new Promise((resolve) => { resolveReset = resolve as never; }),
    );
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "重置密码").trigger("click");
    await wrapper.find(".form-dialog__btn--primary").trigger("click"); // 请求挂起
    expect(wrapper.findAll(".doc-list__op").every((b) => (b.element as HTMLButtonElement).disabled)).toBe(true);
    resolveReset({ code: 0, data: { id: "U-003", password: "135790" } });
    await flushPromises();
    expect(wrapper.findAll(".doc-list__op").every((b) => (b.element as HTMLButtonElement).disabled)).toBe(false);
    wrapper.unmount();
  });

  it("删除确认：弹窗说明不可登录/单据保留 → 确认调 DeleteUser + Toast（info）+ 抽屉关闭", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "删除账户").trigger("click");
    expect(wrapper.find(".form-dialog__body").text()).toContain("删除后该账户不可登录，历史单据保留");
    expect(vi.mocked(apis.DeleteUser)).not.toHaveBeenCalled();

    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DeleteUser)).toHaveBeenCalledWith("U-003");
    expect(useToasts().items[0]).toMatchObject({ message: "账户已删除", type: "info" });
    expect(wrapper.find(".detail-drawer").exists()).toBe(false);
    wrapper.unmount();
  });

  it("删除失败（8009）：确认弹窗就地显示错误文案", async () => {
    vi.mocked(apis.DeleteUser).mockResolvedValue({ code: 8009 });
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "删除账户").trigger("click");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(wrapper.find(".doc-list__receive-error").text()).toBe("该账户不在你的管理范围内");
    expect(wrapper.find(".form-dialog").exists()).toBe(true); // 弹窗不关
    expect(useToasts().items).toHaveLength(0);
    wrapper.unmount();
  });

  it("列表为空：提示当前没有可管理的账户", async () => {
    vi.mocked(apis.QueryAccounts).mockResolvedValue({ code: 0, data: [] });
    const { wrapper } = await mountList();
    expect(wrapper.find(".data-table__empty").text()).toBe("当前没有可管理的账户");
    wrapper.unmount();
  });

  // ── 密码列（决议 16 / 领域 D39，仅超管） ──
  const SESSION: Omit<SessionUser, "permissions"> = {
    id: "U-001", username: "admin", displayName: "超级管理员", roleIds: ["role-superadmin"], dataScope: "all", level: 9,
  };
  /** 切换当前会话用户的权限（密码列的渲染条件读会话权限，与 v-perm 指令桩无关） */
  const loginAs = (permissions: readonly string[]): void => {
    vi.mocked(CurrentUser).mockReturnValue({ ...SESSION, permissions });
  };
  const headers = (wrapper: Wrapper) => wrapper.findAll(".data-table__th").map((th) => th.text());
  const secretOf = (wrapper: Wrapper, index: number) => wrapper.findAll(".sys-account__secret")[index]!;
  const eyeOf = (wrapper: Wrapper, index: number) => wrapper.findAll(".sys-account__eye")[index]!;

  it("密码列按权限渲染：不持有 user:reveal（业务经理型会话、无会话）→ 没有这一列，也没有眼睛按钮", async () => {
    loginAs(["menu:sys", "menu:sys-account", "user:list", "user:create", "user:edit", "user:delete"]);
    const manager = await mountList(["user:list", "user:edit"]);
    expect(headers(manager.wrapper).some((h) => h.startsWith("密码"))).toBe(false);
    expect(manager.wrapper.findAll(".sys-account__eye")).toHaveLength(0);
    manager.wrapper.unmount();

    vi.mocked(CurrentUser).mockReturnValue(null); // 没有会话就没有密码列——v-perm 桩通配不等于会话权限
    const anonymous = await mountList(["*"]);
    expect(headers(anonymous.wrapper).some((h) => h.startsWith("密码"))).toBe(false);
    anonymous.wrapper.unmount();
  });

  it("持有 user:reveal（超管）：密码列在手机号之后、表头带标注、默认掩码，每行一个眼睛；点击之前不取回", async () => {
    loginAs(["*"]);
    const { wrapper } = await mountList();
    // H3b：工号/工作状态列随雇员实体化迁往 HRM 员工档案页（账号侧过渡列删除）
    expect(headers(wrapper).slice(0, 5)).toEqual(["账号", "姓名", "手机号", "密码（密码查看功能仅用于测试员工账号）", "角色"]);
    expect(wrapper.findAll(".sys-account__secret-text").map((n) => n.text())).toEqual(["******", "******", "******"]);
    expect(wrapper.findAll(".sys-account__eye").map((b) => b.attributes("aria-label"))).toEqual([
      "显示 sunqi 的密码", "显示 zhangsan 的密码", "显示 multi 的密码",
    ]);
    expect(vi.mocked(apis.RevealUserPassword)).not.toHaveBeenCalled(); // 密码不随列表下发
    wrapper.unmount();
  });

  it("点击眼睛 → RevealUserPassword(id) → 显示明文并切换为闭眼；再点恢复掩码且不重复请求；点击不打开抽屉", async () => {
    loginAs(["*"]);
    const { wrapper } = await mountList();
    await eyeOf(wrapper, 1).trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.RevealUserPassword)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apis.RevealUserPassword)).toHaveBeenCalledWith("U-007");
    expect(secretOf(wrapper, 1).text()).toBe("123456");
    expect(secretOf(wrapper, 0).text()).toBe("******"); // 其它行不受影响
    expect(eyeOf(wrapper, 1).attributes("aria-label")).toBe("隐藏 zhangsan 的密码");
    expect(wrapper.find(".detail-drawer").exists()).toBe(false); // 未触发行点击

    await eyeOf(wrapper, 1).trigger("click");
    await flushPromises();
    expect(secretOf(wrapper, 1).text()).toBe("******");
    expect(eyeOf(wrapper, 1).attributes("aria-label")).toBe("显示 zhangsan 的密码");
    expect(vi.mocked(apis.RevealUserPassword)).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("查看失败（8009）：Toast 显示错误文案，保持掩码", async () => {
    vi.mocked(apis.RevealUserPassword).mockResolvedValue({ code: 8009 });
    loginAs(["*"]);
    const { wrapper } = await mountList();
    await eyeOf(wrapper, 0).trigger("click");
    await flushPromises();
    expect(secretOf(wrapper, 0).text()).toBe("******");
    expect(useToasts().items[0]).toMatchObject({ message: "该账户不在你的管理范围内", type: "error" });
    wrapper.unmount();
  });

  it("列表重查后已显示的明文恢复掩码；请求进行中眼睛禁点（防重复请求）", async () => {
    loginAs(["*"]);
    const { wrapper } = await mountList();
    await eyeOf(wrapper, 0).trigger("click");
    await flushPromises();
    expect(secretOf(wrapper, 0).text()).toBe("123456");

    await AccountController.Inst.LoadAccounts(); // 任一命令成功后的整体重查
    await flushPromises();
    expect(secretOf(wrapper, 0).text()).toBe("******");

    let resolveReveal!: (v: { code: 0; data: { id: string; password: string } }) => void;
    vi.mocked(apis.RevealUserPassword).mockImplementation(
      () => new Promise((resolve) => { resolveReveal = resolve as never; }),
    );
    await eyeOf(wrapper, 0).trigger("click"); // 请求挂起
    expect(wrapper.findAll(".sys-account__eye").every((b) => (b.element as HTMLButtonElement).disabled)).toBe(true);
    resolveReveal({ code: 0, data: { id: "U-003", password: "654321" } });
    await flushPromises();
    expect(wrapper.findAll(".sys-account__eye").every((b) => (b.element as HTMLButtonElement).disabled)).toBe(false);
    wrapper.unmount();
  });
});

describe("账户新建/编辑页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("校验拦截：逐项提示账号格式 / 密码策略 / 姓名必填 / 手机号格式，全部不发请求", async () => {
    const { wrapper } = await mountCreate();
    await submit(wrapper); // 空表单
    expect(wrapper.find(".doc-create__error").text()).toContain("账号须为 3~20 位字母、数字或下划线");

    await field(wrapper, "账号").setValue("ab"); // 不足 3 位
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toContain("账号须为 3~20 位");

    await field(wrapper, "账号").setValue("newuser");
    await field(wrapper, "初始密码").setValue("123"); // 不足 6 位
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toContain("密码须为 6~32 位且不含空白字符");

    await field(wrapper, "初始密码").setValue("abc123");
    await submit(wrapper); // 姓名为空
    expect(wrapper.find(".doc-create__error").text()).toContain("请输入姓名");

    await field(wrapper, "姓名").setValue("新人");
    await submit(wrapper); // 手机号为空
    expect(wrapper.find(".doc-create__error").text()).toContain("请输入手机号");

    await field(wrapper, "手机号").setValue("12345"); // 本地拦截：格式不对不发请求
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toContain("手机号格式不正确");
    expect(vi.mocked(apis.CreateUser)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("角色复选框只列可管理的角色（query.list(\"roles\") 返回项），可多选；超管角色不提供（不可新建/转授）", async () => {
    vi.mocked(apis.QueryRoles).mockResolvedValue({
      code: 0,
      data: [...MOCK_ROLES, { id: "role-superadmin", name: "超级管理员", level: 9, permissions: ["*"], dataScope: "all", deleted: false, createdAt: 1700000002000, updatedAt: 1700000002000 }],
    });
    const { wrapper } = await mountCreate();
    const labels = wrapper.findAll(".sys-account__role").map((l) => l.text());
    expect(labels).toHaveLength(2);
    expect(labels[0]).toContain("ERP 管理员");
    expect(labels[0]).toContain("管理层 · 2 级");
    expect(labels[1]).toContain("ERP 专员");
    expect(labels.some((l) => l.includes("超级管理员"))).toBe(false);

    const boxes = wrapper.findAll(".sys-account__role input");
    await boxes[0]!.setValue(true);
    await boxes[1]!.setValue(true);
    expect(AccountController.Inst.RoleIds).toEqual(["role-erp-admin", "role-erp-clerk"]);
    await boxes[0]!.setValue(false);
    expect(AccountController.Inst.RoleIds).toEqual(["role-erp-clerk"]);
    wrapper.unmount();
  });

  it("提交参数组装：账号/姓名/手机号 trim + 明文初始密码 + 勾选的角色 → 成功 Toast 并跳回列表", async () => {
    const { wrapper, router } = await mountCreate();
    await field(wrapper, "账号").setValue("  newuser ");
    await field(wrapper, "姓名").setValue(" 新人 ");
    await field(wrapper, "手机号").setValue(" 18500000099 ");
    await field(wrapper, "初始密码").setValue("abc123");
    const boxes = wrapper.findAll(".sys-account__role input");
    await boxes[1]!.setValue(true);
    await boxes[0]!.setValue(true);
    await submit(wrapper);
    expect(vi.mocked(apis.CreateUser)).toHaveBeenCalledWith({
      username: "newuser",
      password: "abc123",
      displayName: "新人",
      phone: "18500000099",
      roleIds: ["role-erp-clerk", "role-erp-admin"], // 按勾选先后
    });
    expect(router.currentRoute.value.name).toBe("sys-account-list");
    expect(useToasts().items.some((t) => t.message === "账户 newuser 创建成功")).toBe(true);
    wrapper.unmount();
  });

  it("服务端拒绝（8010 角色不可分配）：文案取 ERROR_MESSAGES 显示在表单顶部", async () => {
    vi.mocked(apis.CreateUser).mockResolvedValue({ code: 8010 });
    const { wrapper } = await mountCreate();
    await field(wrapper, "账号").setValue("newuser");
    await field(wrapper, "姓名").setValue("新人");
    await field(wrapper, "手机号").setValue("18500000099");
    await field(wrapper, "初始密码").setValue("abc123");
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toBe("所选角色不存在或不在你的管理范围内");
    wrapper.unmount();
  });

  it("编辑模式（query.id）：回填表单，账号只读、无初始密码项，提交走 UpdateUser（不含账号与密码）", async () => {
    const { wrapper, router } = await mountCreate("U-003");
    expect(wrapper.find(".doc-create__title").text()).toBe("编辑账户");
    const username = field(wrapper, "账号");
    expect((username.element as HTMLInputElement).value).toBe("sunqi"); // 回填
    expect(username.attributes("readonly")).toBeDefined(); // 创建后不可修改（D33）
    expect((field(wrapper, "姓名").element as HTMLInputElement).value).toBe("孙七");
    expect((field(wrapper, "手机号").element as HTMLInputElement).value).toBe("18500000002");
    expect(field(wrapper, "初始密码").exists()).toBe(false); // 编辑不提供改密

    const boxes = wrapper.findAll(".sys-account__role input");
    expect((boxes[0]!.element as HTMLInputElement).checked).toBe(true); // ERP 管理员
    expect((boxes[1]!.element as HTMLInputElement).checked).toBe(false);

    await field(wrapper, "姓名").setValue("孙七七");
    await boxes[1]!.setValue(true);
    await submit(wrapper);
    expect(vi.mocked(apis.UpdateUser)).toHaveBeenCalledWith({
      id: "U-003",
      displayName: "孙七七",
      phone: "18500000002",
      roleIds: ["role-erp-admin", "role-erp-clerk"],
    });
    expect(vi.mocked(apis.CreateUser)).not.toHaveBeenCalled();
    expect(router.currentRoute.value.name).toBe("sys-account-list");
    expect(useToasts().items.some((t) => t.message === "账户 sunqi 已更新")).toBe(true);
    wrapper.unmount();
  });

  it("已关联员工档案的账户：编辑页姓名/手机号只读并提示以员工档案为准", async () => {
    vi.mocked(apis.QueryAccounts).mockResolvedValue({
      code: 0,
      data: MOCK_ACCOUNTS.map((a) => (a.id === "U-003" ? { ...a, linkedEmployeeId: "EE-0003" } : a)),
    });
    const { wrapper } = await mountCreate("U-003");
    expect(field(wrapper, "姓名").attributes("readonly")).toBeDefined();
    expect(field(wrapper, "手机号").attributes("readonly")).toBeDefined();
    expect(wrapper.find(".doc-create__hint").text()).toContain("以员工档案为准");
    wrapper.unmount();
  });

  it("编辑模式找不到账户：提示可能已被删除或不在管理范围内", async () => {
    const { wrapper } = await mountCreate("U-999");
    expect(wrapper.find(".doc-create__error").text()).toBe("未找到账户 U-999（可能已被删除或不在你的管理范围内）");
    wrapper.unmount();
  });
});
