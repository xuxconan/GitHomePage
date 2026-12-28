// 角色域页面（D7，d7-hrm-pages.md §4.3/§4.4）：列表（筛选/目录行组装成树/抽屉权限清单/删除确认）+ 新建/编辑
//（层级下拉上限/置灰/父子联动/依赖联动/取消菜单点级联/克隆预检/提交参数/编辑回填）。
// mock apis 层与当前登录用户（Login 域 CurrentUser），controller 走真实实例——权限树与勾选联动是真实逻辑。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import List from "@/modules/Admin/modules/SYS/modules/Role/views/List.vue";
import Create from "@/modules/Admin/modules/SYS/modules/Role/views/Create.vue";
import RoleController from "@/modules/Admin/modules/SYS/modules/Role/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";
import { CurrentUser } from "@/modules/Admin/modules/Login/apis";

import type { PermissionDef, Role, SessionUser } from "@/modules/Admin/modules/Server/core";

/** 精简权限目录（形状同服务端 PERMISSION_CATALOG：扁平数组 + parent，顺序即树的先序）——
 *  ERP 两个业务域 + SYS 三组，覆盖管理类、超管专属、跨树枝依赖 */
function def(
  code: string,
  name: string,
  parent: string | null,
  kind: PermissionDef["kind"],
  extra: Partial<PermissionDef> = {},
): PermissionDef {
  return { code, name, parent, kind, management: false, superadminOnly: false, dependsOn: [], ...extra };
}

const MOCK_PERMISSIONS: PermissionDef[] = [
  def("menu:erp", "ERP 系统", null, "menu"),
  def("menu:erp-purchase", "采购管理", "menu:erp", "menu", { dependsOn: ["po:list"] }),
  def("po:list", "采购单列表", "menu:erp-purchase", "page"),
  def("po:create", "新建采购单", "menu:erp-purchase", "api"),
  def("menu:erp-sales", "销售管理", "menu:erp", "menu", { dependsOn: ["so:list"] }),
  def("so:list", "销售单列表", "menu:erp-sales", "page"),
  def("menu:sys", "SYS 系统", null, "menu", { management: true }), // D40：SYS 菜单点归管理类——层级 1 勾不到
  def("menu:sys-account", "账户管理", "menu:sys", "menu", { management: true, dependsOn: ["user:list", "role:list"] }),
  def("user:list", "账户列表", "menu:sys-account", "page", { management: true }),
  def("menu:sys-role", "角色管理", "menu:sys", "menu", { management: true, dependsOn: ["role:list", "permission:list"] }),
  def("role:list", "角色列表", "menu:sys-role", "page", { management: true }),
  def("menu:sys-permission", "权限管理", "menu:sys", "menu", { superadminOnly: true, dependsOn: ["permission:list"] }),
  def("permission:list", "权限查询", "menu:sys-permission", "page"),
  def("sys:reset", "重置演示数据", "menu:sys", "api", { superadminOnly: true }),
];

function makeRole(partial: Partial<Role> & { id: string }): Role {
  return {
    name: "角色",
    level: 1,
    permissions: [],
    dataScope: "own",
    deleted: false,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...partial,
  };
}

const MOCK_ROLES: Role[] = [
  // 权限集合故意乱序存放：抽屉清单须按权限树重排后再列出
  makeRole({
    id: "role-erp-admin", name: "ERP 管理员", level: 2, dataScope: "all",
    permissions: ["so:list", "po:create", "menu:erp", "menu:erp-sales", "menu:erp-purchase", "po:list"],
  }),
  makeRole({
    id: "role-erp-clerk", name: "ERP 专员", level: 1,
    permissions: ["menu:erp", "menu:erp-purchase", "po:list", "po:create"],
    createdAt: 1700000001000,
  }),
];

