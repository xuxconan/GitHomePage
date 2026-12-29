// 考勤记录页视图（D10-S3）：流水渲染（编号/姓名/时间格式化）/ 员工与起止日期两层筛选 /
// 范围闭区间边界（filterByRange 纯函数）/ 重置还原 / 错误面 / 会话清理链。
// apis 层整体 vi.mock（同 Emp.spec 惯例）；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import Daily from "@/modules/Admin/modules/HRM/modules/Att/views/Daily.vue";
import List from "@/modules/Admin/modules/HRM/modules/Att/views/List.vue";
import AttController, { deriveDayStatus, filterByRange } from "@/modules/Admin/modules/HRM/modules/Att/controller";

import type { Attendance, Employee } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/HRM/modules/Att/apis", () => ({
  QueryAttendances: vi.fn(),
  QueryEmployees: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/HRM/modules/Att/apis";

/** 本地时区构造时刻（2026-12 月） */
const at = (d: number, h: number, min: number): number => new Date(2026, 11, d, h, min).getTime();

const MOCK_EMPLOYEES: Employee[] = [
  { id: "EE-0001", userId: null, name: "张三", pinyin: "zhangsan", phone: "13600000001", photo: "", deptId: "DEP-04", positionId: "POS-08", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 }, age: 30, gender: "male", salary: 6000, certificates: [], education: "专科", workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, employeeNo: "EMP197001010001", approvalId: null, createdAt: 0, createdBy: "", updatedAt: 0 },
  { id: "EE-0002", userId: null, name: "李四", pinyin: "lisi", phone: "13600000002", photo: "", deptId: "DEP-04", positionId: "POS-08", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 }, age: 32, gender: "male", salary: 6200, certificates: [], education: "专科", workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, employeeNo: "EMP197001010002", approvalId: null, createdAt: 0, createdBy: "", updatedAt: 0 },
];

/** 打卡流水（已按服务端 at 倒序）：周三迟到 09:05 / 周二误刷 12:00 / 周一下班 17:10 / 周一上班 08:50 */
const MOCK_ROWS: Attendance[] = [
  { id: "ATT-0004", employeeId: "EE-0002", employeeNo: "EMP197001010002", name: "李四", at: at(30, 9, 5) },
  { id: "ATT-0003", employeeId: "EE-0001", employeeNo: "EMP197001010001", name: "张三", at: at(29, 12, 0) },
  { id: "ATT-0002", employeeId: "EE-0002", employeeNo: "EMP197001010002", name: "李四", at: at(28, 17, 10) },
  { id: "ATT-0001", employeeId: "EE-0001", employeeNo: "EMP197001010001", name: "张三", at: at(28, 8, 50) },
];

function resetModel(): void {
  const c = AttController.Inst;
  c.Attendances = [];
  c.Employees = [];
  c.Applied = { employeeId: "", from: "", to: "" };
  c.Loading = false;
  c.Error = "";
}

async function mountList() {
  const wrapper = mount(List, { global: { stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

describe("考勤记录页视图（D10-S3）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryAttendances).mockResolvedValue({ code: 0, data: MOCK_ROWS });
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 0, data: MOCK_EMPLOYEES });
    resetModel();
  });

  it("流水渲染：编号/姓名/时间格式化；员工下拉含全部 + 姓名（工号）", async () => {
    const wrapper = await mountList();
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.text()).toContain("EMP197001010002");
    expect(rows[0]!.text()).toContain("李四");
    expect(rows[0]!.text()).toContain("2026-12-30 09:05");
    expect(rows[3]!.text()).toContain("2026-12-28 08:50");
    const options = wrapper.findAll("select")[0]!.findAll("option").map((o) => o.text());
    expect(options[0]).toBe("全部");
    expect(options[1]).toBe("张三（EMP197001010001）");
    expect(options[2]).toBe("李四（EMP197001010002）");
    wrapper.unmount();
  });

  it("员工筛选（两层惯例）：选张三 → 仅其 2 条；恢复全部 → 4 条", async () => {
    const wrapper = await mountList();
    await wrapper.findAll("select")[0]!.setValue("EE-0001");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    const rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.text().includes("张三"))).toBe(true);

    await wrapper.find(".filter-bar__btn:not(.is-primary)").trigger("click"); // 重置
    expect(wrapper.findAll(".data-table__row")).toHaveLength(4);
    wrapper.unmount();
  });

  it("日期范围筛选：周一当天闭区间 → 仅周一 2 条；叠加员工筛选 → 1 条", async () => {
    const wrapper = await mountList();
    const dates = wrapper.findAll('input[type="date"]');
    expect(dates).toHaveLength(2);
    await dates[0]!.setValue("2026-12-28");
    await dates[1]!.setValue("2026-12-28");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    let rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.text().includes("2026-12-28"))).toBe(true);

    await wrapper.findAll("select")[0]!.setValue("EE-0001");
    await wrapper.find(".filter-bar__btn.is-primary").trigger("click");
    rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain("2026-12-28 08:50");
    wrapper.unmount();
  });

  it("错误面：任一查询失败整体报错（宁缺毋错），列表为空", async () => {
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 1001, data: undefined });
    const wrapper = await mountList();
    expect(wrapper.find(".doc-list__error").text()).toContain("登录已失效或无权限");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(0);
    wrapper.unmount();
  });

  it("会话清理链：Reset() 数据态归零", () => {
    const c = AttController.Inst;
    c.Attendances = MOCK_ROWS;
    c.Employees = MOCK_EMPLOYEES;
    c.Applied = { employeeId: "EE-0001", from: "2026-12-28", to: "" };
    c.Reset();
    expect(c.Attendances).toEqual([]);
    expect(c.Employees).toEqual([]);
    expect(c.Applied).toEqual({ employeeId: "", from: "", to: "" });
    expect(c.Error).toBe("");
  });
});

