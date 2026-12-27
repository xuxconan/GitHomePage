// 请假域 Model（MVC，D11）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { LeaveProfile, LeaveRequest } from "../../../../Server/core";

type IModelProps = {
  /** 当前员工请假上下文（剩余年假 + 直属领导）；未关联员工为 null */
  profile: LeaveProfile | null;
  /** 本人及下级请假单快照（进入页面/命令成功后整体重查） */
  requests: LeaveRequest[];
  /** 申请表单：请假类型（LEAVE_TYPES 选项） */
  leaveType: string;
  /** 申请表单：开始日期（yyyy-MM-dd） */
  startDate: string;
  /** 申请表单：开始时段（am / pm） */
  startHalf: string;
  /** 申请表单：时长（天，0.5 步进，文本绑定） */
  days: string;
  /** 申请表单：事由 */
  reason: string;
  /** 申请表单：优先使用年假 */
  useAnnualFirst: boolean;
  /** 列表/上下文加载态 */
  loading: boolean;
  /** 申请/审批命令进行中 */
  acting: boolean;
  /** 查询/命令错误文案 */
  error: string;
};

type IModelExpose = {
  [K in keyof IModelProps as K extends string ? Capitalize<K> : K]: IModelProps[K];
}

class Model {
  static Inst: IModelExpose;
  static inst: IModelExpose;

  private reactive: IModelProps;

  constructor() {
    const _reactive: any = reactive({
      profile: null,
      requests: [],
      leaveType: "",
      startDate: "",
      startHalf: "am",
      days: "1",
      reason: "",
      useAnnualFirst: false,
      loading: false,
      acting: false,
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