/** 业务经理型操作者：层级 3，持有目录内除超管专属以外的全部权限点（非通配） */
const OPS_MANAGER: SessionUser = {
  id: "U-002", username: "zhaoliu", displayName: "赵六", roleIds: ["role-ops-manager"],
  permissions: MOCK_PERMISSIONS.filter((p) => !p.superadminOnly).map((p) => p.code),
  dataScope: "all", level: 3,
};

/** 超管：通配 ["*"]、层级 9——超管专属节点照样不可授予 */
const SUPER_ADMIN: SessionUser = {
  id: "U-001", username: "admin", displayName: "超级管理员", roleIds: ["role-superadmin"],
  permissions: ["*"], dataScope: "all", level: 9,
};

/** ERP 管理员型操作者：层级 2，不持有销售权限（授权上限的用例） */
const ERP_ADMIN: SessionUser = {
  ...OPS_MANAGER,
  id: "U-003", username: "sunqi", displayName: "孙七", roleIds: ["role-erp-admin"], level: 2,
  permissions: ["menu:erp", "menu:erp-purchase", "po:list", "po:create", "menu:sys", "menu:sys-account", "user:list", "menu:sys-role", "role:list", "permission:list"],
};

vi.mock("@/modules/Admin/modules/SYS/modules/Role/apis", () => ({
  QueryRoles: vi.fn(),
  QueryPermissions: vi.fn(),
  QueryPositions: vi.fn(),
  QueryDeptScopes: vi.fn(),
  BindRolePosition: vi.fn(),
  CreateRole: vi.fn(),
  UpdateRole: vi.fn(),
  DeleteRole: vi.fn(),
}));

vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  CurrentUser: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/SYS/modules/Role/apis";

/** 切换当前登录用户（会话快照：权限并集 + 层级） */
function loginAs(user: SessionUser): void {
  vi.mocked(CurrentUser).mockReturnValue(user);
}

function restubApis(): void {
  vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: MOCK_ROLES });
  vi.mocked(apis.QueryPermissions).mockResolvedValue({ code: 0, data: MOCK_PERMISSIONS });
  vi.mocked(apis.QueryPositions).mockResolvedValue({ code: 0, data: [] });
  vi.mocked(apis.QueryDeptScopes).mockResolvedValue({ code: 0, data: [] });
  vi.mocked(apis.CreateRole).mockResolvedValue({ code: 0, data: { id: "ROLE-0001" } });
  vi.mocked(apis.UpdateRole).mockResolvedValue({ code: 0, data: { id: "role-erp-clerk" } });
  vi.mocked(apis.DeleteRole).mockResolvedValue({ code: 0, data: { id: "role-erp-admin" } });
  loginAs(OPS_MANAGER);
}

function freshRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/sys/role/list", name: "sys-role-list", component: List },
      { path: "/admin/sys/role/create", name: "sys-role-create", component: Create },
    ],
  });
}

const NOOP_PERM = { perm: {} }; // 指令逻辑由 perm.spec 专测，此处注入空指令防解析告警

function resetModel(): void {
  const c = RoleController.Inst;
  c.Roles = [];
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
  c.Permissions = [];
  c.PermissionTree = [];
  c.RoleName = "";
  c.RoleLevel = 0;
  c.DataScope = "own";
  c.Checked = [];
  c.Submitting = false;
  c.CreateError = "";
  useToasts().items.length = 0;
}

