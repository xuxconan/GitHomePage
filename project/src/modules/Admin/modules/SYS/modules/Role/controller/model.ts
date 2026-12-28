// 角色域 Model（MVC，对齐 ERP/MES/PLM 域结构）：reactive 状态 + defineProperty 按大写键暴露。
// 列表 / 新建（兼编辑）两页共用本 Model（同 ERP 域 List/Create 共用模式）。
import { reactive } from "vue";

import type { DataScope, DeptScope, PermissionDef, Position, Role } from "../../../../Server/core";

/** 权限树节点（呈现层派生，d7 §4.4）：目录行按 parent 组装成三级树（系统 → 业务域 → 权限点）——
 *  树不是第二份数据，节点直接持有目录行；列表抽屉的权限清单与新建/编辑页的权限树编辑器共用 */
export interface PermissionNode {
  def: PermissionDef;
  children: PermissionNode[];
}

type IModelProps = {
  /** 角色列表（服务端快照：只含操作者可管理的角色，命令成功后整体重查） */
  roles: Role[];
  /** 列表查询加载态 */
  loading: boolean;
  /** 抽屉/弹窗操作进行中：删除按钮禁点防重复请求 */
  acting: boolean;
  /** 列表查询/命令错误文案（业务码 → ERROR_MESSAGES，C14） */
  error: string;
  /** 职位列表（D12：关联职位列/候选；positions 登录态） */
  positions: Position[];
  /** 当前账号部门管理范围（D12：self-scope；关联职位候选范围与超管特例） */
  scope: DeptScope | null;
  /** 权限目录扁平数组（query.list("permissions")，顺序即树的先序） */
  permissions: PermissionDef[];
  /** 权限树（controller 按 parent 组装；抽屉权限清单 + 权限树编辑器共用） */
  permissionTree: PermissionNode[];
  // ── 新建/编辑表单 ──
  roleName: string;
  /** 角色层级：0 = 未选择；正整数且严格低于操作者层级（1 = 非管理层，≥ 2 = 管理层） */
  roleLevel: number;
  dataScope: DataScope;
  /** 已勾选的权限编码（保持目录先序，与点击先后无关） */
  checked: string[];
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
      roles: [],
      loading: false,
      acting: false,
      error: "",
      positions: [],
      scope: null,
      permissions: [],
      permissionTree: [],
      roleName: "",
      roleLevel: 0,
      dataScope: "own",
      checked: [],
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
