// SYS 部门管理页（D12-S4）：部门树 + 职位表渲染 / 范围只读态 / 部门与职位 CRUD 弹窗 /
// 职位关联角色候选（1:1 未关联、排除超管角色）/ 受保护职位禁用 / 错误就地显示。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import List from "@/modules/Admin/modules/SYS/modules/Dept/views/List.vue";
import DeptController from "@/modules/Admin/modules/SYS/modules/Dept/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { Department, DeptScope, Position, Role } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/SYS/modules/Dept/apis", () => ({
  QueryDepartments: vi.fn(),
  QueryPositions: vi.fn(),
  QueryRoles: vi.fn(),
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
  { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 3, roleId: "role-superadmin" },
  { id: "POS-05", name: "制造管理员", deptId: "DEP-04", rank: 3, roleId: "role-mes-admin" },
  { id: "POS-08", name: "一线操作工", deptId: "DEP-04", rank: 1, roleId: null },
];
const SUPER_SCOPE: DeptScope = {
  hasPosition: true, isSuperadmin: true, deptIds: ["DEP-01", "DEP-04"],
  positionIds: ["POS-01", "POS-04", "POS-05", "POS-08"], maxRank: 3, protectedPositionId: "POS-01",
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

function restub(): void {
  vi.mocked(apis.QueryDepartments).mockResolvedValue({ code: 0, data: DEPARTMENTS });
  vi.mocked(apis.QueryPositions).mockResolvedValue({ code: 0, data: POSITIONS });
  vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: ROLES });
  vi.mocked(apis.QueryDeptScopes).mockResolvedValue({ code: 0, data: [SUPER_SCOPE] });
  vi.mocked(apis.CreateDepartment).mockResolvedValue({ code: 0, data: { id: "DEP-09" } });
  vi.mocked(apis.UpdateDepartment).mockResolvedValue({ code: 0, data: { id: "DEP-04" } });
  vi.mocked(apis.DeleteDepartment).mockResolvedValue({ code: 0, data: { id: "DEP-04" } });
  vi.mocked(apis.CreatePosition).mockResolvedValue({ code: 0, data: { id: "POS-15" } });
  vi.mocked(apis.UpdatePosition).mockResolvedValue({ code: 0, data: { id: "POS-08" } });
  vi.mocked(apis.DeletePosition).mockResolvedValue({ code: 0, data: { id: "POS-08" } });
  vi.mocked(apis.BindPositionRole).mockResolvedValue({ code: 0, data: { id: "POS-08", roleId: null } });
}