async function mountList() {
  const router = freshRouter();
  await router.push("/admin/sys/role/list");
  await router.isReady();
  const wrapper = mount(List, {
    global: { plugins: [router], directives: NOOP_PERM, stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

async function mountCreate(query = "") {
  const router = freshRouter();
  await router.push(query ? `/admin/sys/role/create?id=${query}` : "/admin/sys/role/create");
  await router.isReady();
  const wrapper = mount(Create, {
    global: { plugins: [router], directives: NOOP_PERM },
  });
  await flushPromises();
  return { wrapper, router };
}

type Wrapper = Awaited<ReturnType<typeof mountList>>["wrapper"];

async function openDrawer(wrapper: Wrapper, index: number): Promise<void> {
  await wrapper.findAll(".data-table__row")[index]!.trigger("click");
  await flushPromises();
}

const ops = (wrapper: Wrapper, text: string) => wrapper.findAll(".doc-list__op").find((b) => b.text() === text)!;

const box = (wrapper: Wrapper, code: string) => wrapper.find(`input[aria-label="${code}"]`);
const isChecked = (wrapper: Wrapper, code: string) => (box(wrapper, code).element as HTMLInputElement).checked;

/** 勾选 / 取消权限点（经复选框 change 事件走 controller.SetChecked，含全部联动） */
async function check(wrapper: Wrapper, code: string): Promise<void> {
  await box(wrapper, code).setValue(true);
}

async function uncheck(wrapper: Wrapper, code: string): Promise<void> {
  await box(wrapper, code).setValue(false);
}

/** 选层级（下拉 change → controller.PickLevel） */
async function pickLevel(wrapper: Wrapper, level: string): Promise<void> {
  await wrapper.find('select[aria-label="层级"]').setValue(level);
}

async function submit(wrapper: Wrapper): Promise<void> {
  await wrapper.find(".doc-create__submit").trigger("click");
  await flushPromises();
}

describe("角色列表页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("渲染全部角色行：名称/层级徽标与数值/数据范围/权限数", async () => {
    const { wrapper } = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("ERP 管理员");
    expect(rows[0]!.text()).toContain("管理层"); // StatusBadge 文案（层级 ≥ 2）
    expect(rows[0]!.text()).toContain("2 级");
    expect(rows[0]!.text()).toContain("全部");
    expect(rows[0]!.text()).toContain("6"); // 权限数
    expect(rows[1]!.text()).toContain("非管理层");
    expect(rows[1]!.text()).toContain("仅本人");
    wrapper.unmount();
  });

  it("StatCard：角色总数 / 管理层角色 / 非管理层角色 / 权限点总数", async () => {
    const { wrapper } = await mountList();
    const stats = wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""));
    expect(stats).toEqual(["角色总数2", "管理层角色1", "非管理层角色1", "权限点总数14"]);
    wrapper.unmount();
  });

  it("层级筛选：管理层 / 非管理层", async () => {
    const { wrapper } = await mountList();
    // FilterBar 编辑态选中后须点「筛选」应用（两层筛选 v1.2-r13）
    await wrapper.find("select").setValue("management");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("ERP 管理员");

    await wrapper.find("select").setValue("non-management");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("ERP 专员");
    wrapper.unmount();
  });

  it("目录行组装成树：系统 → 业务域 → 权限点（按 parent，d7 §4.4）", async () => {
    const { wrapper } = await mountList();
    const tree = RoleController.Inst.PermissionTree;
    expect(tree.map((n) => n.def.code)).toEqual(["menu:erp", "menu:sys"]);
    expect(tree[0]!.children.map((n) => n.def.code)).toEqual(["menu:erp-purchase", "menu:erp-sales"]);
    expect(tree[0]!.children[0]!.children.map((n) => n.def.code)).toEqual(["po:list", "po:create"]);
    // SYS：三个菜单组 + 直挂系统下的重置演示数据
    expect(tree[1]!.children.map((n) => n.def.code)).toEqual(["menu:sys-account", "menu:sys-role", "menu:sys-permission", "sys:reset"]);
    expect(tree[1]!.children[1]!.children.map((n) => n.def.code)).toEqual(["role:list"]);
    wrapper.unmount();
  });

  it("抽屉权限清单：按权限树三级只列出名称（决议 21：编码不显示；乱序存放的权限集合按树重排）", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0); // ERP 管理员
    const lines = wrapper.findAll(".sys-role__perm");
    expect(lines.map((l) => l.text().replace(/\s+/g, ""))).toEqual([
      "ERP系统",
      "采购管理",
      "采购单列表",
      "新建采购单",
      "销售管理",
      "销售单列表",
    ]);
    expect(lines.map((l) => l.classes().filter((c) => c.startsWith("is-depth-")))).toEqual([
      ["is-depth-0"], ["is-depth-1"], ["is-depth-2"], ["is-depth-2"], ["is-depth-1"], ["is-depth-2"],
    ]);
    expect(wrapper.find(".sys-role__perms").text()).not.toContain("po:list"); // 编码不显示
    wrapper.unmount();
  });

  it("抽屉 meta：角色名称/层级/数据范围/权限数/创建时间", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    const meta = wrapper.find(".doc-list__meta").text();
    expect(meta).toContain("ERP 管理员");
    expect(meta).toContain("管理层 · 2 级");
    expect(meta).toContain("全部");
    wrapper.unmount();
  });

  it("编辑：跳新建页编辑模式（query.id）", async () => {
    const { wrapper, router } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "编辑").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("sys-role-create");
    expect(router.currentRoute.value.query).toEqual({ id: "role-erp-admin" });
    wrapper.unmount();
  });

  it("删除确认：确认调 DeleteRole + Toast（info）+ 整体重查 + 抽屉关闭", async () => {
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "删除角色").trigger("click");
    expect(wrapper.find(".form-dialog__body").text()).toContain("确认删除角色");
    expect(vi.mocked(apis.DeleteRole)).not.toHaveBeenCalled();

    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DeleteRole)).toHaveBeenCalledWith("role-erp-admin");
    expect(vi.mocked(apis.QueryRoles).mock.calls.length).toBeGreaterThanOrEqual(2); // 成功后整体重查
    expect(useToasts().items[0]).toMatchObject({ message: "角色已删除", type: "info" });
    expect(wrapper.find(".detail-drawer").exists()).toBe(false);
    wrapper.unmount();
  });

  it("删除被账户引用的角色（8019）：确认弹窗就地提示，抽屉不关", async () => {
    vi.mocked(apis.DeleteRole).mockResolvedValue({ code: 8019 });
    const { wrapper } = await mountList();
    await openDrawer(wrapper, 0);
    await ops(wrapper, "删除角色").trigger("click");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(wrapper.find(".doc-list__receive-error").text()).toBe("该角色已被账户引用，不能删除");
    expect(wrapper.find(".form-dialog").exists()).toBe(true);
    expect(useToasts().items).toHaveLength(0);
    wrapper.unmount();
  });

  it("列表为空：提示当前没有可管理的角色", async () => {
    vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: [] });
    const { wrapper } = await mountList();
    expect(wrapper.find(".data-table__empty").text()).toBe("当前没有可管理的角色");
    wrapper.unmount();
  });
});

