<script setup lang="ts">
// 部门管理页（D12，SYS 管理类页面）：部门/职位统一树（部门可展开收起，职位为叶子不可展开、不可新增子项）。
// 部门行：新增部门 / 新增职位 / 编辑 / 删除；职位行：编辑 / 关联角色 / 删除。
// 编辑仅改名（职位可改档位），不支持移动——要换上级/部门请删除后重建（非空删除由服务端 8036/8039 拦截并就地提示）。
// 权限：管理类页面（与角色页同准入）；范围：账号角色未关联职位 → 只读（可看全部，写操作禁用）；
// 超管 → 全部门 + 全职位（含 4 档厂长职位）；其他 → 部门子树 + rank 严格小于本人档位的职位。
// 关联候选 = 未被其他职位关联的未删除角色（排除超管角色）；受保护职位不可改关联/不可删、档位锁定 4 档。
import { computed, onMounted, ref } from "vue";

import FormDialog from "@/components/FormDialog/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import DeptController, { RANK_TEXT } from "../controller";

import type { Department, Position } from "../../../../Server/core";

const controller = DeptController.Inst;

// ── 部门/职位树（部门可收起；职位为叶子） ──
type TreeRow =
  | {
    kind: "dept";
    dept: Department;
    depth: number;
    editable: boolean;
    collapsed: boolean;
    hasChildren: boolean;
  }
  | {
    kind: "pos";
    pos: Position;
    depth: number;
    editable: boolean;
    protectedSelf: boolean;
    isSuperRank: boolean;
    rankText: string;
    roleText: string;
  };

const collapsed = ref<Set<string>>(new Set());

