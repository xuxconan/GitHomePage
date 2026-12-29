// SYS 部门管理页（D12 树状修订）：部门/职位统一树（部门可展开收起、职位为叶子）/
// 范围只读态 / 新增只挂部门行 / 弹窗无上级与所属部门选择（不支持移动）/ 受保护职位档位锁定 4 /
// 职位关联角色候选（1:1 未关联、排除超管角色）/ 错误就地显示。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import List from "@/modules/Admin/modules/SYS/modules/Dept/views/List.vue";
import DeptController from "@/modules/Admin/modules/SYS/modules/Dept/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { Department, DeptScope, Position, Role } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/SYS/modules/Dept/apis", () => ({
  QueryDepartments: vi.fn(),
  QueryPositions: vi.fn(),
  QueryRoleNames: vi.fn(),
  QueryDeptScopes: vi.fn(),
  CreateDepartment: vi.fn(),
  UpdateDepartment: vi.fn(),
  DeleteDepartment: vi.fn(),
  CreatePosition: vi.fn(),
  UpdatePosition: vi.fn(),
  DeletePosition: vi.fn(),
  BindPositionRole: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/SYS/modules/Dept/apis";

const DEPARTMENTS: Department[] = [
  { id: "DEP-01", name: "庐州智造厂", parentId: null },
  { id: "DEP-04", name: "制造部", parentId: "DEP-01" },
];
const ROLES: Role[] = [
  { id: "role-superadmin", name: "超级管理员", level: 9, permissions: ["*"], dataScope: "all", deleted: false, createdAt: 0, updatedAt: 0 },
  { id: "role-mes-admin", name: "MES 管理员", level: 2, permissions: ["menu:mes"], dataScope: "all", deleted: false, createdAt: 0, updatedAt: 0 },
  { id: "role-custom", name: "测试角色", level: 1, permissions: [], dataScope: "own", deleted: false, createdAt: 0, updatedAt: 0 },
];
const POSITIONS: Position[] = [
  { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 4, roleId: "role-superadmin" },
  { id: "POS-05", name: "制造管理员", deptId: "DEP-04", rank: 3, roleId: "role-mes-admin" },
  { id: "POS-08", name: "一线操作工", deptId: "DEP-04", rank: 1, roleId: null },
];
const SUPER_SCOPE: DeptScope = {
  hasPosition: true, isSuperadmin: true, deptIds: ["DEP-01", "DEP-04"],
  positionIds: ["POS-01", "POS-04", "POS-05", "POS-08"], maxRank: 4, protectedPositionId: "POS-01",
};
const READONLY_SCOPE: DeptScope = {
  hasPosition: false, isSuperadmin: false, deptIds: [], positionIds: [], maxRank: 0, protectedPositionId: "POS-01",
};

function resetModel(): void {
  const c = DeptController.Inst;
  c.Departments = [];
  c.Positions = [];
  c.Roles = [];
  c.Scope = null;
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
}

async function mountPage(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(List, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

function btnOf(el: ReturnType<ReturnType<typeof mount>["find"]> | { findAll: (s: string) => Array<{ text: () => string; trigger: (e: string) => Promise<void> }> }, text: string) {
  return (el as { findAll: (s: string) => Array<{ text: () => string; trigger: (e: string) => Promise<void>; attributes: (n: string) => string | undefined }> })
    .findAll("button").find((b) => b.text() === text)!;
}

function restub(): void {
  vi.mocked(apis.QueryDepartments).mockResolvedValue({ code: 0, data: DEPARTMENTS });
  vi.mocked(apis.QueryPositions).mockResolvedValue({ code: 0, data: POSITIONS });
  vi.mocked(apis.QueryRoleNames).mockResolvedValue({ code: 0, data: ROLES });
  vi.mocked(apis.QueryDeptScopes).mockResolvedValue({ code: 0, data: [SUPER_SCOPE] });
  vi.mocked(apis.CreateDepartment).mockResolvedValue({ code: 0, data: { id: "DEP-09" } });
  vi.mocked(apis.UpdateDepartment).mockResolvedValue({ code: 0, data: { id: "DEP-04" } });
  vi.mocked(apis.DeleteDepartment).mockResolvedValue({ code: 0, data: { id: "DEP-04" } });
  vi.mocked(apis.CreatePosition).mockResolvedValue({ code: 0, data: { id: "POS-15" } });
  vi.mocked(apis.UpdatePosition).mockResolvedValue({ code: 0, data: { id: "POS-01" } });
  vi.mocked(apis.DeletePosition).mockResolvedValue({ code: 0, data: { id: "POS-08" } });
  vi.mocked(apis.BindPositionRole).mockResolvedValue({ code: 0, data: { id: "POS-08", roleId: null } });
}

describe("SYS 部门管理页树状结构（D12 修订）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restub();
    useToasts().items.length = 0;
    resetModel();
  });

  it("统一树：部门行可展开/收起；职位为叶子；受保护职位标签与按钮禁用", async () => {
    const wrapper = await mountPage();
    expect(wrapper.findAll(".dept-row")).toHaveLength(2);
    expect(wrapper.findAll(".pos-row")).toHaveLength(3);
    // 先序：DEP-01 → POS-01 → DEP-04 → POS-05 → POS-08
    const posRows = wrapper.findAll(".pos-row");
    expect(posRows[0]!.text()).toContain("厂长");
    expect(posRows[0]!.text()).toContain("超管（4）");
    expect(posRows[0]!.text()).toContain("超级管理员");
    expect(posRows[0]!.text()).toContain("超管关联·受保护");
    // 职位行无新增入口；受保护职位关联/删除禁用，编辑可用
    expect(posRows[0]!.text()).not.toContain("新增");
    expect(btnOf(posRows[0]!, "编辑").attributes("disabled")).toBeUndefined();
    expect(btnOf(posRows[0]!, "关联角色").attributes("disabled")).toBeDefined();
    expect(btnOf(posRows[0]!, "删除").attributes("disabled")).toBeDefined();

    // 收起根部门：隐藏其下职位与子部门
    await wrapper.find('button[aria-label="收起 庐州智造厂"]').trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".dept-row")).toHaveLength(1);
    expect(wrapper.findAll(".pos-row")).toHaveLength(0);
    // 展开恢复
    await wrapper.find('button[aria-label="展开 庐州智造厂"]').trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".dept-row")).toHaveLength(2);
    expect(wrapper.findAll(".pos-row")).toHaveLength(3);
    // 收起子部门：仅隐藏该部门下职位
    await wrapper.find('button[aria-label="收起 制造部"]').trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".dept-row")).toHaveLength(2);
    expect(wrapper.findAll(".pos-row")).toHaveLength(1);
    wrapper.unmount();
  });

  it("未关联职位（只读）：只读提示 + 所有写按钮禁用", async () => {
    vi.mocked(apis.QueryDeptScopes).mockResolvedValue({ code: 0, data: [READONLY_SCOPE] });
    const wrapper = await mountPage();
    expect(wrapper.text()).toContain("仅可查看部门和职位");
    expect(wrapper.findAll(".dept-row .doc-list__line-btn").every((b) => b.attributes("disabled") !== undefined)).toBe(true);
    expect(wrapper.findAll(".pos-row .doc-list__line-btn").every((b) => b.attributes("disabled") !== undefined)).toBe(true);
    // 展开/收起仍可用（只读不影响查看）
    expect(wrapper.find('button[aria-label="收起 庐州智造厂"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("部门新增/编辑/删除：新增按钮挂在部门行；弹窗无上级部门选择；提交保留原 parentId；重名错误就地显示", async () => {
    const wrapper = await mountPage();
    const deptRows = wrapper.findAll(".dept-row");
    // 新增部门（挂在根部门下）
    await btnOf(deptRows[0]!, "新增部门").trigger("click");
    await flushPromises();
    expect(wrapper.find('select[aria-label="上级部门"]').exists()).toBe(false);
    expect(wrapper.find(".form-dialog").text()).toContain("上级部门：庐州智造厂（DEP-01）");
    await wrapper.find('input[aria-label="部门名称"]').setValue("新车间");
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("新增部门"))!;
    await dialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateDepartment)).toHaveBeenCalledWith({ name: "新车间", parentId: "DEP-01" });
    expect(useToasts().items.some((t) => t.message === "部门已创建")).toBe(true);
    expect(vi.mocked(apis.QueryDepartments)).toHaveBeenCalledTimes(2);

    // 编辑部门（保留原 parentId，无上级选择）
    await btnOf(wrapper.findAll(".dept-row")[1]!, "编辑").trigger("click");
    await flushPromises();
    expect(wrapper.find('select[aria-label="上级部门"]').exists()).toBe(false);
    const editDialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("编辑部门"))!;
    await editDialog.find('input[aria-label="部门名称"]').setValue("制造中心");
    await editDialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdateDepartment)).toHaveBeenCalledWith({ id: "DEP-04", name: "制造中心", parentId: "DEP-01" });

    // 删除部门确认
    await btnOf(wrapper.findAll(".dept-row")[1]!, "删除").trigger("click");
    await flushPromises();
    const delDialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("删除部门"))!;
    await delDialog.findAll("button").find((b) => b.text() === "确认删除")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DeleteDepartment)).toHaveBeenCalledWith("DEP-04");

    // 重名错误：服务端 8034 → 弹窗就地显示错误
    vi.mocked(apis.CreateDepartment).mockResolvedValue({ code: 8034 });
    await btnOf(wrapper.findAll(".dept-row")[0]!, "新增部门").trigger("click");
    await flushPromises();
    await wrapper.find('input[aria-label="部门名称"]').setValue("制造部");
    const dlg2 = wrapper.findAll(".form-dialog").find((d) => d.text().includes("新增部门"))!;
    await dlg2.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(wrapper.find(".form-dialog").text()).toContain("部门名称已存在");
    wrapper.unmount();
  });

  it("职位新增：挂在部门行；弹窗无所属部门选择；超管 maxRank=4 → 档位仅 1/2/3（4 档不可新建）", async () => {
    const wrapper = await mountPage();
    await btnOf(wrapper.findAll(".dept-row")[0]!, "新增职位").trigger("click");
    await flushPromises();
    expect(wrapper.find('select[aria-label="所属部门"]').exists()).toBe(false);
    expect(wrapper.find(".form-dialog").text()).toContain("所属部门：庐州智造厂（DEP-01）");
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("新增职位"))!;
    const rankOptions = dialog.find('select[aria-label="档位"]').findAll("option").map((o) => o.text());
    expect(rankOptions).toEqual(["基层（1）", "主任（2）", "管理员（3）"]);
    await dialog.find('input[aria-label="职位名称"]').setValue("包装班长");
    await dialog.find('select[aria-label="档位"]').setValue("2");
    await dialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreatePosition)).toHaveBeenCalledWith({ name: "包装班长", deptId: "DEP-01", rank: 2 });
    wrapper.unmount();
  });

  it("受保护职位编辑：档位锁定超管（4）禁用选择；提交保留原 deptId 与 rank4", async () => {
    const wrapper = await mountPage();
    const posRows = wrapper.findAll(".pos-row");
    await btnOf(posRows[0]!, "编辑").trigger("click");
    await flushPromises();
    expect(wrapper.find('select[aria-label="所属部门"]').exists()).toBe(false);
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("编辑职位"))!;
    const rankSelect = dialog.find('select[aria-label="档位"]');
    expect(rankSelect.attributes("disabled")).toBeDefined();
    expect(rankSelect.findAll("option").map((o) => o.text())).toEqual(["超管（4）"]);
    await dialog.find('input[aria-label="职位名称"]').setValue("厂长（新）");
    await dialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdatePosition)).toHaveBeenCalledWith({ id: "POS-01", name: "厂长（新）", deptId: "DEP-01", rank: 4 });
    wrapper.unmount();
  });

  it("职位关联角色：候选=未关联且非超管角色；提交调用 BindPositionRole", async () => {
    const wrapper = await mountPage();
    const rows = wrapper.findAll(".pos-row");
    // POS-08（未关联）：候选 = 不关联 + 测试角色（role-custom）；排除已关联 role-mes-admin 与受保护 role-superadmin
    await btnOf(rows[2]!, "关联角色").trigger("click");
    await flushPromises();
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("关联角色"))!;
    const options = dialog.find('select[aria-label="关联角色"]').findAll("option").map((o) => o.text());
    expect(options).toEqual(["不关联", "测试角色"]);
    await dialog.find('select[aria-label="关联角色"]').setValue("role-custom");
    await dialog.findAll("button").find((b) => b.text() === "保存关联")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.BindPositionRole)).toHaveBeenCalledWith("POS-08", "role-custom");
    expect(useToasts().items.some((t) => t.message === "职位关联角色已更新")).toBe(true);
    wrapper.unmount();
  });
});
