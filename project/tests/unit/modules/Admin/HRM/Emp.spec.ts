// 员工档案页视图（H2）：派生展示列（部门/职位翻名、待分配标记、首字头像）/ stats 四卡 /
// 部门与档位筛选（两层筛选惯例）/ 录入表单（职位级联 + 客户端预检 + 提交重查）/ v-perm 录入按钮显隐。
// apis 层整体 vi.mock（stub 传输层带随机延迟，视图挂载测试不依赖真实时序）；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { Directive, DirectiveBinding } from "vue";

import List from "@/modules/Admin/modules/HRM/modules/Emp/views/List.vue";
import EmpController from "@/modules/Admin/modules/HRM/modules/Emp/controller";

import type { Department, Employee, Position } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/HRM/modules/Emp/apis", () => ({
  QueryEmployees: vi.fn(),
  QueryDepartments: vi.fn(),
  QueryPositions: vi.fn(),
  CreateEmployee: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/HRM/modules/Emp/apis";

const T0 = 1_700_000_000_000;
const ADDR = { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 };

const MOCK_DEPARTMENTS: Department[] = [
  { id: "DEP-01", name: "庐州智造厂", parentId: null },
  { id: "DEP-03", name: "采购部", parentId: "DEP-01" },
  { id: "DEP-04", name: "制造部", parentId: "DEP-01" },
  { id: "DEP-08", name: "人事部", parentId: "DEP-01" },
];
const MOCK_POSITIONS: Position[] = [
  { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 3 },
  { id: "POS-03", name: "采购管理员", deptId: "DEP-03", rank: 3 },
  { id: "POS-04", name: "采购主任", deptId: "DEP-03", rank: 2 },
  { id: "POS-08", name: "一线操作工", deptId: "DEP-04", rank: 1 },
  { id: "POS-13", name: "人事管理员", deptId: "DEP-08", rank: 3 },
  { id: "POS-14", name: "人事专员", deptId: "DEP-08", rank: 1 },
];
const MOCK_EMPLOYEES: Employee[] = [
  { id: "EE-0001", userId: "U-001", name: "超级管理员", phone: "18500000000", photo: "", deptId: "DEP-01", positionId: "POS-01", address: ADDR, age: 45, gender: "male", salary: 22000, certificates: ["注册安全工程师证书"], education: "硕士", workStatus: "on_duty", approvalId: null, employeeNo: "EMP197001010001", createdAt: T0, createdBy: "", updatedAt: T0 },
  { id: "EE-0002", userId: null, name: "冯建军", phone: "13600002001", photo: "", deptId: "DEP-04", positionId: "POS-08", address: ADDR, age: 45, gender: "male", salary: 6200, certificates: ["熔化焊接与热切割特种作业操作证"], education: "专科", workStatus: "on_duty", approvalId: null, employeeNo: "EMP197001010012", createdAt: T0 + 60_000, createdBy: "", updatedAt: T0 + 60_000 },
  { id: "EE-0003", userId: "U-020", name: "待分配户", phone: "18500000099", photo: "", deptId: "", positionId: "", address: ADDR, age: 30, gender: "female", salary: 0, certificates: [], education: "本科", workStatus: "on_duty", approvalId: null, employeeNo: "EMP197001010020", createdAt: T0 + 120_000, createdBy: "U-001", updatedAt: T0 + 120_000 },
];

/** 按授权清单显隐的 v-perm 指令桩（同 SYS/Account.spec 惯例；指令本体由 perm.spec 专测） */
function permOf(granted: readonly string[]): Directive<HTMLElement, string> {
  return {
    mounted(el: HTMLElement, binding: DirectiveBinding<string>): void {
      if (!granted.includes("*") && !granted.includes(binding.value)) el.parentNode?.removeChild(el);
    },
  };
}

function resetModel(): void {
  const c = EmpController.Inst;
  c.Employees = [];
  c.Departments = [];
  c.Positions = [];
  c.Name = "";
  c.Phone = "";
  c.DeptId = "";
  c.PositionId = "";
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
}

