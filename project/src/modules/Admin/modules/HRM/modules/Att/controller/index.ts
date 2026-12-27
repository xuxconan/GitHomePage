// 考勤记录 Controller（MVC，D10）：打卡流水 + 员工档案聚合装载（任一失败整体报错，对齐 Txmon 宁缺毋错）；
// 时间范围筛选为纯函数导出直测——moment 按自然日闭区间比较（D10 用户裁决），from/to 非法或空串视同不限。
// 服务端只做 at 倒序；筛选/分页客户端完成（Oplog 先例，~400 行量级）。考勤为仅展示数据，无命令面。
import moment from "moment";

import AdminController from "../../../../../controller";

import { QueryAttendances, QueryEmployees } from "../apis";

import type { BusinessResult } from "../../../../Server/core";
import type { Attendance, Employee } from "../../../../Server/core";

import Model from "./model";

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Attendances = Model.Inst.Attendances;
  Employees = Model.Inst.Employees;
  Applied = Model.Inst.Applied;
  SelectedDay = Model.Inst.SelectedDay;
  Loading = Model.Inst.Loading;
  Error = Model.Inst.Error;

  /** 请求序号（A5）：刷新/装载交错时旧响应晚到不得覆盖 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => {
        return model[key];
      };
      descriptor.set = (val) => {
        model[key] = val;
      };
      Object.defineProperty(self, key, descriptor);
    });
  }

  /** 会话清理（r26 清理链）：Model 数据态归零——登出/会话失效时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Attendances = [];
    this.Employees = [];
    this.Applied = { employeeId: "", from: "", to: "" };
    this.SelectedDay = "";
    this.Loading = false;
    this.Error = "";
    this.reqSeq = 0;
  }

  /** 业务结果 → 用户文案（0 = 无错误） */
  MessageOf(result: BusinessResult<unknown>): string {
    if (result.code === 0) return "";
    return (
      AdminController.Inst.ERROR_MESSAGES[result.code]
      ?? AdminController.Inst.STATUS_MESSAGES[500]
      ?? "操作失败"
    );
  }

  /** 聚合装载：流水 + 员工档案并发拉取（员工下拉与编号/姓名展示的数据源），任一失败整体报错 */
  async LoadOverview(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const [attendances, employees] = await Promise.all([QueryAttendances(), QueryEmployees()]);
      if (seq !== this.reqSeq) return;
      const failed = [attendances, employees].find((r) => r.code !== 0);
      if (failed) {
        this.Error = this.MessageOf(failed);
        return;
      }
      this.Attendances = attendances.data as Attendance[];
      this.Employees = employees.data as Employee[];
      if (this.SelectedDay === "") {
        // 状态页默认日 = 数据中最新记录所在工作日（空数据留空，页面显示空表）
        const latest = (this.Attendances as Attendance[]).reduce((max, a) => Math.max(max, a.at), 0);
        this.SelectedDay = latest > 0 ? moment(latest).format("YYYY-MM-DD") : "";
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }
}

/** 时间范围过滤（纯函数，导出直测）：from/to 为 yyyy-MM-dd（空串不限），按自然日闭区间；
 *  非法日期文本视同不限（input[type=date] 正常路径不会产生，防御性兜底） */
export function filterByRange(rows: Attendance[], from: string, to: string): Attendance[] {
  const start = moment(from, "YYYY-MM-DD", true).isValid() && from !== "" ? moment(from, "YYYY-MM-DD", true).startOf("day") : null;
  const end = moment(to, "YYYY-MM-DD", true).isValid() && to !== "" ? moment(to, "YYYY-MM-DD", true).endOf("day") : null;
  if (start === null && end === null) return rows;
  return rows.filter((a) => {
    const t = moment(a.at);
    return (start === null || t.isSameOrAfter(start)) && (end === null || t.isSameOrBefore(end));
  });
}

/** 单日出勤派生行（考勤状态页，D10 用户口径原文） */
export interface DayStatusRow {
  employeeId: string;
  employeeNo: string;
  name: string;
  inText: string; // 上班卡 HH:mm（当天第一次打卡；无则空串）
  outText: string; // 下班卡 HH:mm（最后一次打卡；无则空串）
  minutesText: string; // 上班时长分钟数（缺一 "—"）
  status: string[]; // 旷工 > 漏打卡 > 迟到/早退（可复合同显，决议 #3）> 正常
}

/** 单日出勤派生（纯函数，导出直测，moment 边界）：全员一行——
 *  上班卡 = 当天第一次打卡（无论几点）、下班卡 = 最后一次打卡（无论几点，仅一卡则缺）、
 *  时长 = 首末打卡分钟差（缺一留空）、状态按 §4 规则（9:00 / 17:00 边界为严格大于/小于）。
 *  未入职者（createdAt 晚于所选日末刻）无出勤语义，不产出"旷工"行（种子 createdAt=0 恒在内）。 */
export function deriveDayStatus(attendances: Attendance[], employees: Employee[], day: string): DayStatusRow[] {
  const start = moment(day, "YYYY-MM-DD", true);
  if (!start.isValid()) return []; // 未选/非法日期：空表（防御性兜底）
  const end = start.clone().endOf("day");
  const nine = start.clone().hour(9).minute(0).second(0).millisecond(0);
  const seventeen = start.clone().hour(17).minute(0).second(0).millisecond(0);
  return employees
    .filter((e) => e.createdAt <= end.valueOf())
    .map((e) => {
      const punches = attendances
        .filter((a) => a.employeeId === e.id && a.at >= start.valueOf() && a.at <= end.valueOf())
        .map((a) => a.at)
        .sort((x, y) => x - y);
      const base = { employeeId: e.id, employeeNo: e.employeeNo, name: e.name };
      if (punches.length === 0) return { ...base, inText: "", outText: "", minutesText: "—", status: ["旷工"] };
      const inAt = punches[0]!;
      if (punches.length === 1) {
        return { ...base, inText: moment(inAt).format("HH:mm"), outText: "", minutesText: "—", status: ["漏打卡"] };
      }
      const outAt = punches[punches.length - 1]!;
      const flags: string[] = [];
      if (inAt > nine.valueOf()) flags.push("迟到"); // 上班卡晚于 9 点
      if (outAt < seventeen.valueOf()) flags.push("早退"); // 下班卡早于 17 点
      return {
        ...base,
        inText: moment(inAt).format("HH:mm"),
        outText: moment(outAt).format("HH:mm"),
        minutesText: String(moment(outAt).diff(moment(inAt), "minute")),
        status: flags.length > 0 ? flags : ["正常"],
      };
    });
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    },
  },
});

export default Controller;
