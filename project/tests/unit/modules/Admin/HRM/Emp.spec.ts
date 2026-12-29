// 员工档案页视图（H2；D10 审批流扩展）：派生展示列（部门/职位翻名、待分配标记、首字头像）/ stats 四卡 /
// 部门、档位、在岗状态筛选 / 录入表单（职位级联 + 客户端预检 + 提交重查）/ 编辑表单（预填 + 在岗状态 + 提案）/
// 辞退确认 / 详情抽屉审核内容（新建显提案数据、编辑变更字段高亮、辞退显示员工信息；底部 审核通过/审核驳回）/ 待审批徽标 / v-perm 显隐。
// apis 层整体 vi.mock（stub 传输层带随机延迟，视图挂载测试不依赖真实时序）；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { Directive, DirectiveBinding } from "vue";

import List from "@/modules/Admin/modules/HRM/modules/Emp/views/List.vue";
import EmpController from "@/modules/Admin/modules/HRM/modules/Emp/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { EmployeeAudit, Department, Employee, Position, SessionUser } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/HRM/modules/Emp/apis", () => ({
  QueryEmployees: vi.fn(),
  QueryDepartments: vi.fn(),
  QueryPositions: vi.fn(),
  QueryEmployeeAudits: vi.fn(),
  CreateEmployee: vi.fn(),
  UpdateEmployee: vi.fn(),
  DismissEmployee: vi.fn(),
  AuditEmployee: vi.fn(),
}));

