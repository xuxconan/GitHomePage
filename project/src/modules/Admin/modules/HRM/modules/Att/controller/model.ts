// 考勤记录域 Model（MVC，对齐 Emp 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Attendance, Employee } from "../../../../Server/core";

/** 时间范围筛选（起止均为 yyyy-MM-dd 文本，空串 = 不限；按自然日闭区间比较） */
export interface AttRangeFilter {
  employeeId: string;
  from: string;
  to: string;
}

type IModelProps = {
  /** 全量打卡流水快照（服务端 at 倒序；进入页面/会话清理时整体重查） */
  attendances: Attendance[];
  /** 全员档案快照（员工筛选项数据源） */
  employees: Employee[];
  /** 已应用的筛选（点「筛选」生效——两层筛选惯例 v1.2-r13） */
  applied: AttRangeFilter;
  /** 考勤状态页：选定日期（yyyy-MM-dd；装载后默认 = 数据中最新记录所在工作日） */
  selectedDay: string;
  /** 列表查询加载态 */
  loading: boolean;
  /** 查询错误文案 */
  error: string;
}

type IModelExpose = {
  [K in keyof IModelProps as K extends string ? Capitalize<K> : K]: IModelProps[K];
}

class Model {
  static Inst: IModelExpose;
  static inst: IModelExpose;

  private reactive: IModelProps;

  constructor() {
    const _reactive: any = reactive({
      attendances: [],
      employees: [],
      applied: { employeeId: "", from: "", to: "" },
      selectedDay: "",
      loading: false,
      error: "",
    });
    this.reactive = _reactive;

    const self: any = this;
    Object.getOwnPropertyNames(_reactive).forEach((key) => {
      if (!key) return;
      const exposeKey = key[0].toLocaleUpperCase() + key.slice(1);
      if (exposeKey === key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => {
        return _reactive[key];
      };
      descriptor.set = (val) => {
        _reactive[key] = val;
      };
      Object.defineProperty(self, exposeKey, descriptor);
    });
  }
}

Object.defineProperties(Model, {
  Inst: {
    get() {
      if (Model.inst) return Model.inst;
      Model.inst = new Model() as any;
      return Model.inst;
    },
  },
});

export default Model;