function toggleDept(id: string): void {
  const next = new Set(collapsed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsed.value = next;
}

function expandDept(id: string): void {
  if (!collapsed.value.has(id)) return;
  const next = new Set(collapsed.value);
  next.delete(id);
  collapsed.value = next;
}

function forgetCollapsed(id: string): void {
  if (!collapsed.value.has(id)) return;
  const next = new Set(collapsed.value);
  next.delete(id);
  collapsed.value = next;
}

const treeRows = computed<TreeRow[]>(() => {
  const out: TreeRow[] = [];
  const walk = (parentId: string | null, depth: number): void => {
    for (const d of controller.Departments.filter((x) => x.parentId === parentId)) {
      const ownPositions = controller.Positions.filter((p) => p.deptId === d.id);
      const childDepts = controller.Departments.filter((x) => x.parentId === d.id);
      const isCollapsed = collapsed.value.has(d.id);
      out.push({
        kind: "dept",
        dept: d,
        depth,
        editable: controller.CanEditDept(d.id),
        collapsed: isCollapsed,
        hasChildren: ownPositions.length > 0 || childDepts.length > 0,
      });
      if (isCollapsed) continue;
      // 本部门职位在前、下级部门在后（下级部门继续递归）
      for (const pos of ownPositions) {
        out.push({
          kind: "pos",
          pos,
          depth: depth + 1,
          editable: controller.CanEditPosition(pos.id),
          protectedSelf: controller.IsProtectedPosition(pos.id),
          isSuperRank: pos.rank === 4,
          rankText: RANK_TEXT[pos.rank] ?? String(pos.rank),
          roleText: controller.PositionRoleText(pos),
        });
      }
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
});

const readOnly = computed(() => controller.Scope !== null && !controller.Scope.hasPosition);

// ── 档位选项 ──
interface RankOption { label: string; value: number; }

/** 受保护职位（超管关联）档位锁定 4；普通职位只能选严格低于本人档位的 1~3 档（4 档不可新建/不可升档） */
function rankOptionsFor(editingPosId: string | null): RankOption[] {
  if (editingPosId !== null && controller.IsProtectedPosition(editingPosId)) {
    return [{ label: `${RANK_TEXT[4] ?? "超管"}（4）`, value: 4 }];
  }
  const maxRank = controller.Scope?.maxRank ?? 0;
  return [1, 2, 3]
    .filter((r) => r < maxRank)
    .map((r) => ({ label: `${RANK_TEXT[r]}（${r}）`, value: r }));
}

const canAddPosition = computed(() => rankOptionsFor(null).length > 0);

// ── 部门弹窗（仅名称；上级由树位置决定，不支持移动） ──
const deptDialog = ref<{ id: string | null; name: string; parentId: string | null } | null>(null);
const deptError = ref("");

const deptParentText = computed(() => {
  const form = deptDialog.value;
  if (!form) return "";
  if (form.parentId === null) return "—（根部门）";
  return `${controller.DeptNameOf(form.parentId)}（${form.parentId}）`;
});

function openDeptCreate(parent: Department): void {
  deptError.value = "";
  deptDialog.value = { id: null, name: "", parentId: parent.id };
}

function openDeptEdit(dept: Department): void {
  deptError.value = "";
  deptDialog.value = { id: dept.id, name: dept.name, parentId: dept.parentId };
}

async function submitDept(): Promise<void> {
  const form = deptDialog.value;
  if (!form) return;
  const name = form.name.trim();
  if (name === "") {
    deptError.value = "请填写部门名称";
    return;
  }
  const error = await controller.SaveDept(form.id, name, form.parentId);
  if (error) {
    deptError.value = error;
    return;
  }
  if (form.id === null && form.parentId !== null) expandDept(form.parentId);
  showToast(form.id === null ? "部门已创建" : "部门已更新", "info");
  deptDialog.value = null;
}

// ── 职位弹窗（仅名称/档位；所属部门由树位置决定，不支持移动） ──
const posDialog = ref<{ id: string | null; name: string; deptId: string; rank: number } | null>(null);
const posError = ref("");

const posDialogRanks = computed<RankOption[]>(() => rankOptionsFor(posDialog.value?.id ?? null));
const posEditProtected = computed(
  () => posDialog.value?.id !== null && posDialog.value?.id !== undefined && controller.IsProtectedPosition(posDialog.value.id),
);
const posDeptText = computed(() => {
  const form = posDialog.value;
  if (!form) return "";
  return `${controller.DeptNameOf(form.deptId)}（${form.deptId}）`;
});

function openPosCreate(dept: Department): void {
  posError.value = "";
  const ranks = rankOptionsFor(null);
  if (ranks.length === 0) return;
  posDialog.value = { id: null, name: "", deptId: dept.id, rank: ranks[0]!.value };
}

function openPosEdit(pos: Position): void {
  posError.value = "";
  const ranks = rankOptionsFor(pos.id);
  const rank = ranks.some((r) => r.value === pos.rank) ? pos.rank : ranks[0]?.value ?? pos.rank;
  posDialog.value = { id: pos.id, name: pos.name, deptId: pos.deptId, rank };
}

async function submitPos(): Promise<void> {
  const form = posDialog.value;
  if (!form) return;
  if (form.name.trim() === "") {
    posError.value = "请填写职位名称";
    return;
  }
  const error = await controller.SavePos(form.id, form.name.trim(), form.deptId, form.rank);
  if (error) {
    posError.value = error;
    return;
  }
  if (form.id === null) expandDept(form.deptId);
  showToast(form.id === null ? "职位已创建" : "职位已更新", "info");
  posDialog.value = null;
}

// ── 职位关联角色弹窗（1:1；候选=未被其他职位关联且非超管角色） ──
const bindDialog = ref<{ pos: Position; roleId: string } | null>(null);
const bindError = ref("");

const bindRoleOptions = computed(() => {
  const form = bindDialog.value;
  if (!form) return [] as Array<{ label: string; value: string }>;
  const pos = form.pos;
  return controller.Roles
    .filter((r) => {
      if (r.id === "role-superadmin") return false; // 超管角色只能在角色页切换（且仅超管本人可操作）
      if (r.id === pos.roleId) return true; // 当前关联角色始终保留在候选中
      return !controller.Positions.some((p) => p.id !== pos.id && p.roleId === r.id);
    })
    .map((r) => ({ label: r.name, value: r.id }));
});

function openBind(pos: Position): void {
  bindError.value = "";
  bindDialog.value = { pos, roleId: pos.roleId ?? "" };
}

async function submitBind(): Promise<void> {
  const form = bindDialog.value;
  if (!form) return;
  const error = await controller.BindRole(form.pos.id, form.roleId === "" ? null : form.roleId);
  if (error) {
    bindError.value = error;
    return;
  }
  showToast("职位关联角色已更新", "info");
  bindDialog.value = null;
}

// ── 删除确认（部门/职位共用） ──
const deleteTarget = ref<{ kind: "dept" | "pos"; id: string; name: string } | null>(null);
const deleteError = ref("");

function askDeleteDept(dept: Department): void {
  deleteError.value = "";
  deleteTarget.value = { kind: "dept", id: dept.id, name: dept.name };
}
function askDeletePos(pos: Position): void {
  deleteError.value = "";
  deleteTarget.value = { kind: "pos", id: pos.id, name: pos.name };
}

async function submitDelete(): Promise<void> {
  const target = deleteTarget.value;
  if (!target) return;
  const error = target.kind === "dept" ? await controller.DeleteDept(target.id) : await controller.DeletePos(target.id);
  if (error) {
    deleteError.value = error;
    return;
  }
  if (target.kind === "dept") forgetCollapsed(target.id);
  showToast(target.kind === "dept" ? "部门已删除" : "职位已删除", "info");
  deleteTarget.value = null;
}

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list dept-page">
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <p v-if="readOnly" class="dept-page__readonly">
      当前账号角色未关联职位：仅可查看部门和职位，不能进行任何修改操作。
    </p>
    <p v-else-if="controller.Scope" class="dept-hint">
      当前可操作范围：{{ controller.Scope.isSuperadmin ? "超管可操作全部部门与职位（4 档厂长职位仅可编辑名称，不可删除/改关联）" : `本人职位所在部门及下级部门（${controller.Scope.deptIds.length} 个）内档位低于本人（${controller.Scope.maxRank} 级）的职位` }}；
      部门/职位不支持移动，如需更换请删除后重建。
    </p>

    <section class="dept-card">
      <header class="dept-card__head">
        <h2 class="dept-card__title">部门与职位</h2>
      </header>
      <ul class="dept-tree">
        <template v-for="row in treeRows" :key="row.kind === 'dept' ? `dept-${row.dept.id}` : `pos-${row.pos.id}`">
          <!-- 部门行：可展开/收起；新增只挂部门行 -->
          <li v-if="row.kind === 'dept'" class="dept-tree__row dept-row">
            <span class="dept-tree__name" :style="{ paddingLeft: `${row.depth * 20}px` }">
              <button
                v-if="row.hasChildren"
                class="dept-tree__toggle"
                type="button"
                :aria-label="row.collapsed ? `展开 ${row.dept.name}` : `收起 ${row.dept.name}`"
                @click="toggleDept(row.dept.id)"
              >{{ row.collapsed ? "▸" : "▾" }}</button>
              <span v-else class="dept-tree__toggle is-blank" aria-hidden="true">·</span>
              <span class="dept-tree__label">{{ row.dept.name }}</span>
              <span class="dept-tree__id">{{ row.dept.id }}</span>
            </span>
            <span class="dept-tree__ops">
              <button
                class="doc-list__line-btn"
                type="button"
                :disabled="!row.editable || controller.Acting"
                @click="openDeptCreate(row.dept)"
              >新增部门</button>
              <button
                class="doc-list__line-btn"
                type="button"
                :disabled="!row.editable || !canAddPosition || controller.Acting"
                @click="openPosCreate(row.dept)"
              >新增职位</button>
              <button
                class="doc-list__line-btn"
                type="button"
                :disabled="!row.editable || controller.Acting"
                @click="openDeptEdit(row.dept)"
              >编辑</button>
              <button
                class="doc-list__line-btn is-danger"
                type="button"
                :disabled="!row.editable || controller.Acting"
                @click="askDeleteDept(row.dept)"
              >删除</button>
            </span>
          </li>

          <!-- 职位行：叶子，无展开/无新增 -->
          <li v-else class="dept-tree__row dept-pos-row pos-row">
            <span class="dept-tree__name" :style="{ paddingLeft: `${row.depth * 20 + 14}px` }">
              <span class="dept-tree__leaf" aria-hidden="true">·</span>
              <span class="dept-tree__label">{{ row.pos.name }}</span>
              <span class="dept-tree__id">{{ row.pos.id }}</span>
              <span class="dept-tree__meta">{{ row.rankText }}（{{ row.pos.rank }}）</span>
              <span class="dept-tree__meta">{{ row.roleText }}</span>
              <span v-if="row.protectedSelf" class="dept-tag">超管关联·受保护</span>
              <span v-else-if="row.isSuperRank" class="dept-tag">超管档</span>
            </span>
            <span class="dept-tree__ops">
              <button
                class="doc-list__line-btn"
                type="button"
                :disabled="!row.editable || controller.Acting"
                @click="openPosEdit(row.pos)"
              >编辑</button>
              <button
                class="doc-list__line-btn"
                type="button"
                :disabled="!row.editable || row.protectedSelf || row.isSuperRank || controller.Acting"
                @click="openBind(row.pos)"
              >关联角色</button>
              <button
                class="doc-list__line-btn is-danger"
                type="button"
                :disabled="!row.editable || row.protectedSelf || controller.Acting"
                @click="askDeletePos(row.pos)"
              >删除</button>
            </span>
          </li>
        </template>
      </ul>
    </section>

    <!-- 部门弹窗（仅名称；上级不可修改） -->
    <FormDialog
      :model-value="deptDialog !== null"
      :title="deptDialog?.id === null ? '新增部门' : '编辑部门'"
      confirm-text="保存"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) deptDialog = null; }"
      @confirm="submitDept"
    >
      <div v-if="deptDialog" class="dept-form">
        <label class="dept-form__field">
          <span>部门名称 *</span>
          <input v-model="deptDialog.name" type="text" maxlength="30" placeholder="1~30 字" aria-label="部门名称" />
        </label>
        <p class="dept-hint">上级部门：{{ deptParentText }}（不可修改，如需移动请删除后重建）</p>
        <p v-if="deptError" class="dept-form__error">{{ deptError }}</p>
      </div>
    </FormDialog>

    <!-- 职位弹窗（仅名称/档位；所属部门不可修改） -->
    <FormDialog
      :model-value="posDialog !== null"
      :title="posDialog?.id === null ? '新增职位' : '编辑职位'"
      confirm-text="保存"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) posDialog = null; }"
      @confirm="submitPos"
    >
      <div v-if="posDialog" class="dept-form">
        <label class="dept-form__field">
          <span>职位名称 *</span>
          <input v-model="posDialog.name" type="text" maxlength="30" placeholder="1~30 字（同部门内唯一）" aria-label="职位名称" />
        </label>
        <p class="dept-hint">所属部门：{{ posDeptText }}（不可修改，如需移动请删除后重建）</p>
        <label class="dept-form__field">
          <span>档位 *</span>
          <select v-model.number="posDialog.rank" aria-label="档位" :disabled="posEditProtected">
            <option v-for="r in posDialogRanks" :key="r.value" :value="r.value">{{ r.label }}</option>
          </select>
        </label>
        <p class="dept-hint">
          {{ posEditProtected ? "超管关联职位档位固定为超管（4），不可降档。" : "新建/编辑普通职位档位须严格低于本人职位档位（4 档超管职位不可新建/不可升档）。档位：1 基层 / 2 主任 / 3 管理员 / 4 超管。" }}
        </p>
        <p v-if="posError" class="dept-form__error">{{ posError }}</p>
      </div>
    </FormDialog>

    <!-- 职位关联角色弹窗 -->
    <FormDialog
      :model-value="bindDialog !== null"
      title="关联角色"
      confirm-text="保存关联"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) bindDialog = null; }"
      @confirm="submitBind"
    >
      <div v-if="bindDialog" class="dept-form">
        <p class="dept-hint">
          职位 <b>{{ bindDialog.pos.name }}</b>（{{ bindDialog.pos.id }}）与角色严格一对一关联：一个职位最多关联一个角色，一个角色最多关联一个职位。
        </p>
        <label class="dept-form__field">
          <span>关联角色</span>
          <select v-model="bindDialog.roleId" aria-label="关联角色">
            <option value="">不关联</option>
            <option v-for="o in bindRoleOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <p v-if="bindError" class="dept-form__error">{{ bindError }}</p>
      </div>
    </FormDialog>

    <!-- 删除确认弹窗 -->
    <FormDialog
      :model-value="deleteTarget !== null"
      :title="deleteTarget?.kind === 'dept' ? '删除部门' : '删除职位'"
      confirm-text="确认删除"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) deleteTarget = null; }"
      @confirm="submitDelete"
    >
      <div v-if="deleteTarget" class="dept-form">
        <p class="dept-hint">
          确认删除{{ deleteTarget.kind === "dept" ? "部门" : "职位" }} <b>{{ deleteTarget.name }}</b>（{{ deleteTarget.id }}）？
          存在下级部门/职位/员工的{{ deleteTarget.kind === "dept" ? "部门" : "职位" }}不可删除；删除职位会同时解除其角色关联。
        </p>
        <p v-if="deleteError" class="dept-form__error">{{ deleteError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