// 当前会话用户（待审批队列的装载/面板条件读会话权限 emp:audit；缺省无会话 = 无审批权限）
vi.mock("@/modules/Admin/modules/Login/apis", () => ({
  CurrentUser: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/HRM/modules/Emp/apis";
import { CurrentUser } from "@/modules/Admin/modules/Login/apis";

const T0 = 1_700_000_000_000;
const ADDR = { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 };

const MOCK_DEPARTMENTS: Department[] = [
  { id: "DEP-01", name: "庐州智造厂", parentId: null },
  { id: "DEP-03", name: "采购部", parentId: "DEP-01" },
  { id: "DEP-04", name: "制造部", parentId: "DEP-01" },
  { id: "DEP-08", name: "人事部", parentId: "DEP-01" },
];
const MOCK_POSITIONS: Position[] = [
  { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 4, roleId: null },
  { id: "POS-03", name: "采购管理员", deptId: "DEP-03", rank: 3, roleId: null },
  { id: "POS-04", name: "采购主任", deptId: "DEP-03", rank: 2, roleId: null },
  { id: "POS-08", name: "一线操作工", deptId: "DEP-04", rank: 1, roleId: null },
  { id: "POS-13", name: "人事管理员", deptId: "DEP-08", rank: 3, roleId: null },
  { id: "POS-14", name: "人事专员", deptId: "DEP-08", rank: 1, roleId: null },
];
const MOCK_EMPLOYEES: Employee[] = [
  { id: "EE-0001", userId: "U-001", name: "超级管理员", pinyin: "guanliyuan", phone: "18500000000", photo: "", deptId: "DEP-01", positionId: "POS-01", address: ADDR, age: 45, gender: "male", salary: 22000, certificates: ["注册安全工程师证书"], education: "硕士", workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, approvalId: null, employeeNo: "EMP197001010001", createdAt: T0, createdBy: "", updatedAt: T0 },
  { id: "EE-0002", userId: null, name: "冯建军", pinyin: "fengjianjun", phone: "13600002001", photo: "", deptId: "DEP-04", positionId: "POS-08", address: ADDR, age: 45, gender: "male", salary: 6200, certificates: ["熔化焊接与热切割特种作业操作证"], education: "专科", workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, approvalId: null, employeeNo: "EMP197001010012", createdAt: T0 + 60_000, createdBy: "", updatedAt: T0 + 60_000 },
  { id: "EE-0003", userId: "U-020", name: "待分配户", pinyin: "daifenpei", phone: "18500000099", photo: "", deptId: "", positionId: "", address: ADDR, age: 30, gender: "female", salary: 0, certificates: [], education: "本科", workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, approvalId: null, employeeNo: "EMP197001010020", createdAt: T0 + 120_000, createdBy: "U-001", updatedAt: T0 + 120_000 },
];

/** 会话夹具（仅提供权限串——CanAudit 读取用） */
function sessionOf(permissions: string[]): SessionUser {
  return { id: "U-009", username: "zhaoliu", displayName: "赵六", roleIds: [], permissions, dataScope: "all", level: 3 };
}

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
  c.Audits = [];
  c.EditId = "";
  c.Name = "";
  c.Pinyin = "";
  c.Phone = "";
  c.DeptId = "";
  c.PositionId = "";
  c.Address = "";
  c.Age = "";
  c.Gender = "";
  c.Salary = "";
  c.Certificates = "";
  c.Education = "";
  c.LeaderId = "";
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
    vi.mocked(apis.QueryEmployeeAudits).mockResolvedValue({ code: 0, data: [] });
    vi.mocked(apis.CreateEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0100", auditId: "EA-0001" } });
    vi.mocked(apis.UpdateEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0001", auditId: "EA-0002" } });
    vi.mocked(apis.DismissEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0001", auditId: "EA-0003" } });
    vi.mocked(apis.AuditEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0001" } });
    vi.mocked(CurrentUser).mockReturnValue(null); // 缺省无会话：无审批权限（不装载待审批队列）
    useToasts().items.length = 0;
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

  it("stats 五卡：总数 3 / 超管档 1 / 管理档 0 / 主任档 0 / 基层档 1（待分配不计档）", async () => {
    const wrapper = await mountList();
    expect(wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""))).toEqual([
      "员工总数3", "超管档1", "管理档0", "主任档0", "基层档1",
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

  it("在岗状态筛选（D10）：已离职 → 仅离职行；状态列徽标呈现", async () => {
    vi.mocked(apis.QueryEmployees).mockResolvedValue({
      code: 0,
      data: [
        ...MOCK_EMPLOYEES,
        { ...MOCK_EMPLOYEES[1]!, id: "EE-0009", name: "离职者", workStatus: "resigned", employeeNo: "EMP197001010009" },
      ],
    });
    const wrapper = await mountList();
    const selects = wrapper.findAll("select");
    await selects[2]!.setValue("resigned"); // 部门/档位/在岗状态
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("离职者");
    expect(rows[0]!.text()).toContain("已离职");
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

    // 填表（D12：姓名后新增姓名拼音）：input 顺序 = 姓名/姓名拼音/电话/住址/年龄/月薪/证书
    const inputs = dialog.findAll("input");
    expect(inputs).toHaveLength(7);
    await inputs[0]!.setValue("测试员工");
    await inputs[1]!.setValue("ceshi");
    await inputs[2]!.setValue("13900001111");
    await inputs[3]!.setValue("庐州市庐阳区工业南路 45 号");
    await inputs[4]!.setValue("30");
    await inputs[5]!.setValue("6200");
    await inputs[6]!.setValue("装配钳工职业资格证、ISO 9001 内审员证书");
    const selects = dialog.findAll("select");
    expect(selects).toHaveLength(5); // 部门/职位/性别/学历/直属领导（D11：录入也可选直属领导）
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
    // D12 修订：非厂长必须选直属领导；DEP-03 的直属上级 DEP-01 有厂长候选
    await selects[4]!.setValue("EE-0001");
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateEmployee)).toHaveBeenCalledWith({
      name: "测试员工",
      pinyin: "ceshi",
      phone: "13900001111",
      deptId: "DEP-03",
      positionId: "POS-04",
      address: "庐州市庐阳区工业南路 45 号",
      age: 30,
      gender: "male",
      salary: 6200,
      certificates: ["装配钳工职业资格证", "ISO 9001 内审员证书"],
      education: "专科",
      leaderId: "EE-0001",
    });
    expect(vi.mocked(apis.QueryEmployees)).toHaveBeenCalledTimes(2); // 命令后整体重查
    expect(useToasts().items.some((t) => t.message === "已提交入职审批，待审核")).toBe(true);
    wrapper.unmount();
  });

  it("录入表单直属领导（D12 修订）：未选部门时禁用；非厂长未选直属领导客户端拦截", async () => {
    const wrapper = await mountList();
    await wrapper.find(".doc-list__new").trigger("click");
    const dialog = wrapper.find(".emp__form");
    const selects = dialog.findAll("select");
    const leaderSelect = selects[4]!;
    expect(leaderSelect.attributes("disabled")).toBeDefined(); // 必须先选部门
    const inputs = dialog.findAll("input");
    await inputs[0]!.setValue("测试员工");
    await inputs[1]!.setValue("ceshi");
    await inputs[2]!.setValue("13900001111");
    await selects[0]!.setValue("DEP-03");
    expect(leaderSelect.attributes("disabled")).toBeUndefined();
    await selects[1]!.setValue("POS-04"); // 非厂长（rank2）
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateEmployee)).not.toHaveBeenCalled();
    expect(useToasts().items.some((t) => t.message.includes("请选择直属领导"))).toBe(true);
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

  it("详情抽屉：完整档案字段（住址/证书/在岗状态/工号）+ 编辑/辞退入口（emp:edit/emp:dismiss）", async () => {
    const wrapper = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer").text();
    expect(drawer).toContain("超级管理员");
    expect(drawer).toContain("EMP197001010001"); // 工号随档案展示（id 不直接展示）
    expect(drawer).toContain("庐州市庐阳区工业南路 45 号");
    expect(drawer).toContain("在岗");
    const ops = wrapper.findAll(".doc-list__op").map((b) => b.text());
    expect(ops).toEqual(["编辑", "辞退"]);
    wrapper.unmount();
  });

  it("查询失败：业务码 → 统一错误文案，空表", async () => {
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 1001 });
    const wrapper = await mountList();
    expect(wrapper.find(".doc-list__error").text()).toBe("登录已失效或无权限");
    wrapper.unmount();
  });
});

// ── D10 审批流 UI ──
describe("员工档案页审批流 UI（D10）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 0, data: MOCK_EMPLOYEES });
    vi.mocked(apis.QueryDepartments).mockResolvedValue({ code: 0, data: MOCK_DEPARTMENTS });
    vi.mocked(apis.QueryPositions).mockResolvedValue({ code: 0, data: MOCK_POSITIONS });
    vi.mocked(apis.QueryEmployeeAudits).mockResolvedValue({ code: 0, data: [] });
    vi.mocked(apis.CreateEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0100", auditId: "EA-0001" } });
    vi.mocked(apis.UpdateEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0001", auditId: "EA-0002" } });
    vi.mocked(apis.DismissEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0001", auditId: "EA-0003" } });
    vi.mocked(apis.AuditEmployee).mockResolvedValue({ code: 0, data: { id: "EE-0001" } });
    vi.mocked(CurrentUser).mockReturnValue(null);
    useToasts().items.length = 0;
    resetModel();
  });

  it("编辑表单（D12 修订）：预填档案 + 直属领导候选按部门范围过滤 + 排除本人 → 提交 UpdateEmployee（不含在岗状态）", async () => {
    const wrapper = await mountList(["*"]);
    await wrapper.findAll(".data-table__row")[1]!.trigger("click"); // 冯建军（DEP-04 一线操作工）
    await wrapper.findAll(".doc-list__op")[0]!.trigger("click"); // 编辑
    const dialog = wrapper.find(".emp__form");
    expect(dialog.text()).toContain("直属领导");
    expect(dialog.text()).toContain("在岗状态由请假系统自动维护");
    const selects = dialog.findAll("select");
    expect(selects).toHaveLength(5); // 部门/职位/性别/学历/直属领导（在岗状态已不可编辑）
    const inputs = dialog.findAll("input");
    expect((inputs[0]!.element as HTMLInputElement).value).toBe("冯建军");
    expect((inputs[1]!.element as HTMLInputElement).value).toBe("fengjianjun"); // D12：姓名拼音预填
    const leaderSelect = selects[4]!;
    expect((leaderSelect.element as HTMLSelectElement).value).toBe(""); // 该行 leaderId 为 null
    const opts = leaderSelect.findAll("option").map((o) => o.text());
    expect(opts[0]).toBe("请选择直属领导");
    expect(opts).toContain("超级管理员（EMP197001010001）"); // 直属上级 DEP-01 的厂长候选
    expect(opts.some((t) => t.includes("冯建军"))).toBe(false); // 排除本人
    expect(opts.some((t) => t.includes("待分配户"))).toBe(false); // 待分配/无职位不在候选内

    await leaderSelect.setValue("EE-0001");
    await inputs[5]!.setValue("6600"); // 月薪
    await wrapper.find(".form-dialog__btn--primary").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.UpdateEmployee)).toHaveBeenCalledWith(expect.objectContaining({
      id: "EE-0002",
      name: "冯建军",
      pinyin: "fengjianjun",
      leaderId: "EE-0001",
      salary: 6600,
      deptId: "DEP-04",
      positionId: "POS-08",
      education: "专科",
    }));
    expect(vi.mocked(apis.UpdateEmployee).mock.calls[0]![0]).not.toHaveProperty("workStatus"); // D11：在岗状态不可编辑
    expect(vi.mocked(apis.QueryEmployees)).toHaveBeenCalledTimes(2);
    expect(useToasts().items.some((t) => t.message === "已提交编辑审批，待审核")).toBe(true);
    wrapper.unmount();
  });

  it("辞退确认弹窗 → DismissEmployee；成功 Toast", async () => {
    const wrapper = await mountList(["*"]);
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    await wrapper.findAll(".doc-list__op")[1]!.trigger("click"); // 辞退
    await flushPromises();
    expect(wrapper.text()).toContain("辞退员工");
    expect(wrapper.text()).toContain("超级管理员");
    const btns = wrapper.findAll(".form-dialog__btn--primary");
    await btns[btns.length - 1]!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.DismissEmployee)).toHaveBeenCalledWith("EE-0001");
    expect(useToasts().items.some((t) => t.message === "已提交辞退审批，待审核")).toBe(true);
    wrapper.unmount();
  });

  it("待审批徽标：pendingOp 行显示 待审批·编辑/辞退，且详情抽屉无编辑/辞退入口", async () => {
    vi.mocked(apis.QueryEmployees).mockResolvedValue({
      code: 0,
      data: [{ ...MOCK_EMPLOYEES[0]!, pendingOp: "update" as const }, ...MOCK_EMPLOYEES.slice(1)],
    });
    const wrapper = await mountList(["*"]);
    const rows = wrapper.findAll(".data-table__row");
    expect(rows[0]!.text()).toContain("待审批·编辑");
    await rows[0]!.trigger("click");
    expect(wrapper.findAll(".doc-list__op")).toHaveLength(0); // 待审批期不可再操作
    expect(wrapper.find(".detail-drawer").text()).toContain("有待审批的编辑变动");
    wrapper.unmount();
  });

  it("待审批入职（create）：列表与详情展示待审批表提案数据；审批人抽屉底部 审核通过/审核驳回 → AuditEmployee", async () => {
    const createAudit: EmployeeAudit = {
      id: "EA-0001", employeeId: "EE-0019", op: "create", submittedBy: "U-010", submittedAt: T0,
      data: { name: "新人甲", pinyin: "xinrenjia", phone: "13900001111", deptId: "DEP-04", positionId: "POS-08", address: ADDR, age: 28, gender: "male", salary: 6200, certificates: [], education: "专科", leaderId: null },
    };
    vi.mocked(apis.QueryEmployeeAudits).mockResolvedValue({ code: 0, data: [createAudit] });
    vi.mocked(apis.QueryEmployees).mockResolvedValue({
      code: 0,
      data: [
        { ...MOCK_EMPLOYEES[0]!, id: "EE-0019", name: "新人甲", deptId: "DEP-04", positionId: "POS-08", age: 28, salary: 6200, education: "专科", certificates: [], employeeNo: "EMP202612270019", approvalId: "EA-0001", pendingOp: "create" as const },
        ...MOCK_EMPLOYEES,
      ],
    });
    vi.mocked(CurrentUser).mockReturnValue(sessionOf(["emp:audit", "emp:list", "employee:list"]));
    const wrapper = await mountList(["*"]);
    // 列表：空壳行以提案数据展示（显示待审批表的数据）+ 待审批·入职 徽标
    const rows = wrapper.findAll(".data-table__row");
    expect(rows[0]!.text()).toContain("新人甲");
    expect(rows[0]!.text()).toContain("制造部");
    expect(rows[0]!.text()).toContain("待审批·入职");
    await rows[0]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer");
    expect(drawer.text()).toContain("待审批·入职");
    expect(drawer.text()).toContain("入职待审批：以下为待审批表提案数据");
    expect(drawer.text()).toContain("制造部");
    expect(drawer.text()).toContain("一线操作工");
    expect(drawer.text()).toContain("28 岁");
    expect(drawer.findAll(".emp__meta dd.is-changed")).toHaveLength(0); // 新建无 diff 高亮
    expect(drawer.findAll(".doc-list__op").map((b) => b.text())).toEqual(["审核通过", "审核驳回"]);
    await drawer.findAll(".doc-list__op")[0]!.trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.AuditEmployee)).toHaveBeenCalledWith("EE-0019", true);
    expect(vi.mocked(apis.QueryEmployees)).toHaveBeenCalledTimes(2);
    expect(useToasts().items.some((t) => t.message === "已通过审批")).toBe(true);
    wrapper.unmount();
  });

  it("待审批编辑（update）：审批人抽屉显示提案值，变更字段高亮（原值 → 新值）；驳回调用 AuditEmployee", async () => {
    const updateAudit: EmployeeAudit = {
      id: "EA-0002", employeeId: "EE-0001", op: "update", submittedBy: "U-010", submittedAt: T0,
      data: { name: "超级管理员", pinyin: "guanliyuan", phone: "18500000000", deptId: "DEP-01", positionId: "POS-01", address: ADDR, age: 46, gender: "male", salary: 22000, certificates: ["注册安全工程师证书"], education: "硕士", leaderId: "EE-0003" },
    };
    vi.mocked(apis.QueryEmployeeAudits).mockResolvedValue({ code: 0, data: [updateAudit] });
    vi.mocked(apis.QueryEmployees).mockResolvedValue({
      code: 0,
      data: [{ ...MOCK_EMPLOYEES[0]!, approvalId: "EA-0002", pendingOp: "update" as const }, ...MOCK_EMPLOYEES.slice(1)],
    });
    vi.mocked(CurrentUser).mockReturnValue(sessionOf(["emp:audit", "emp:list", "employee:list"]));
    const wrapper = await mountList(["*"]);
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer");
    expect(drawer.text()).toContain("编辑待审批");
    const changed = drawer.findAll(".emp__meta dd.is-changed");
    expect(changed).toHaveLength(2); // 仅 年龄 + 直属领导 变更（在岗状态/年假只读，不参与 diff）
    expect(changed[0]!.text()).toContain("45 岁");
    expect(changed[0]!.text()).toContain("46 岁");
    expect(changed[1]!.text()).toContain("未设置");
    expect(changed[1]!.text()).toContain("待分配户");
    expect(changed.some((d) => d.text().includes("18500000000"))).toBe(false); // 未变更字段不高亮
    expect(drawer.text()).toContain("10 天"); // 年假只读展示
    expect(drawer.findAll(".emp__meta dd.is-changed").some((d) => d.text().includes("10 天"))).toBe(false);
    await drawer.findAll(".doc-list__op")[1]!.trigger("click"); // 审核驳回
    await flushPromises();
    expect(vi.mocked(apis.AuditEmployee)).toHaveBeenCalledWith("EE-0001", false);
    expect(useToasts().items.some((t) => t.message === "已驳回审批")).toBe(true);
    wrapper.unmount();
  });

  it("待审批辞退（dismiss）：抽屉显示员工表信息（无 diff 高亮）；审批人可 审核通过/审核驳回", async () => {
    const dismissAudit: EmployeeAudit = { id: "EA-0003", employeeId: "EE-0002", op: "dismiss", submittedBy: "U-010", submittedAt: T0, data: null };
    vi.mocked(apis.QueryEmployeeAudits).mockResolvedValue({ code: 0, data: [dismissAudit] });
    vi.mocked(apis.QueryEmployees).mockResolvedValue({
      code: 0,
      data: [MOCK_EMPLOYEES[0]!, { ...MOCK_EMPLOYEES[1]!, approvalId: "EA-0003", pendingOp: "dismiss" as const }, MOCK_EMPLOYEES[2]!],
    });
    vi.mocked(CurrentUser).mockReturnValue(sessionOf(["emp:audit", "emp:list", "employee:list"]));
    const wrapper = await mountList(["*"]);
    await wrapper.findAll(".data-table__row")[1]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer");
    expect(drawer.text()).toContain("辞退待审批：以下为员工当前档案信息");
    expect(drawer.text()).toContain("冯建军");
    expect(drawer.text()).toContain("一线操作工");
    expect(drawer.text()).toContain("45 岁");
    expect(drawer.findAll(".emp__meta dd.is-changed")).toHaveLength(0);
    expect(drawer.findAll(".doc-list__op").map((b) => b.text())).toEqual(["审核通过", "审核驳回"]);
    wrapper.unmount();
  });

  it("无 emp:audit 权限（人事管理员视角）：不拉取审批队列；待审批行抽屉无审核按钮、无 diff 高亮、提示等待审批", async () => {
    vi.mocked(apis.QueryEmployees).mockResolvedValue({
      code: 0,
      data: [{ ...MOCK_EMPLOYEES[0]!, approvalId: "EA-0002", pendingOp: "update" as const }, ...MOCK_EMPLOYEES.slice(1)],
    });
    vi.mocked(CurrentUser).mockReturnValue(sessionOf(["emp:list", "emp:create", "emp:edit", "emp:dismiss"]));
    const wrapper = await mountList(["emp:list", "emp:create", "emp:edit", "emp:dismiss"]);
    expect(vi.mocked(apis.QueryEmployeeAudits)).not.toHaveBeenCalled();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    const drawer = wrapper.find(".detail-drawer");
    expect(drawer.findAll(".doc-list__op")).toHaveLength(0);
    expect(drawer.text()).toContain("等待审批人处理");
    expect(drawer.findAll(".emp__meta dd.is-changed")).toHaveLength(0);
    wrapper.unmount();
  });
});
