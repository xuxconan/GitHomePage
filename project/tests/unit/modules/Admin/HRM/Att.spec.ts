// 考勤记录页视图（D10-S3）：流水渲染（编号/姓名/时间格式化）/ 员工与起止日期两层筛选 /
// 范围闭区间边界（filterByRange 纯函数）/ 重置还原 / 错误面 / 会话清理链。
// apis 层整体 vi.mock（同 Emp.spec 惯例）；controller 走真实实例。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

import List from "@/modules/Admin/modules/HRM/modules/Att/views/List.vue";
import AttController, { filterByRange } from "@/modules/Admin/modules/HRM/modules/Att/controller";

import type { Attendance, Employee } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/HRM/modules/Att/apis", () => ({
  QueryAttendances: vi.fn(),
  QueryEmployees: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/HRM/modules/Att/apis";

/** 本地时区构造时刻（2026-12 月） */
const at = (d: number, h: number, min: number): number => new Date(2026, 11, d, h, min).getTime();

const MOCK_EMPLOYEES: Employee[] = [
  { id: "EE-0001", userId: null, name: "张三", phone: "13600000001", photo: "", deptId: "DEP-04", positionId: "POS-08", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 }, age: 30, gender: "male", salary: 6000, certificates: [], education: "专科", workStatus: "on_duty", employeeNo: "EMP197001010001", createdAt: 0, createdBy: "", updatedAt: 0 },
  { id: "EE-0002", userId: null, name: "李四", phone: "13600000002", photo: "", deptId: "DEP-04", positionId: "POS-08", address: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 }, age: 32, gender: "male", salary: 6200, certificates: [], education: "专科", workStatus: "on_duty", employeeNo: "EMP197001010002", createdAt: 0, createdBy: "", updatedAt: 0 },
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
    let rows = wrapper.findAll(".data-table__row");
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
