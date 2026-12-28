// 角色域 Controller（MVC，D7）：列表/新建（兼编辑）两页共享编排——命令统一"成功后整体重查"
//（pull 同步，本地不手改行数据）。权限目录由本层按 parent 组装成三级树（系统 → 业务域 → 权限点）：
// 列表抽屉用它把权限编码翻成名称，新建/编辑页的权限树编辑器用它勾选并做联动（父子联动 / 依赖联动 /
// 取消菜单点级联下级）——联动只改表单态；授权上限、授予守卫、克隆规则与权限依赖由服务端保存时校验
//（8016~8022），是最终防线。
import AdminController from "../../../../../controller";

import type { BusinessResult, DataScope, DeptScope, PermissionDef, Position, Role } from "../../../../Server/core";

import { CurrentUser } from "../../../../Login/apis";

import Model from "./model";
import type { PermissionNode } from "./model";

import { BindRolePosition, CreateRole, DeleteRole, QueryDeptScopes, QueryPermissions, QueryPositions, QueryRoles, UpdateRole } from "../apis";

export type { PermissionNode };

/** 角色权限清单的一行（列表抽屉）：按权限树先序排列，depth = 所在层级（0 系统 / 1 业务域 / 2 权限点） */
export interface PermissionLine {
  depth: number;
  code: string;
  name: string;
}

/** 管理层门槛（D32 授予守卫同值）：角色层级 ≥ 2 为管理层，管理类权限点只授管理层 */
export const MANAGEMENT_LEVEL = 2;

/** 层级分组（列表"层级"筛选键 + 徽标状态）：management 管理层 / non-management 非管理层 */
export type LevelGroup = "management" | "non-management";

/** 目录扁平数组 → 三级树：每个权限点只有一个上级（不交叉），目录顺序即先序（上级必先于下级出现），
 *  顺序扫描时上级节点已在位；上级不在目录内的行按根节点兜底 */
