// 员工档案域 Model（MVC，对齐 Account 模块结构）：reactive 状态 + defineProperty 按大写键暴露。
import { reactive } from "vue";

import type { Department, EmployeeAudit, Position } from "../../../../Server/core";
import type { EmployeeRow } from "../apis";

type IModelProps = {
  /** 全员档案快照（进入页面/命令成功后整体重查；D10 行附 pendingOp 待审批徽标字段） */
  employees: EmployeeRow[];
  /** 部门字典 */
  departments: Department[];
  /** 职位字典 */
  positions: Position[];
  /** 待审批人事变动队列（D10，emp:audit 持有者才装载） */
  audits: EmployeeAudit[];
  /** 编辑表单目标员工 id（空串 = 录入模式；D10 编辑复用同一组表单字段） */
  editId: string;
  /** 录入表单：姓名 */
  name: string;
  /** 录入表单：姓名拼音（D12：自动建号用户名取拼音，小写字母 3~16） */
  pinyin: string;
  /** 录入表单：电话 */
  phone: string;
  /** 录入表单：部门（职位级联的父选） */
  deptId: string;
  /** 录入表单：职位 */
  positionId: string;
  /** 录入表单：住址文本（H2 修订：全部字段人工填写） */
  address: string;
  /** 录入表单：年龄（文本绑定，提交时转整数校验） */
  age: string;
  /** 录入表单：性别（male/female，select 值） */
  gender: string;
  /** 录入表单：薪水（文本绑定，提交时转整数校验） */
  salary: string;
  /** 录入表单：证书（顿号/逗号分隔的文本，可不填） */
  certificates: string;
  /** 录入表单：学历（专科/本科/硕士，select 值） */
  education: string;
  /** 表单：直属领导 employee id（D11，"" = 暂不设置；录入/编辑共用） */
  leaderId: string;
  /** 列表查询加载态 */
  loading: boolean;
  /** 录入/编辑/辞退/审批命令进行中 */
  acting: boolean;
  /** 查询/命令错误文案 */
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
      employees: [],
      departments: [],
      positions: [],
      audits: [],
      editId: "",
      name: "",
      pinyin: "",
      phone: "",
      deptId: "",
      positionId: "",
      address: "",
      age: "",
      gender: "",
      salary: "",
      certificates: "",
      education: "",
      leaderId: "",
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
