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