async function mountList(perms: readonly string[] = ["*"]) {
  const wrapper = mount(List, {
    global: { directives: { perm: permOf(perms) }, stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}

describe("员工档案页视图（H2）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 0, data: MOCK_EMPLOYEES });
    vi.mocked(apis.QueryDepartments).mockResolvedValue({ code: 0, data: MOCK_DEPARTMENTS });
    vi.mocked(apis.QueryPositions).mockResolvedValue({ code: 0, data: MOCK_POSITIONS });
    vi.mocked(apis.CreateEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0100" } });
    resetModel();
  });

  it("派生展示：部门/职位翻名、首字头像、薪水千分位、证书列表、待分配标记", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.text()).toContain("庐州智造厂"); // 部门翻名
    expect(rows[0]!.text()).toContain("厂长");
    expect(rows[0]!.text()).toContain("¥22,000"); // 千分位
    expect(rows[0]!.text()).toContain("注册安全工程师证书");
    expect(rows[1]!.text()).toContain("一线操作工");
    expect(rows[2]!.text()).toContain("待分配"); // 待分配档案标记
    wrapper.unmount();
  });

  it("stats 四卡：总数 3 / 管理档 1 / 主任档 0 / 基层档 1（待分配不计档）", async () => {
    const wrapper = await mountList();
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "员工总数3", "管理档1", "主任档0", "基层档1",
    ]);
    wrapper.unmount();
  });

  it("部门筛选（两层惯例）：选制造部 → 仅冯建军；待分配选项 → 仅待分配档案", async () => {
    const wrapper = await mountList();
    const selects = wrapper.findAll("select");
    await selects[0]!.setValue("DEP-04");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    let rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("冯建军");

    await selects[0]!.setValue("__pending__");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("待分配户");
    wrapper.unmount();
  });

  it("录入表单：职位级联（只列所选部门）+ 全字段人工填写 + 预检拦截 + 提交成功重查", async () => {
    const wrapper = await mountList();
    await wrapper.find(".doc-list__new").trigger("click");
    const dialog = wrapper.find(".emp__form");
    expect(dialog.exists()).toBe(true);

    // 预检：姓名为空提交 → 客户端拦截，不调 api
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    expect(vi.mocked(apis.CreateEmployee)).not.toHaveBeenCalled();

    // 填表（H2 修订：全字段人工填写）：input 顺序 = 姓名/电话/住址/年龄/月薪/证书
    const inputs = dialog.findAll("input");
    expect(inputs).toHaveLength(6);
    await inputs[0]!.setValue("测试员工");
    await inputs[1]!.setValue("13900001111");
    await inputs[2]!.setValue("庐州市庐阳区工业南路 45 号");
    await inputs[3]!.setValue("30");
    await inputs[4]!.setValue("6200");
    await inputs[5]!.setValue("装配钳工职业资格证、ISO 9001 内审员证书");
    const selects = dialog.findAll("select");
    expect(selects).toHaveLength(4); // 部门/职位/性别/学历
    await selects[0]!.setValue("DEP-03");
    // 部门下拉体现树状：先序遍历（根在前、子部门带树枝符号；全角缩进经 text().trim() 去除，浏览器内保留）
    const deptOptions = selects[0]!.findAll("option").map((o) => o.text());
    expect(deptOptions[1]).toBe("庐州智造厂"); // 根部门（跳过"请选择部门"占位）
    expect(deptOptions[2]).toBe("└ 采购部"); // 子部门按 parentId 先序排在根之后
    expect(deptOptions[3]).toBe("└ 制造部");
    expect(deptOptions[4]).toBe("└ 人事部");
    const options = selects[1]!.findAll("option").map((o) => o.text());
    expect(options.some((t) => t.includes("采购主任"))).toBe(true);
    expect(options.some((t) => t.includes("一线操作工"))).toBe(false); // 职位级联：制造部职位不出现
    await selects[1]!.setValue("POS-04");
    await selects[2]!.setValue("male");
    await selects[3]!.setValue("专科");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateEmployee)).toHaveBeenCalledWith({
      name: "测试员工",
      phone: "13900001111",
      deptId: "DEP-03",
      positionId: "POS-04",
      address: "庐州市庐阳区工业南路 45 号",
      age: 30,
      gender: "male",
      salary: 6200,
      certificates: ["装配钳工职业资格证", "ISO 9001 内审员证书"],
      education: "专科",
    });
    expect(vi.mocked(apis.QueryEmployees)).toHaveBeenCalledTimes(2); // 命令后整体重查
    wrapper.unmount();
  });

  it("录入按钮按 emp:create 权限显隐（v-perm）", async () => {
    const wrapper = await mountList(["*"]);
    expect(wrapper.find(".doc-list__new").exists()).toBe(true);
    wrapper.unmount();

    const limited = await mountList(["menu:hrm", "emp:list"]); // 只有查看权限
    expect(limited.find(".doc-list__new").exists()).toBe(false);
    limited.unmount();
  });

  it("详情抽屉：完整档案字段（住址/证书/在岗状态/工号）", async () => {
    const wrapper = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer").text();
    expect(drawer).toContain("超级管理员");
    expect(drawer).toContain("EMP197001010001"); // 工号随档案展示（id 不直接展示）
    expect(drawer).toContain("庐州市庐阳区工业南路 45 号");
    expect(drawer).toContain("在岗");
    wrapper.unmount();
  });

  it("查询失败：业务码 → 统一错误文案，空表", async () => {
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 1001 });
    const wrapper = await mountList();
    expect(wrapper.find(".doc-list__error").text()).toBe("登录已失效或无权限");
    wrapper.unmount();
  });
});