describe("filterByRange 范围过滤（纯函数，D10）", () => {
  const rows = MOCK_ROWS;

  it("自然日闭区间：当天首刻与末刻均含，次日 00:00 不含", () => {
    const day = (h: number, min: number): number => at(28, h, min);
    const sample: Attendance[] = [
      { id: "a", employeeId: "x", employeeNo: "", name: "", at: day(0, 0) },
      { id: "b", employeeId: "x", employeeNo: "", name: "", at: day(23, 59) },
      { id: "c", employeeId: "x", employeeNo: "", name: "", at: at(29, 0, 0) },
    ];
    const kept = filterByRange(sample, "2026-12-28", "2026-12-28").map((r) => r.id);
    expect(kept).toEqual(["a", "b"]);
  });

  it("非法日期文本视同不限；双空返回原数组（引用不变）", () => {
    expect(filterByRange(rows, "not-a-date", "2026-12-28").map((r) => r.id)).toEqual(["ATT-0002", "ATT-0001"]); // from 非法 → 只按 to 截
    expect(filterByRange(rows, "2026-12-29", "garbage").map((r) => r.id)).toEqual(["ATT-0004", "ATT-0003"]); // to 非法 → 只按 from 截
    expect(filterByRange(rows, "", "")).toBe(rows);
  });

  it("单边不限：只有起始日 → 该日 00:00 起（含）；只有截止日 → 该日末刻止（含）", () => {
    expect(filterByRange(rows, "2026-12-29", "").map((r) => r.id)).toEqual(["ATT-0004", "ATT-0003"]);
    expect(filterByRange(rows, "", "2026-12-28").map((r) => r.id)).toEqual(["ATT-0002", "ATT-0001"]);
  });
});

// ── S4：考勤状态页 ──
/** 状态页夹具：E1 正常 / E2 迟到+早退 / E3 仅上班卡 / E4 仅下班卡 / E5 12-30 才入职（12-29 无出勤语义） */
function statusFixture(): { employees: Employee[]; attendances: Attendance[] } {
  const emp = (id: string, name: string, createdAt = 0): Employee => ({
    id, userId: null, name, pinyin: "testemp", phone: "13600000000", photo: "", deptId: "DEP-04", positionId: "POS-08",
    address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 }, age: 30, gender: "male",
    salary: 6000, certificates: [], education: "专科", workStatus: "on_duty", annualLeaveDays: 10, leaderId: null, approvalId: null,
    employeeNo: `EMP19700101${id.slice(-4)}`, createdAt, createdBy: "", updatedAt: 0,
  });
  const employees = [
    emp("EE-0001", "张三"), emp("EE-0002", "李四"), emp("EE-0003", "王五"),
    emp("EE-0004", "赵六"), emp("EE-0005", "钱七", at(30, 9, 0)),
  ];
  const punch = (id: string, employeeId: string, name: string, t: number): Attendance =>
    ({ id, employeeId, employeeNo: "", name, at: t });
  const attendances = [
    punch("ATT-0101", "EE-0001", "张三", at(29, 8, 50)),
    punch("ATT-0102", "EE-0001", "张三", at(29, 12, 0)), // 误刷：不影响首末
    punch("ATT-0103", "EE-0001", "张三", at(29, 17, 10)),
    punch("ATT-0104", "EE-0002", "李四", at(29, 9, 10)),
    punch("ATT-0105", "EE-0002", "李四", at(29, 16, 30)),
    punch("ATT-0106", "EE-0003", "王五", at(29, 8, 40)), // 仅上班卡
    punch("ATT-0107", "EE-0004", "赵六", at(29, 18, 0)), // 仅下班卡
    punch("ATT-0108", "EE-0001", "张三", at(30, 17, 30)), // 最新记录（12-30）→ 状态页默认日
    punch("ATT-0109", "EE-0001", "张三", at(30, 8, 50)), // 12-30 双卡齐 → 正常
  ];
  return { employees, attendances };
}

