// SYS 角色页关联职位（D12-S4）：列表"关联职位"列 / 抽屉展示与操作 / 候选=范围内未关联职位 / 提交调用 role.bindPosition。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Directive, DirectiveBinding } from "vue";

import List from "@/modules/Admin/modules/SYS/modules/Role/views/List.vue";
import RoleController from "@/modules/Admin/modules/SYS/modules/Role/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { DeptScope, Position, Role } from "@/modules/Admin/modules/Server/core";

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
vi.mock("@/modules/Admin/modules/Login/apis", () => ({ CurrentUser: vi.fn(() => null) }));

import * as apis from "@/modules/Admin/modules/SYS/modules/Role/apis";

const T0 = 1_700_000_000_000;
const ROLE: Role = { id: "ROLE-0001", name: "测试角色", level: 1, permissions: [], dataScope: "own", deleted: false, createdAt: T0, updatedAt: T0 };
const SUP_ROLE: Role = { id: "role-superadmin", name: "超级管理员", level: 9, permissions: ["*"], dataScope: "all", deleted: false, createdAt: T0, updatedAt: T0 };
const POSITIONS: Position[] = [
  { id: "POS-04", name: "采购主任", deptId: "DEP-03", rank: 2, roleId: null },
  { id: "POS-03", name: "采购管理员", deptId: "DEP-03", rank: 3, roleId: "role-erp-admin" },
  { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 4, roleId: "role-superadmin" },
  { id: "POS-15", name: "新厂长", deptId: "DEP-01", rank: 4, roleId: null },
];
const SCOPE: DeptScope = {
  hasPosition: true, isSuperadmin: false, deptIds: ["DEP-03"], positionIds: ["POS-04", "POS-15"], maxRank: 3, protectedPositionId: "POS-01",
};

function permOf(granted: readonly string[]): Directive<HTMLElement, string> {
  return {
    mounted(el: HTMLElement, binding: DirectiveBinding<string>): void {
      if (!granted.includes("*") && !granted.includes(binding.value)) el.parentNode?.removeChild(el);
    },
  };
}
function resetModel(): void {
  const c = RoleController.Inst;
  c.Roles = [];
  c.Positions = [];
  c.Scope = null;
  c.Permissions = [];
  c.PermissionTree = [];
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
}

describe("SYS 角色页关联职位（D12）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: [ROLE] });
    vi.mocked(apis.QueryPermissions).mockResolvedValue({ code: 0, data: [] });
    vi.mocked(apis.QueryPositions).mockResolvedValue({ code: 0, data: POSITIONS });
    vi.mocked(apis.QueryDeptScopes).mockResolvedValue({ code: 0, data: [SCOPE] });
    vi.mocked(apis.BindRolePosition).mockResolvedValue({ code: 0, data: { id: "ROLE-0001", positionId: "POS-04" } });
    useToasts().items.length = 0;
    resetModel();
  });

  it("列表显示关联职位列；抽屉关联职位操作：候选=范围内未关联职位，提交调用 BindRolePosition", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/admin/sys/role/list", name: "sys-role-list", component: List },
        { path: "/admin/sys/role/create", name: "sys-role-create", component: { template: "<div />" } },
      ],
    });
    await router.push("/admin/sys/role/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: { perm: permOf(["*"]) }, stubs: { teleport: true } },
    });
    await flushPromises();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("测试角色");
    expect(rows[0]!.text()).toContain("—"); // 未关联职位

    await rows[0]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer");
    expect(drawer.text()).toContain("关联职位");
    const bindBtn = drawer.findAll(".doc-list__op").find((b) => b.text() === "关联职位")!;
    expect(bindBtn).toBeDefined();
    await bindBtn.trigger("click");
    await flushPromises();
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("关联职位"))!;
    const options = dialog.find('select[aria-label="关联职位"]').findAll("option").map((o) => o.text());
    expect(options).toEqual(["不关联", "采购主任（POS-04）"]); // POS-03 已被其他角色关联且不在范围；POS-01 不在范围
    await dialog.find('select[aria-label="关联职位"]').setValue("POS-04");
    await dialog.findAll("button").find((b) => b.text() === "保存关联")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.BindRolePosition)).toHaveBeenCalledWith("ROLE-0001", "POS-04");
    expect(useToasts().items.some((t) => t.message === "角色关联职位已更新")).toBe(true);
    wrapper.unmount();
  });

  it("超管角色：不可取消关联；候选只列超管档（厂长）职位，可切换；普通角色候选排除 4 档", async () => {
    // 普通角色（上一条用例同款）：即使 4 档 POS-15 在范围内也不出现在候选中
    vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: [SUP_ROLE] });
    vi.mocked(apis.QueryDeptScopes).mockResolvedValue({
      code: 0,
      data: [{ hasPosition: true, isSuperadmin: true, deptIds: ["DEP-01", "DEP-03"], positionIds: ["POS-01", "POS-04", "POS-05", "POS-15"], maxRank: 4, protectedPositionId: "POS-01" }],
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/admin/sys/role/list", name: "sys-role-list", component: List }],
    });
    await router.push("/admin/sys/role/list");
    await router.isReady();
    const wrapper = mount(List, {
      global: { plugins: [router], directives: { perm: permOf(["*"]) }, stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await wrapper.findAll(".doc-list__op").find((b) => b.text() === "关联职位")!.trigger("click");
    await flushPromises();
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("关联职位"))!;
    const options = dialog.find('select[aria-label="关联职位"]').findAll("option").map((o) => o.text());
    expect(options).toEqual(["厂长（POS-01）", "新厂长（POS-15）"]); // 仅 4 档候选；无「不关联」
    expect(dialog.text()).toContain("超管角色不可取消关联");
    await dialog.find('select[aria-label="关联职位"]').setValue("POS-15");
    await dialog.findAll("button").find((b) => b.text() === "保存关联")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.BindRolePosition)).toHaveBeenCalledWith("role-superadmin", "POS-15");
    wrapper.unmount();
  });
});