describe("角色新建/编辑页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  const levelOptions = (wrapper: Wrapper) =>
    wrapper.findAll('select[aria-label="层级"] option').map((o) => o.attributes("value"));

  it("层级下拉上限：1 ~ 操作者层级 − 1（新层级须严格低于自己）", async () => {
    const manager = await mountCreate(); // 业务经理：层级 3
    expect(levelOptions(manager.wrapper)).toEqual(["", "1", "2"]);
    manager.wrapper.unmount();

    loginAs(SUPER_ADMIN); // 超管：层级 9
    const admin = await mountCreate();
    expect(levelOptions(admin.wrapper)).toEqual(["", "1", "2", "3", "4", "5", "6", "7", "8"]);
    admin.wrapper.unmount();
  });

  it("数据范围：全部 / 仅本人可选，「部门」标规划中并禁用", async () => {
    const { wrapper } = await mountCreate();
    const options = wrapper.findAll('select[aria-label="数据范围"] option');
    expect(options.map((o) => o.text())).toEqual(["全部", "仅本人", "部门（规划中）"]);
    expect(options[2]!.attributes("disabled")).toBeDefined();
    expect((wrapper.find('select[aria-label="数据范围"]').element as HTMLSelectElement).value).toBe("own"); // 默认最小授权
    wrapper.unmount();
  });

  it("不可授予的节点整枝不渲染（决议 19）：操作者没有的、超管专属的、层级不足的管理类全部隐藏", async () => {
    loginAs(ERP_ADMIN); // 不持有销售权限
    const erp = await mountCreate();
    await pickLevel(erp.wrapper, "2"); // 管理类需层级 ≥ 2 才显示
    expect(box(erp.wrapper, "so:list").exists()).toBe(false); // 操作者没有的权限点
    expect(box(erp.wrapper, "menu:erp-sales").exists()).toBe(false); // 其上级菜单组连带隐藏
    expect(box(erp.wrapper, "menu:sys-permission").exists()).toBe(false); // 超管专属
    expect(box(erp.wrapper, "sys:reset").exists()).toBe(false);
    expect(box(erp.wrapper, "po:list").exists()).toBe(true);
    const po = box(erp.wrapper, "po:list");
    expect((po.element as HTMLInputElement).disabled).toBe(false);
    erp.wrapper.unmount();

    // 超管通配拥有全部权限点，但超管专属节点照样整枝隐藏
    loginAs(SUPER_ADMIN);
    const admin = await mountCreate();
    expect(box(admin.wrapper, "sys:reset").exists()).toBe(false);
    expect(box(admin.wrapper, "so:list").exists()).toBe(true);
    admin.wrapper.unmount();
  });

  it("授予守卫（决议 19）：层级 < 2 时管理类整组不渲染（含 menu:sys——D40 后 SYS 菜单点也是管理类），改到 ≥ 2 恢复", async () => {
    const { wrapper } = await mountCreate();
    const management = ["menu:sys", "menu:sys-account", "user:list", "menu:sys-role", "role:list", "permission:list"];
    expect(management.every((c) => !box(wrapper, c).exists())).toBe(true); // 未选层级：SYS 整块隐藏
    expect(box(wrapper, "po:list").exists()).toBe(true); // 非管理类不受影响
    await pickLevel(wrapper, "1");
    expect(management.every((c) => !box(wrapper, c).exists())).toBe(true);
    await pickLevel(wrapper, "2");
    expect(management.every((c) => box(wrapper, c).exists())).toBe(true); // 层级 ≥ 2：SYS 块整体恢复
    await pickLevel(wrapper, "1");
    expect(management.every((c) => !box(wrapper, c).exists())).toBe(true);
    wrapper.unmount();
  });

  it("层级下调到 2 以下：已勾选的管理类节点被剪掉但保留在表单态——提交被授予守卫预检拦截；恢复层级后节点与勾选都在", async () => {
    const { wrapper } = await mountCreate();
    await pickLevel(wrapper, "2");
    await check(wrapper, "role:list"); // 带出 menu:sys / menu:sys-role / permission:list
    expect(RoleController.Inst.Checked).toEqual(["menu:sys", "menu:sys-role", "role:list", "permission:list"]);
    await pickLevel(wrapper, "1");
    for (const code of ["menu:sys", "menu:sys-role", "role:list", "permission:list"]) {
      expect(box(wrapper, code).exists()).toBe(false); // 节点剪掉不渲染
    }

    await wrapper.find('input[aria-label="角色名称"]').setValue("新角色");
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toBe("账户与角色管理权限只能授予层级不低于 2 的角色"); // 表单态仍在，预检兜底
    expect(vi.mocked(apis.CreateRole)).not.toHaveBeenCalled();

    await pickLevel(wrapper, "2"); // 恢复层级：节点重新出现且勾选保留
    expect(isChecked(wrapper, "role:list")).toBe(true);

    // 在层级 2 下逐项取消，再调回层级 1 提交成功（权限集合为空）
    await uncheck(wrapper, "role:list"); // 级联取消 menu:sys-role 与其依赖位 permission:list；悬空的 menu:sys 自动取消（决议 21）
    expect(RoleController.Inst.Checked).toEqual(["permission:list"]);
    await uncheck(wrapper, "permission:list");
    expect(RoleController.Inst.Checked).toEqual([]); // 无勾选子内容的 menu:sys 已随悬空消除自动取消
    await pickLevel(wrapper, "1");
    await submit(wrapper);
    expect(vi.mocked(apis.CreateRole)).toHaveBeenCalledWith({
      name: "新角色", level: 1, dataScope: "own", permissions: [],
    });
    wrapper.unmount();
  });

  it("混合树（决议 19）：节点只显示名称、依赖权限显示在所依赖它的权限子树里并带「依赖」标识，分组可折叠", async () => {
    const { wrapper } = await mountCreate();
    await pickLevel(wrapper, "2"); // 管理类需层级 ≥ 2 才渲染（未选层级时 SYS 块整体剪枝）
    const nodes = wrapper.findAll(".sys-role__node");
    // 业务经理（层级 3）可授予 12 项；menu:sys-account 与 menu:sys-role 的子树各多一行依赖项 → 13 行
    expect(nodes).toHaveLength(13);
    expect(nodes[0]!.text()).toContain("ERP 系统"); // 无编码、无管理类/超管专属标记
    expect(nodes[0]!.text()).not.toContain("menu:erp");
    expect(nodes.find((n) => n.text().includes("账户列表"))!.text()).not.toContain("管理类");

    // role:list 出现两次：menu:sys-account 子树的依赖位（带「依赖」标识）与 menu:sys-role 子树的树位（不带）
    const depRole = nodes.find((n) => n.text().includes("依赖") && n.text().includes("角色列表"))!;
    expect(depRole.text()).toContain("依赖");
    const treeRole = nodes.filter((n) => n.text().includes("角色列表")).find((n) => !n.text().includes("依赖"))!;
    expect(treeRole).toBeDefined();
    expect(nodes.filter((n) => n.text().includes("权限查询")).every((n) => n.text().includes("依赖"))).toBe(true); // permission:list 只以依赖位出现

    // 折叠 ERP 系统：其下 5 个节点隐藏，再次点击展开
    const toggle = wrapper.find(".sys-role__toggle:not(.is-blank)");
    await toggle.trigger("click");
    expect(wrapper.findAll(".sys-role__node")).toHaveLength(13 - 5);
    expect(box(wrapper, "po:list").exists()).toBe(false);
    await toggle.trigger("click");
    expect(wrapper.findAll(".sys-role__node")).toHaveLength(13);
    wrapper.unmount();
  });

  it("同一权限多处出现勾选同步（决议 19）：勾/取消依赖位的 role:list，树位的 role:list 同步勾选（本质同一编码）", async () => {
    const { wrapper } = await mountCreate();
    await pickLevel(wrapper, "2");
    await check(wrapper, "role:list"); // 第一处 = menu:sys-account 子树的依赖位
    expect(isChecked(wrapper, "role:list")).toBe(true);
    const boxes = wrapper.findAll('input[aria-label="role:list"]');
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => (b.element as HTMLInputElement).checked)).toBe(true); // 两处同步
    await uncheck(wrapper, "role:list");
    expect(boxes.every((b) => (b.element as HTMLInputElement).checked)).toBe(false);
    wrapper.unmount();
  });

  it("父子联动：勾选权限点带勾上级菜单点（系统菜单点、业务域菜单点）及其依赖", async () => {
    const { wrapper } = await mountCreate();
    await check(wrapper, "po:create");
    // 上级 menu:erp-purchase 依赖 po:list：带勾上级时它的依赖一并带出
    expect(RoleController.Inst.Checked).toEqual(["menu:erp", "menu:erp-purchase", "po:list", "po:create"]);
    expect(isChecked(wrapper, "menu:erp")).toBe(true);
    expect(isChecked(wrapper, "menu:erp-purchase")).toBe(true);
    expect(isChecked(wrapper, "po:list")).toBe(true);
    wrapper.unmount();
  });

  it("自动带勾只在可授予范围内生效：上级菜单组超管专属时不带出", async () => {
    const { wrapper } = await mountCreate();
    await pickLevel(wrapper, "2"); // permission:list 渲染在 menu:sys-role 的依赖位（menu:sys-permission 整枝隐藏）
    await check(wrapper, "permission:list");
    expect(RoleController.Inst.Checked).toEqual(["permission:list"]); // 上级 menu:sys-permission 超管专属，带不出来
    wrapper.unmount();
  });

  it("依赖联动：勾 menu:sys-role 带出 role:list 与 permission:list；取消任一依赖则 menu:sys-role 取消，悬空的 menu:sys 随之自动取消", async () => {
    const first = await mountCreate();
    await pickLevel(first.wrapper, "2"); // menu:sys-role 是管理类，须层级 ≥ 2
    await check(first.wrapper, "menu:sys-role");
    expect(RoleController.Inst.Checked).toEqual(["menu:sys", "menu:sys-role", "role:list", "permission:list"]);
    await uncheck(first.wrapper, "permission:list");
    expect(RoleController.Inst.Checked).toEqual([]); // menu:sys-role 连同其下级被级联取消；menu:sys 悬空自动取消（决议 21）
    first.wrapper.unmount();

    const second = await mountCreate();
    await pickLevel(second.wrapper, "2");
    await check(second.wrapper, "menu:sys-role");
    await uncheck(second.wrapper, "role:list");
    expect(RoleController.Inst.Checked).toEqual(["permission:list"]); // menu:sys-role 与悬空的 menu:sys 取消，permission:list 保留
    second.wrapper.unmount();
  });

  it("取消菜单点：级联取消它在树上的全部下级，悬空的 ERP 系统菜单点随之自动取消（决议 21）", async () => {
    const { wrapper } = await mountCreate();
    await check(wrapper, "po:create");
    await uncheck(wrapper, "menu:erp-purchase");
    expect(RoleController.Inst.Checked).toEqual([]); // po:list / po:create 随菜单点取消；menu:erp 子内容全空自动取消
    wrapper.unmount();
  });

  it("校验拦截：角色名称必填、层级必选，不发请求", async () => {
    const { wrapper } = await mountCreate();
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toBe("请输入角色名称");
    await wrapper.find('input[aria-label="角色名称"]').setValue("车间班组");
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toBe("角色层级不合法");
    expect(vi.mocked(apis.CreateRole)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("克隆预检：勾选结果与操作者自己的权限完全相同 → 提交前拦截，不发请求", async () => {
    loginAs({ ...OPS_MANAGER, level: 2, permissions: ["menu:erp", "menu:erp-purchase", "po:list", "po:create"] });
    const { wrapper } = await mountCreate();
    await wrapper.find('input[aria-label="角色名称"]').setValue("克隆角色");
    await pickLevel(wrapper, "1");
    await check(wrapper, "po:create"); // 带出 menu:erp / menu:erp-purchase / po:list → 与操作者权限完全相同
    await submit(wrapper);
    expect(vi.mocked(apis.CreateRole)).not.toHaveBeenCalled();
    expect(wrapper.find(".doc-create__error").text()).toBe("不能创建与自己权限完全相同的角色");
    wrapper.unmount();
  });

  it("提交参数组装：名称 trim + 层级 + 数据范围 + 勾选权限（目录先序）→ 成功 Toast 并跳回列表", async () => {
    const { wrapper, router } = await mountCreate();
    await wrapper.find('input[aria-label="角色名称"]').setValue("  车间班组 ");
    await pickLevel(wrapper, "1");
    await wrapper.find('select[aria-label="数据范围"]').setValue("all");
    await check(wrapper, "po:list");
    await check(wrapper, "po:create");
    await submit(wrapper);
    expect(vi.mocked(apis.CreateRole)).toHaveBeenCalledWith({
      name: "车间班组",
      level: 1,
      dataScope: "all",
      permissions: ["menu:erp", "menu:erp-purchase", "po:list", "po:create"],
    });
    expect(router.currentRoute.value.name).toBe("sys-role-list");
    expect(useToasts().items.some((t) => t.message === "角色 车间班组 创建成功")).toBe(true);
    wrapper.unmount();
  });

  it("服务端拒绝（8020 兜底）：文案取 ERROR_MESSAGES 显示在表单顶部", async () => {
    vi.mocked(apis.CreateRole).mockResolvedValue({ code: 8020 });
    const { wrapper } = await mountCreate();
    await wrapper.find('input[aria-label="角色名称"]').setValue("新角色");
    await pickLevel(wrapper, "1");
    await submit(wrapper);
    expect(wrapper.find(".doc-create__error").text()).toBe("不能创建与自己权限完全相同的角色");
    wrapper.unmount();
  });

  it("编辑模式（query.id）：回填名称/层级/数据范围/已勾权限，提交走 UpdateRole", async () => {
    const { wrapper, router } = await mountCreate("role-erp-clerk");
    expect(wrapper.find(".doc-create__title").text()).toBe("编辑角色");
    expect((wrapper.find('input[aria-label="角色名称"]').element as HTMLInputElement).value).toBe("ERP 专员");
    expect((wrapper.find('select[aria-label="层级"]').element as HTMLSelectElement).value).toBe("1");
    expect((wrapper.find('select[aria-label="数据范围"]').element as HTMLSelectElement).value).toBe("own");
    expect(RoleController.Inst.Checked).toEqual(["menu:erp", "menu:erp-purchase", "po:list", "po:create"]);
    expect(isChecked(wrapper, "po:create")).toBe(true);
    expect(isChecked(wrapper, "so:list")).toBe(false);

    await uncheck(wrapper, "menu:erp-purchase"); // 级联取消 po:list / po:create；悬空的 menu:erp 自动取消（决议 21）
    await wrapper.find('input[aria-label="角色名称"]').setValue("ERP 专员（改）");
    await submit(wrapper);
    expect(vi.mocked(apis.UpdateRole)).toHaveBeenCalledWith("role-erp-clerk", {
      name: "ERP 专员（改）",
      level: 1,
      dataScope: "own",
      permissions: [],
    });
    expect(vi.mocked(apis.CreateRole)).not.toHaveBeenCalled();
    expect(router.currentRoute.value.name).toBe("sys-role-list");
    expect(useToasts().items.some((t) => t.message === "角色 ERP 专员（改） 已更新")).toBe(true);
    wrapper.unmount();
  });

  it("编辑模式找不到角色：提示可能已被删除或不在管理范围内", async () => {
    const { wrapper } = await mountCreate("role-missing");
    expect(wrapper.find(".doc-create__error").text()).toBe("未找到角色 role-missing（可能已被删除或不在你的管理范围内）");
    wrapper.unmount();
  });

  it("本人持有被修改的角色：提交前提示保存后自己会被登出；其他角色不提示", async () => {
    loginAs({ ...OPS_MANAGER, roleIds: ["role-ops-manager", "role-erp-clerk"] });
    const held = await mountCreate("role-erp-clerk");
    expect(held.wrapper.find(".sys-role__notice").text()).toContain("你将被登出");
    held.wrapper.unmount();

    const other = await mountCreate("role-erp-admin");
    expect(other.wrapper.find(".sys-role__notice").exists()).toBe(false);
    other.wrapper.unmount();
  });
});
