<script setup lang="ts">
// 部门管理页（D12，SYS 管理类页面）：部门动态 CRUD（树）+ 职位动态 CRUD + 职位↔角色 1:1 关联（职位侧）。
// 权限：管理类页面（与角色页同准入）；范围：账号角色未关联职位 → 只读（可看全部部门/职位，写操作禁用）；
// 已关联职位 → 只能操作自己职位以下的部门和职位（部门子树 + rank 严格小于；超管含自身关联职位特例）。
// 关联候选 = 未被其他职位关联的未删除角色（排除超管角色——超管角色只能在角色页移动）；受保护职位不可改关联/不可删。
import { computed, onMounted, ref } from "vue";

import FormDialog from "@/components/FormDialog/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import DeptController, { RANK_TEXT } from "../controller";

import type { Department, Position } from "../../../../Server/core";

const controller = DeptController.Inst;

// ── 部门树（先序扁平 + 缩进深度；全部展示，操作按范围判定） ──
interface DeptRow { dept: Department; depth: number; editable: boolean }
const deptRows = computed<DeptRow[]>(() => {
  const out: DeptRow[] = [];
  const walk = (parentId: string | null, depth: number): void => {
    for (const d of controller.Departments.filter((x) => x.parentId === parentId)) {
      out.push({ dept: d, depth, editable: controller.CanEditDept(d.id) });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
});

/** 上级部门下拉选项（范围内部门，带缩进） */
const deptOptions = computed(() =>
  deptRows.value
    .filter((r) => r.editable)
    .map((r) => ({ label: `${"　".repeat(r.depth)}${r.depth > 0 ? "└ " : ""}${r.dept.name}`, value: r.dept.id })),
);

// ── 职位列表（全部展示，操作按 CanEditPosition） ──
interface PosRow { pos: Position; deptName: string; rankText: string; roleText: string; editable: boolean; protectedSelf: boolean }
const posRows = computed<PosRow[]>(() =>
  controller.Positions.map((pos) => ({
    pos,
    deptName: controller.DeptNameOf(pos.deptId),
    rankText: RANK_TEXT[pos.rank] ?? String(pos.rank),
    roleText: controller.PositionRoleText(pos),
    editable: controller.CanEditPosition(pos.id),
    protectedSelf: controller.IsProtectedPosition(pos.id),
  })),
);

const readOnly = computed(() => controller.Scope !== null && !controller.Scope.hasPosition);

// ── 部门新增/编辑弹窗 ──
const deptDialog = ref<{ id: string | null; name: string; parentId: string } | null>(null);
const deptError = ref("");

function openDeptCreate(parentId = ""): void {
  deptError.value = "";
  const fallback = deptOptions.value[0]?.value ?? "";
  deptDialog.value = { id: null, name: "", parentId: parentId || fallback };
}

function openDeptEdit(dept: Department): void {
  deptError.value = "";
  deptDialog.value = { id: dept.id, name: dept.name, parentId: dept.parentId ?? "" };
}

async function submitDept(): Promise<void> {
  const form = deptDialog.value;
  if (!form) return;
  const parentId = form.parentId === "" && form.id !== null ? null : form.parentId;
  if (form.name.trim() === "") {
    deptError.value = "请填写部门名称";
    return;
  }
  const error = await controller.SaveDept(form.id, form.name.trim(), parentId);
  if (error) {
    deptError.value = error;
    return;
  }
  showToast(form.id === null ? "部门已创建" : "部门已更新", "info");
  deptDialog.value = null;
}

// ── 职位新增/编辑弹窗 ──
const posDialog = ref<{ id: string | null; name: string; deptId: string; rank: number } | null>(null);
const posError = ref("");

/** 可选档位：新建/普通职位 = rank 严格小于本人档位；超管编辑自身受保护职位时允许 1~3 */
function rankOptionsFor(editingProtectedSelf: boolean): Array<{ label: string; value: number }> {
  const maxRank = controller.Scope?.maxRank ?? 0;
  const ranks = editingProtectedSelf ? [1, 2, 3] : [1, 2, 3].filter((r) => r < maxRank);
  return ranks.map((r) => ({ label: `${RANK_TEXT[r]}（${r}）`, value: r }));
}
const posDialogRanks = computed(() => {
  const form = posDialog.value;
  const editingProtectedSelf = form?.id !== null && form?.id !== undefined && controller.IsProtectedPosition(form.id);
  return rankOptionsFor(editingProtectedSelf);
});

function openPosCreate(): void {
  posError.value = "";
  const deptId = deptOptions.value[0]?.value ?? "";
  const ranks = rankOptionsFor(false);
  posDialog.value = { id: null, name: "", deptId, rank: ranks[0]?.value ?? 1 };
}

function openPosEdit(pos: Position): void {
  posError.value = "";
  posDialog.value = { id: pos.id, name: pos.name, deptId: pos.deptId, rank: pos.rank };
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
      if (r.id === "role-superadmin") return false; // 超管角色只能在角色页移动（受保护）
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
      当前可操作范围：本人职位所在部门及下级部门（{{ controller.Scope.deptIds.length }} 个）内档位低于本人（{{ controller.Scope.maxRank }} 级）的职位；
      <template v-if="controller.Scope.isSuperadmin">超管可编辑自身关联职位（不可取消超管关联）。</template>
    </p>

    <!-- ── 部门区 ── -->
    <section class="dept-card">
      <header class="dept-card__head">
        <h2 class="dept-card__title">部门</h2>
        <button class="doc-list__new" type="button" :disabled="!controller.CanWrite()" @click="openDeptCreate()">新增部门</button>
      </header>
      <ul class="dept-tree">
        <li v-for="row in deptRows" :key="row.dept.id" class="dept-tree__row dept-row">
          <span class="dept-tree__name" :style="{ paddingLeft: `${row.depth * 18}px` }">
            {{ row.depth > 0 ? "└ " : "" }}{{ row.dept.name }}
            <span class="dept-tree__id">{{ row.dept.id }}</span>
          </span>
          <span class="dept-tree__ops">
            <button class="doc-list__line-btn" type="button" :disabled="!row.editable || controller.Acting" @click="openDeptCreate(row.dept.id)">新增下级</button>
            <button class="doc-list__line-btn" type="button" :disabled="!row.editable || controller.Acting" @click="openDeptEdit(row.dept)">编辑</button>
            <button class="doc-list__line-btn is-danger" type="button" :disabled="!row.editable || controller.Acting" @click="askDeleteDept(row.dept)">删除</button>
          </span>
        </li>
      </ul>
    </section>

    <!-- ── 职位区 ── -->
    <section class="dept-card">
      <header class="dept-card__head">
        <h2 class="dept-card__title">职位</h2>
        <button class="doc-list__new" type="button" :disabled="!controller.CanWrite()" @click="openPosCreate">新增职位</button>
      </header>
      <table class="dept-table">
        <thead>
          <tr><th>职位名称</th><th>所属部门</th><th>档位</th><th>关联角色</th><th>操作</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in posRows" :key="row.pos.id" class="dept-table__row pos-row">
            <td>{{ row.pos.name }} <span class="dept-tree__id">{{ row.pos.id }}</span></td>
            <td>{{ row.deptName }}</td>
            <td>{{ row.rankText }}（{{ row.pos.rank }}）</td>
            <td>
              {{ row.roleText }}
              <span v-if="row.protectedSelf" class="dept-tag">超管关联·受保护</span>
            </td>
            <td class="dept-table__ops">
              <button class="doc-list__line-btn" type="button" :disabled="!row.editable || controller.Acting" @click="openPosEdit(row.pos)">编辑</button>
              <button
                class="doc-list__line-btn"
                type="button"
                :disabled="!row.editable || row.protectedSelf || controller.Acting"
                @click="openBind(row.pos)"
              >关联角色</button>
              <button
                class="doc-list__line-btn is-danger"
                type="button"
                :disabled="!row.editable || row.protectedSelf || controller.Acting"
                @click="askDeletePos(row.pos)"
              >删除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <!-- 部门弹窗 -->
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
        <label class="dept-form__field">
          <span>上级部门 *</span>
          <select v-model="deptDialog.parentId" aria-label="上级部门">
            <option v-if="deptDialog.id !== null && deptDialog.parentId === ''" value="">（根部门）</option>
            <option v-for="o in deptOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <p v-if="deptError" class="dept-form__error">{{ deptError }}</p>
      </div>
    </FormDialog>

    <!-- 职位弹窗 -->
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
        <label class="dept-form__field">
          <span>所属部门 *</span>
          <select v-model="posDialog.deptId" aria-label="所属部门">
            <option v-for="o in deptOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="dept-form__field">
          <span>档位 *</span>
          <select v-model.number="posDialog.rank" aria-label="档位">
            <option v-for="r in posDialogRanks" :key="r.value" :value="r.value">{{ r.label }}</option>
          </select>
        </label>
        <p class="dept-hint">新建/编辑职位档位须严格低于本人职位档位（超管编辑自身关联职位除外）；档位：1 基层 / 2 主任 / 3 管理员。</p>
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