describe("deriveDayStatus 单日派生（D10-S4）", () => {
  const { employees, attendances } = statusFixture();
  const dayOf = (rows: ReturnType<typeof deriveDayStatus>, id: string) => rows.find((r) => r.employeeId === id)!;

  it("正常：首末卡与误刷无关；时长 = 首末分钟差", () => {
    const rows = deriveDayStatus(attendances, employees, "2026-12-29");
    const r = dayOf(rows, "EE-0001");
    expect(r.inText).toBe("08:50");
    expect(r.outText).toBe("17:10");
    expect(r.minutesText).toBe("500");
    expect(r.status).toEqual(["正常"]);
  });

  it("迟到与早退复合同显（决议 #3）", () => {
    const r = dayOf(deriveDayStatus(attendances, employees, "2026-12-29"), "EE-0002");
    expect(r.status).toEqual(["迟到", "早退"]);
    expect(r.minutesText).toBe("440");
  });

  it("单卡 = 漏打卡：无论几点，第一次打卡恒为上班卡、下班卡留空（用户口径原文）", () => {
    const rows = deriveDayStatus(attendances, employees, "2026-12-29");
    const r3 = dayOf(rows, "EE-0003");
    expect(r3.inText).toBe("08:40");
    expect(r3.outText).toBe("");
    expect(r3.minutesText).toBe("—");
    expect(r3.status).toEqual(["漏打卡"]);
    const r4 = dayOf(rows, "EE-0004"); // 唯一打卡在 18:00：仍记上班卡
    expect(r4.inText).toBe("18:00");
    expect(r4.outText).toBe("");
    expect(r4.status).toEqual(["漏打卡"]);
  });

  it("无卡 = 旷工；未入职者（createdAt 晚于所选日）不产出旷工行，入职当天起才参与", () => {
    const d29 = deriveDayStatus(attendances, employees, "2026-12-29");
    expect(d29.map((r) => r.employeeId)).not.toContain("EE-0005"); // 12-30 才入职
    const d30 = deriveDayStatus(attendances, employees, "2026-12-30");
    const r5 = dayOf(d30, "EE-0005");
    expect(r5.status).toEqual(["旷工"]);
    expect(r5.inText).toBe("");
  });

  it("边界：恰 9:00 上班卡不算迟到、恰 17:00 下班卡不算早退；空/非法日期 → 空数组", () => {
    const edge = (t: number): Attendance => ({ id: "x", employeeId: "EE-0001", employeeNo: "", name: "张三", at: t });
    const rows = deriveDayStatus(
      [edge(at(29, 9, 0)), edge(at(29, 17, 0))],
      employees.filter((e) => e.id === "EE-0001"),
      "2026-12-29",
    );
    expect(rows[0]!.status).toEqual(["正常"]);
    expect(deriveDayStatus(attendances, employees, "")).toEqual([]);
    expect(deriveDayStatus(attendances, employees, "bad")).toEqual([]);
  });
});

describe("考勤状态页视图（D10-S4）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const f = statusFixture();
    vi.mocked(apis.QueryAttendances).mockResolvedValue({ code: 0, data: f.attendances });
    vi.mocked(apis.QueryEmployees).mockResolvedValue({ code: 0, data: f.employees });
    resetModel();
  });

  it("默认日 = 最新记录所在工作日（12-30）；全员行 + 状态徽标；切回 12-29 行数与状态联动", async () => {
    const wrapper = mount(Daily, { global: { stubs: { teleport: true } } });
    await flushPromises();
    expect((wrapper.find('input[type="date"]').element as HTMLInputElement).value).toBe("2026-12-30");
    let rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(5); // 12-30 全员含当日入职的钱七
    expect(rows[4]!.text()).toContain("旷工");
    expect(rows[0]!.text()).toContain("17:30");
    expect(rows[0]!.text()).toContain("正常");

    await wrapper.find('input[type="date"]').setValue("2026-12-29");
    await flushPromises();
    rows = wrapper.findAll(".data-table__row");
    expect(rows).toHaveLength(4); // 钱七未入职不出现
    expect(rows[1]!.text()).toContain("迟到");
    expect(rows[1]!.text()).toContain("早退");
    expect(rows[2]!.text()).toContain("漏打卡");
    wrapper.unmount();
  });
});
