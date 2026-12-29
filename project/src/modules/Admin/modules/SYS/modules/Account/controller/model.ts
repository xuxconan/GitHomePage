// 账户域 Model（MVC，对齐 ERP/MES/PLM 域结构）：reactive 状态 + defineProperty 按大写键暴露。
// 列表 / 新建（兼编辑）两页共用本 Model（同 ERP 域 List/Create 共用模式）。
import { reactive } from "vue";

import type { Role } from "../../../../Server/core";

import type { AccountLinkRow, AccountRow } from "../apis";

type IModelProps = {
  /** 账户列表（服务端快照：只含操作者可管理的账户，命令成功后整体重查） */
  accounts: AccountRow[];
  /** 列表查询加载态 */
  loading: boolean;
  /** 抽屉/弹窗操作进行中：重置密码/删除按钮统一禁点防重复请求 */
  acting: boolean;
  /** 查看密码请求进行中（D39，仅超管）：密码列的眼睛按钮禁点防重复请求 */
  revealing: boolean;
  /** 列表查询/命令错误文案（业务码 → ERROR_MESSAGES，C14） */
  error: string;
  /** 可选角色（服务端只返回操作者可管理的角色）：账户行角色名关联 + 新建/编辑页复选框选项 */
  roles: Role[];
  /** 待关联员工待办（D12，self-scope）：新建账户页"关联员工"下拉选项 */
  pendingLinks: AccountLinkRow[];
  /** 新建账户页已选待关联员工 id（"" = 不关联） */
  linkedEmployeeId: string;
  /** 编辑页：目标账户已关联员工档案（姓名/手机号以员工档案为准，只读） */
  linkedProfile: boolean;
  // ── 新建/编辑表单 ──
  username: string;
  displayName: string;
  phone: string;
  /** 初始密码（仅新建；编辑模式不提供改密，改密走"重置密码"） */
  password: string;
  /** 已勾选的角色 id（可多选） */
  roleIds: string[];
  submitting: boolean;
  createError: string;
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
      accounts: [],
      loading: false,
      acting: false,
      revealing: false,
      error: "",
      roles: [],
      pendingLinks: [],
      linkedEmployeeId: "",
      linkedProfile: false,
      username: "",
      displayName: "",
      phone: "",
      password: "",
      roleIds: [],
      submitting: false,
      createError: "",
    });
    this.reactive = _reactive;

    const self: any = this;
    Object.getOwnPropertyNames(_reactive).forEach((key) => {
      if (!key) return;
      const exposeKey = key[0].toLocaleUpperCase() + key.slice(1);
      if (exposeKey === key) return;
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return _reactive[key]; };
      descriptor.set = (val) => { _reactive[key] = val; }
      Object.defineProperty(self, exposeKey, descriptor)
    });
  }
}

Object.defineProperties(Model, {
  Inst: {
    get() {
      if (Model.inst) return Model.inst;
      Model.inst = new Model() as any;
      return Model.inst;
    }
  }
});

export default Model;