function buildPermissionTree(catalog: readonly PermissionDef[]): PermissionNode[] {
  const roots: PermissionNode[] = [];
  const nodes = new Map<string, PermissionNode>();
  for (const def of catalog) {
    const node: PermissionNode = { def, children: [] };
    nodes.set(def.code, node);
    const parent = def.parent ? nodes.get(def.parent) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

class Controller {
  static Inst: Controller;
  static inst: Controller;

  Roles = Model.Inst.Roles;
  Loading = Model.Inst.Loading;
  Acting = Model.Inst.Acting;
  Error = Model.Inst.Error;
  Permissions = Model.Inst.Permissions;
  Positions = Model.Inst.Positions;
  Scope = Model.Inst.Scope;
  PermissionTree = Model.Inst.PermissionTree;
  RoleName = Model.Inst.RoleName;
  RoleLevel = Model.Inst.RoleLevel;
  DataScope = Model.Inst.DataScope;
  Checked = Model.Inst.Checked;
  Submitting = Model.Inst.Submitting;
  CreateError = Model.Inst.CreateError;

  /** 最近一次服务端排序（v1.2-r20）：命令后重查保持排序；私有记账不入 Model（defineProperty 转发循环跳过） */
  private lastSort?: { field: "createdAt"; order: "asc" | "desc" };
  /** 请求序号（A5）：stub 波动下快速连点排序，旧响应晚到不得覆盖新排序 */
  private reqSeq = 0;

  constructor() {
    const self: any = this;
    const model: any = Model.Inst;
    Object.getOwnPropertyNames(this).forEach((key) => {
      if (!key || key === "lastSort" || key === "nodeIndex" || key === "reqSeq") return; // 私有记账字段不转发 Model
      const descriptor: PropertyDescriptor = {};
      descriptor.get = () => { return model[key]; };
      descriptor.set = (val) => { model[key] = val; };
      Object.defineProperty(self, key, descriptor)
    });
  }

  /** 会话清理（r26 清理链，决议 22）：Model 数据态归零——登出/会话失效/切换账号时由 LoginController.ResetAll() 逐级调用 */
  Reset(): void {
    this.Roles = [];;
    this.Loading = false;;
    this.Acting = false;;
    this.Error = "";;
    this.Positions = [];;
    this.Scope = null;;
    this.Permissions = [];;
    this.PermissionTree = [];;
    this.RoleName = "";;
    this.RoleLevel = 0;;
    this.DataScope = "own";;
    this.Checked = [];;
    this.Submitting = false;;
    this.CreateError = "";;
    this.lastSort = undefined;
  }

  /** 关联上下文装载（D12）：职位列表 + 部门管理范围（角色页"关联职位"列/候选） */
  async LoadAssociationContext(): Promise<void> {
    const [positions, scopes] = await Promise.all([QueryPositions(), QueryDeptScopes()]);
    if (positions.code === 0) this.Positions = positions.data as Position[];
    if (scopes.code === 0) {
      const rows = scopes.data as DeptScope[];
      this.Scope = rows[0] ?? null;
    }
  }

  /** 角色当前关联的职位（未关联返回 undefined） */
  PositionOfRole(roleId: string): Position | undefined {
    return this.Positions.find((p) => p.roleId === roleId);
  }

  /** 关联职位名（未关联返回 —） */
  PositionTextOf(roleId: string): string {
    return this.PositionOfRole(roleId)?.name ?? "—";
  }

  /** 角色侧绑定/取消职位（D12）：成功后重查角色 + 关联上下文；返回错误文案 */
  async BindPosition(roleId: string, positionId: string | null): Promise<string> {
    this.Acting = true;
    this.Error = "";
    try {
      const result = await BindRolePosition(roleId, positionId);
      const msg = this.MessageOf(result);
      if (msg) return msg;
      await this.reload();
      await this.LoadAssociationContext();
      return "";
    } finally {
      this.Acting = false;
    }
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

  /** 列表查询入口：记录最近排序后重查（undefined = 清除排序，取消排序场景）；命令后内部重查走 reload 保持排序 */
  async LoadRoles(sort?: { field: "createdAt"; order: "asc" | "desc" }): Promise<void> {
    this.lastSort = sort;
    await this.reload();
  }

  /** 内部重查（命令成功后）：带最近排序（v1.2-r20 修复模式）；过期响应丢弃（A5） */
  private async reload(): Promise<void> {
    const seq = ++this.reqSeq;
    this.Loading = true;
    this.Error = "";
    try {
      const result = await QueryRoles(this.lastSort);
      if (seq !== this.reqSeq) return; // 已有更新请求在途：本次结果整体丢弃
      if (result.code === 0) {
        this.Roles = result.data as Role[];
      } else {
        this.Error = this.MessageOf(result);
      }
    } finally {
      if (seq === this.reqSeq) this.Loading = false;
    }
  }

  /** 权限目录 → 权限树：列表抽屉的权限名称关联与权限树编辑器共用，各自进入页面时拉取 */
  async LoadPermissions(): Promise<void> {
    const result = await QueryPermissions();
    if (result.code === 0) {
      this.Permissions = result.data as PermissionDef[];
      this.PermissionTree = buildPermissionTree(this.Permissions);
      this.nodeIndex = new Map();
      const fill = (nodes: readonly PermissionNode[]): void => {
        for (const node of nodes) {
          this.nodeIndex.set(node.def.code, node);
          fill(node.children);
        }
      };
      fill(this.PermissionTree);
    }
  }

  /** 树节点的编码索引（LoadPermissions 时构建）：编辑器把依赖权限显示进子树用 */
  private nodeIndex = new Map<string, PermissionNode>();

  /** 编辑器节点是否显示（决议 19/21 剪枝）：本身可授予，且（无子内容 或 剪枝后仍有可见子内容）——
   *  父节点自身可授予但子内容全部不可见时同样隐藏（空壳不渲染） */
  IsVisibleInEditor(node: PermissionNode): boolean {
    if (this.LockReasonOf(node.def.code)) return false;
    const mixed = this.MixedChildrenOf(node);
    if (mixed.length === 0) return true; // 叶子权限点
    return mixed.some((entry) => this.IsVisibleInEditor(entry.node));
  }

  /** 剪枝后的可见子内容（决议 21）：供编辑器递归渲染 */
  VisibleChildrenOf(node: PermissionNode): { node: PermissionNode; via: "tree" | "dependency" }[] {
    return this.MixedChildrenOf(node).filter((entry) => this.IsVisibleInEditor(entry.node));
  }

  /** 编辑器子内容（决议 19 混合树）：树子节点 ∪ 依赖权限——X 依赖 Y ⇒ Y 显示在 X 的子树里（已在树子节点中的不重复）；
   *  依赖项带 via="dependency"（无父子关系，界面加"依赖"标识）；同一权限多处出现勾选天然同步（本质同一编码） */
  MixedChildrenOf(node: PermissionNode): { node: PermissionNode; via: "tree" | "dependency" }[] {
    const out: { node: PermissionNode; via: "tree" | "dependency" }[] = node.children.map((child) => ({ node: child, via: "tree" }));
    for (const dep of node.def.dependsOn) {
      if (node.children.some((child) => child.def.code === dep)) continue; // 树子节点已包含
      const target = this.nodeIndex.get(dep);
      if (target) out.push({ node: target, via: "dependency" });
    }
    return out;
  }

  // ── 目录查询（树与依赖关系都从扁平目录派生，不另存索引） ──
  /** 权限目录行（未命中 undefined） */
  DefOf(code: string): PermissionDef | undefined {
    return this.Permissions.find((p) => p.code === code);
  }

  /** 依赖权限（目录 dependsOn 列，可以跨树枝） */
  DependsOnOf(code: string): readonly string[] {
    return this.DefOf(code)?.dependsOn ?? [];
  }

  /** 依赖某权限点的全部权限点（目录 dependsOn 列的反向查找） */
  DependentsOf(code: string): string[] {
    return this.Permissions.filter((p) => p.dependsOn.includes(code)).map((p) => p.code);
  }

  /** 树上下级（目录中 parent 指向它的行） */
  ChildrenOf(code: string): string[] {
    return this.Permissions.filter((p) => p.parent === code).map((p) => p.code);
  }

  /** 角色权限清单（列表抽屉）：按权限树先序把权限编码翻成名称，depth = 所在层级；
   *  不在目录内的编码排在最后（名称回退编码） */
  PermissionLinesOf(codes: readonly string[]): PermissionLine[] {
    const rest = new Set(codes);
    const lines: PermissionLine[] = [];
    const walk = (nodes: readonly PermissionNode[], depth: number): void => {
      for (const node of nodes) {
        if (rest.delete(node.def.code)) lines.push({ depth, code: node.def.code, name: node.def.name });
        walk(node.children, depth + 1);
      }
    };
    walk(this.PermissionTree, 0);
    for (const code of rest) lines.push({ depth: 2, code, name: code });
    return lines;
  }

  /** 层级分组（按角色层级 level） */
  LevelGroupOf(level: number): LevelGroup {
    return level >= MANAGEMENT_LEVEL ? "management" : "non-management";
  }

  /** 层级文案：管理层 / 非管理层 + 数值（如"管理层 · 3 级"） */
  LevelTextOf(level: number): string {
    return `${this.LevelGroupOf(level) === "management" ? "管理层" : "非管理层"} · ${level} 级`;
  }

  /** 数据范围文案（"部门"是规划项，编辑页不可选，此处只为完整映射） */
  DataScopeTextOf(scope: DataScope): string {
    return scope === "all" ? "全部" : scope === "department" ? "部门" : "仅本人";
  }

  // ── 操作者（会话快照，登录时固化）：授权上限与层级上限的预检依据，服务端校验是最终防线 ──
  /** 操作者是否拥有某权限点（通配 ["*"] 恒通过；无会话视为一无所有） */
  Owns(code: string): boolean {
    const user = CurrentUser();
    return !!user && (user.permissions.includes("*") || user.permissions.includes(code));
  }

  /** 操作者账户层级（无会话 0） */
  OperatorLevel(): number {
    return CurrentUser()?.level ?? 0;
  }

  /** 操作者是否持有某角色（本人持有被修改的角色时，保存后自己会被登出，D36） */
  HoldsRole(roleId: string): boolean {
    return CurrentUser()?.roleIds.includes(roleId) ?? false;
  }

  /** 层级下拉可选值：1 ~ 操作者层级 − 1（新角色的层级须严格低于自己，D32） */
  LevelOptions(): number[] {
    const top = this.OperatorLevel();
    return Array.from({ length: Math.max(top - 1, 0) }, (_, i) => i + 1);
  }

  /** 权限点在当前表单下能否授予；返回不可勾的原因（授权上限 / 超管专属 / 授予守卫），"" = 可勾 */
  LockReasonOf(code: string): string {
    const def = this.DefOf(code);
    if (!def) return "包含不存在的权限点";
    if (def.superadminOnly) return "超管专属权限不可授予";
    if (!this.Owns(code)) return "不能授予自己没有的权限";
    if (def.management && this.RoleLevel < MANAGEMENT_LEVEL) {
      return "账户与角色管理权限只能授予层级不低于 2 的角色"; // 授予守卫：管理类只授层级 ≥ 2
    }
    return "";
  }

  // ── 权限树编辑器的勾选联动（只改表单态） ──
  IsChecked(code: string): boolean {
    return this.Checked.includes(code);
  }

  /** 复选框切换入口：勾选带出依赖与上级，取消级联下级与依赖它的权限点 */
  SetChecked(code: string, checked: boolean): void {
    if (checked) this.Check(code);
    else this.Uncheck(code);
  }

  /** 勾选权限点：自动带勾它的依赖权限（传递）与上级菜单点（系统菜单点、业务域菜单点，避免"授了页面权限却
   *  看不到菜单"）。自动带勾只在可授予范围内生效——超管专属、操作者没有的节点即使被依赖也不勾 */
  Check(code: string): void {
    if (this.LockReasonOf(code)) return; // 置灰节点不可勾
    const next = new Set(this.Checked);
    const add = (target: string): void => {
      if (next.has(target)) return;
      next.add(target);
      for (const dep of this.DependsOnOf(target)) {
        if (!this.LockReasonOf(dep)) add(dep); // 依赖联动（传递）
      }
      const parent = this.DefOf(target)?.parent;
      if (parent && !this.LockReasonOf(parent)) add(parent); // 父子联动
    };
    add(code);
    this.Checked = this.InCatalogOrder(next);
  }

  /** 取消权限点：同时取消它在树上的全部下级（菜单组取消后组内页面无从进入）与依赖它的权限点（传递）；
   *  级联结束后沿父链消除悬空节点（决议 21）——全部子内容都已未勾的父节点自动取消，递归向上 */
  Uncheck(code: string): void {
    const removed = new Set<string>();
    const collect = (target: string): void => {
      if (removed.has(target)) return; // 树的下级边与依赖边合起来可能绕回（如菜单组 ↔ 它依赖的页面），访问过即止
      removed.add(target);
      for (const child of this.ChildrenOf(target)) collect(child);
      for (const dependent of this.DependentsOf(target)) collect(dependent);
    };
    collect(code);
    this.Checked = this.Checked.filter((c) => !removed.has(c));
    const parents = new Set<string>();
    for (const target of removed) {
      const parent = this.DefOf(target)?.parent;
      if (parent) parents.add(parent);
    }
    this.PruneDangling(parents);
  }

  /** 悬空消除（决议 21）：候选节点若已勾但其全部子内容（混合树口径）都已未勾 → 取消，并继续向上检查 */
  private PruneDangling(candidates: ReadonlySet<string>): void {
    for (const code of candidates) this.PruneNode(code);
  }

  private PruneNode(code: string | undefined): void {
    if (!code || !this.IsChecked(code)) return;
    const node = this.nodeIndex.get(code);
    if (!node) return;
    const mixed = this.MixedChildrenOf(node);
    if (mixed.length === 0) return; // 叶子不会悬空
    if (mixed.every((entry) => !this.IsChecked(entry.node.def.code))) {
      this.Checked = this.Checked.filter((c) => c !== code);
      this.PruneNode(this.DefOf(code)?.parent ?? undefined);
    }
  }

  /** 按目录先序整理勾选结果（提交的 permissions 与抽屉清单顺序稳定，与点击先后无关）；不在目录内的编码排在最后 */
  private InCatalogOrder(codes: ReadonlySet<string>): string[] {
    const ordered = this.Permissions.filter((p) => codes.has(p.code)).map((p) => p.code);
    const known = new Set(ordered);
    return [...ordered, ...[...codes].filter((c) => !known.has(c))];
  }

  // ── 新建/编辑表单 ──
  /** 进入新建/编辑页时清空表单态（数据范围默认"仅本人"：最小授权） */
  ResetForm(): void {
    this.RoleName = "";
    this.RoleLevel = 0;
    this.DataScope = "own";
    this.Checked = [];
    this.CreateError = "";
  }

  PickLevel(level: number): void {
    this.RoleLevel = level;
  }

  /** 编辑模式装载：按 id 回填（Create 页 query.id；角色是可管理对象，权限必然全被操作者拥有）；找不到返回 false */
  FillFrom(id: string): boolean {
    const role = this.Roles.find((r) => r.id === id);
    if (!role) return false;
    this.RoleName = role.name;
    this.RoleLevel = role.level;
    this.DataScope = role.dataScope;
    this.Checked = [...role.permissions];
    return true;
  }

  /** 两个权限集合是否完全相同（与服务端 samePermissionSet 同式：忽略顺序与重复） */
  private SamePermissionSet(a: readonly string[], b: readonly string[]): boolean {
    const set = new Set(a);
    return set.size === new Set(b).size && b.every((p) => set.has(p));
  }

  /** 提交前客户端预检（服务端校验为最终防线 8012~8022）；返回错误文案，"" = 通过 */
  ValidateForm(editId: string | null): string {
    if (this.RoleName.trim() === "") return "请输入角色名称";
    if (!this.LevelOptions().includes(this.RoleLevel)) return "角色层级不合法"; // 须为 1 ~ 操作者层级 − 1
    for (const code of this.Checked) {
      // 授权上限 / 超管专属 / 授予守卫（置灰节点正常勾不上，此处是提交前的兜底）
      const reason = this.LockReasonOf(code);
      if (reason) return reason;
    }
    // 克隆规则（D32）：不能创建或改成与操作者自己权限完全相同的角色；编辑仅在权限集合发生变化时比较
    const original = editId === null ? null : this.Roles.find((r) => r.id === editId)?.permissions ?? null;
    const permissionSetChanged = original === null || !this.SamePermissionSet(this.Checked, original);
    if (permissionSetChanged && this.SamePermissionSet(this.Checked, CurrentUser()?.permissions ?? [])) {
      return "不能创建与自己权限完全相同的角色";
    }
    // 权限依赖（I18）：持有 X 就必须持有 X 的全部依赖权限
    const held = new Set(this.Checked);
    for (const code of this.Checked) {
      for (const dep of this.DependsOnOf(code)) {
        if (!held.has(dep)) return "权限依赖不满足，缺少所依赖的权限";
      }
    }
    return "";
  }

  /** 提交（新建/编辑二合一）：有 editId 走 role.update，无则 role.create；成功返回 { id } */
  async Submit(editId: string | null): Promise<{ id: string } | { error: string }> {
    const invalid = this.ValidateForm(editId);
    if (invalid) return { error: invalid };
    this.Submitting = true;
    this.CreateError = "";
    try {
      const args = {
        name: this.RoleName.trim(),
        level: this.RoleLevel,
        dataScope: this.DataScope,
        permissions: [...this.Checked],
      };
      const result = editId ? await UpdateRole(editId, args) : await CreateRole(args);
      if (result.code !== 0) return { error: this.MessageOf(result) };
      return result.data as { id: string };
    } finally {
      this.Submitting = false;
    }
  }

  // ── 列表抽屉操作（成功后整体重查） ──
  /** 删除角色（软删除，D33）：被未删除账户引用时服务端 8019 拒绝；返回错误文案供确认弹窗就地显示 */
  async Delete(id: string): Promise<string> {
    this.Acting = true;
    try {
      const result = await DeleteRole(id);
      if (result.code !== 0) return this.MessageOf(result);
      await this.reload();
      return "";
    } finally {
      this.Acting = false;
    }
  }
}

Object.defineProperties(Controller, {
  Inst: {
    get() {
      if (Controller.inst) return Controller.inst;
      Controller.inst = new Controller();
      return Controller.inst;
    }
  }
});

export default Controller;