describe("SYS 部门管理页（D12）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restub();
    useToasts().items.length = 0;
    resetModel();
  });

  it("渲染部门树与职位表（角色翻名/受保护标签）；超管范围可操作自己关联职位", async () => {
    const wrapper = await mountPage();
    expect(wrapper.findAll(".dept-row")).toHaveLength(2);
    expect(wrapper.find(".dept-tree").text()).toContain("庐州智造厂");
    expect(wrapper.find(".dept-tree").text()).toContain("制造部");
    const posRows = wrapper.findAll(".pos-row");
    expect(posRows).toHaveLength(3);
    expect(posRows[0]!.text()).toContain("厂长");
    expect(posRows[0]!.text()).toContain("超级管理员");
    expect(posRows[0]!.text()).toContain("超管关联·受保护");
    expect(posRows[2]!.text()).toContain("一线操作工");
    // 受保护职位：编辑可用（超管自身），关联角色/删除禁用
    const ops = posRows[0]!.findAll("button");
    expect(ops[0]!.attributes("disabled")).toBeUndefined(); // 编辑（POS-01 在超管 positionIds）
    expect(ops[1]!.attributes("disabled")).toBeDefined(); // 关联角色（受保护禁用）
    expect(ops[2]!.attributes("disabled")).toBeDefined(); // 删除（受保护禁用）
    wrapper.unmount();
  });

  it("未关联职位（只读）：只读提示 + 所有写按钮禁用；新增按钮禁用", async () => {
    vi.mocked(apis.QueryDeptScopes).mockResolvedValue({ code: 0, data: [READONLY_SCOPE] });
    const wrapper = await mountPage();
    expect(wrapper.text()).toContain("仅可查看部门和职位");
    expect(wrapper.findAll(".dept-row button").every((b) => b.attributes("disabled") !== undefined)).toBe(true);
    expect(wrapper.find(".dept-card .doc-list__new").attributes("disabled")).toBeDefined(); // 新增部门禁用
    wrapper.unmount();
  });

  it("部门新增/编辑/删除：弹窗提交调用命令并重查；重名错误就地显示", async () => {
    const wrapper = await mountPage();
    // 新增部门
    await wrapper.findAll(".dept-card .doc-list__new")[0]!.trigger("click");
    await flushPromises();
    await wrapper.find('input[aria-label="部门名称"]').setValue("新车间");
    // 默认上级 = 第一个允许部门（DEP-01）
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("新增部门"))!;
    await dialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateDepartment)).toHaveBeenCalledWith({ name: "新车间", parentId: "DEP-01" });
    expect(useToasts().items.some((t) => t.message === "部门已创建")).toBe(true);
    expect(vi.mocked(apis.QueryDepartments)).toHaveBeenCalledTimes(2); // 命令后重查

    // 编辑部门：第二行（制造部）点编辑
    await wrapper.findAll(".dept-row")[1]!.findAll("button")[1]!.trigger("click");
    await flushPromises();
    const editDialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("编辑部门"))!;
    await editDialog.find('input[aria-label="部门名称"]').setValue("制造中心");
    await editDialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdateDepartment)).toHaveBeenCalledWith({ id: "DEP-04", name: "制造中心", parentId: "DEP-01" });

    // 删除部门确认
    await wrapper.findAll(".dept-row")[1]!.findAll("button")[2]!.trigger("click");
    await flushPromises();
    const delDialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("删除部门"))!;
    await delDialog.findAll("button").find((b) => b.text() === "确认删除")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DeleteDepartment)).toHaveBeenCalledWith("DEP-04");

    // 重名错误：服务端 8034 → 弹窗就地显示错误
    vi.mocked(apis.CreateDepartment).mockResolvedValue({ code: 8034 });
    await wrapper.findAll(".dept-card .doc-list__new")[0]!.trigger("click");
    await flushPromises();
    await wrapper.find('input[aria-label="部门名称"]').setValue("制造部");
    const dlg2 = wrapper.findAll(".form-dialog").find((d) => d.text().includes("新增部门"))!;
    await dlg2.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(wrapper.find(".form-dialog").text()).toContain("部门名称已存在");
    wrapper.unmount();
  });

  it("职位新增：档位严格小于本人档位（超管 maxRank=3 → 仅 1/2）；提交调用 CreatePosition", async () => {
    const wrapper = await mountPage();
    await wrapper.findAll(".dept-card .doc-list__new")[1]!.trigger("click");
    await flushPromises();
    const dialog = wrapper.findAll(".form-dialog").find((d) => d.text().includes("新增职位"))!;
    const rankOptions = dialog.find('select[aria-label="档位"]').findAll("option").map((o) => o.text());
    expect(rankOptions).toEqual(["基层（1）", "主任（2）"]); // 严格小于 3（超管自身受保护职位编辑时另开放 3）
    await dialog.find('input[aria-label="职位名称"]').setValue("包装班长");
    await dialog.find('select[aria-label="档位"]').setValue("2");
    await dialog.findAll("button").find((b) => b.text() === "保存")!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreatePosition)).toHaveBeenCalledWith({ name: "包装班长", deptId: "DEP-01", rank: 2 });
    wrapper.unmount();
  });

  it("职位关联角色：候选=未关联且非超管角色；提交调用 BindPositionRole；受保护职位不可打开", async () => {
    const wrapper = await mountPage();
    const rows = wrapper.findAll(".pos-row");
    // POS-08（未关联）：关联角色弹窗候选 = 不关联 + 测试角色（role-custom）；排除已关联的 role-mes-admin 与受保护 role-superadmin
    await rows[2]!.findAll("button")[1]!.trigger("click");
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
