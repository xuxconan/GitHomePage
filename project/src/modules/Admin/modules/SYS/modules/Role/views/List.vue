<script setup lang="ts">
// 角色列表页（D7，d7-hrm-pages.md §4.3）：ListView 三件套 + StatCard + DetailDrawer（权限清单 + 编辑 / 删除）。
// 数据经 RoleController（views → controller → apis → stub → core）：服务端只返回操作者可管理的角色
//（D32 全覆盖规则），本页不做范围判断；权限目录另查一份，组装成树后把抽屉里的权限编码翻成名称。
// 删除为软删除：角色仍被账户引用时服务端 8019 拒绝，文案在确认弹窗就地显示。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import FormDialog from "@/components/FormDialog/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import { formatDateTime } from "../../../../../utils/format";
import RoleController, { MANAGEMENT_LEVEL } from "../controller";

import type { Role } from "../../../../Server/core";

const router = useRouter();
const controller = RoleController.Inst;

// 层级分组 → 徽标映射（受控组件约定：映射由使用方传入）
const LEVEL_META: Record<string, BadgeMeta> = {
  management: { label: "管理层", type: "primary" },
  "non-management": { label: "非管理层", type: "info" },
};

const FILTERS: FilterField[] = [
  { key: "levelGroup", label: "层级", options: [
    { label: "全部", value: "" },
    { label: "管理层", value: "management" },
    { label: "非管理层", value: "non-management" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "name", label: "角色名称" },
  { key: "levelGroup", label: "层级", width: 140 },
  { key: "dataScopeText", label: "数据范围", width: 100 },
  { key: "positionText", label: "关联职位", width: 140 }, // D12：职位↔角色 1:1
  { key: "permissionCount", label: "权限数", width: 90, align: "right" },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Roles.map((role) => ({
    ...role,
    levelGroup: controller.LevelGroupOf(role.level),
    dataScopeText: controller.DataScopeTextOf(role.dataScope),
    positionText: controller.PositionTextOf(role.id),
    permissionCount: role.permissions.length,
    createdAtText: formatDateTime(role.createdAt),
  })),
);

const stats = computed(() => [
  { label: "角色总数", value: controller.Roles.length },
  { label: "管理层角色", value: controller.Roles.filter((r) => r.level >= MANAGEMENT_LEVEL).length },
  { label: "非管理层角色", value: controller.Roles.filter((r) => r.level < MANAGEMENT_LEVEL).length },
  { label: "权限点总数", value: controller.Permissions.length },
]);

// 详情抽屉（选中角色 = 视图态）
const current = ref<Role | null>(null);
const drawerVisible = ref(false);

/** 抽屉权限清单：按权限树的三级列出"名称（编码）" */
const currentLines = computed(() =>
  current.value ? controller.PermissionLinesOf(current.value.permissions) : [],
);

/** 排序变化（D24 模式）：创建时间服务端排序重查（分页跨页顺序正确） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  void controller.LoadRoles(sort ? { field: "createdAt", order: sort.order } : undefined);
}

function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as Role; // 展示行 = 原始快照 + 派生展示字段
  drawerVisible.value = true;
}

/** 编辑（D21 同例）：跳新建页编辑模式（query.id） */
function editRole(): void {
  if (!current.value) return;
  drawerVisible.value = false;
  void router.push({ name: "sys-role-create", query: { id: current.value.id } });
}

// ── 删除确认弹窗（软删除；被账户引用时服务端 8019 就地提示） ──
const deleteVisible = ref(false);
const deleteError = ref("");

function openDelete(): void {
  deleteError.value = "";
  deleteVisible.value = true;
}

// ── 关联职位弹窗（D12）：候选=范围内且未被其他角色关联的职位；超管角色不可取消关联 ──
const bindVisible = ref(false);
const bindPositionId = ref("");
const bindError = ref("");

const bindPositionOptions = computed(() => {
  const role = current.value;
  if (!role) return [] as Array<{ label: string; value: string }>;
  const allowed = new Set(controller.Scope?.positionIds ?? []);
  const isSuperRole = role.id === "role-superadmin"; // D12 修订：超管角色只能关联 4 档（厂长档）职位
  return controller.Positions
    .filter((p) => {
      if (!allowed.has(p.id)) return false;
      if (isSuperRole ? p.rank !== 4 : p.rank === 4) return false; // 超管↔超管档 双向限制
      if (p.roleId === role.id) return true; // 当前关联职位保留
      return p.roleId === null; // 未被其他角色关联
    })
    .map((p) => ({ label: `${p.name}（${p.id}）`, value: p.id }));
});

function openBind(): void {
  if (!current.value) return;
  bindError.value = "";
  bindPositionId.value = controller.PositionOfRole(current.value.id)?.id ?? "";
  bindVisible.value = true;
}

async function submitBind(): Promise<void> {
  if (!current.value) return;
  const error = await controller.BindPosition(current.value.id, bindPositionId.value === "" ? null : bindPositionId.value);
  if (error) {
    bindError.value = error;
    return;
  }
  showToast("角色关联职位已更新", "info");
  bindVisible.value = false;
  drawerVisible.value = false;
}

/** 确认删除：成功 Toast（info）并关闭弹窗与抽屉；失败就地显示 */
async function submitDelete(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Delete(current.value.id);
  if (error) {
    deleteError.value = error;
    return;
  }
  showToast("角色已删除", "info");
  deleteVisible.value = false;
  drawerVisible.value = false;
}

onMounted(() => {
  void controller.LoadRoles();
  void controller.LoadPermissions();
  void controller.LoadAssociationContext(); // D12：关联职位列/候选
});
</script>

<template>
  <main class="doc-list">
    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <ListView
      :columns="COLUMNS"
      :rows="tableRows"
      row-key="id"
      :filters="FILTERS"
      :loading="controller.Loading"
      empty-text="当前没有可管理的角色"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #actions>
        <button
          v-perm="'role:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'sys-role-create' })"
        >
          新建角色
        </button>
      </template>
      <template #cell-levelGroup="{ value, row }">
        <StatusBadge :status="String(value)" :map="LEVEL_META" />
        <span class="sys-role__level">{{ row.level }} 级</span>
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `角色 ${current.name}` : ''" :width="560">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>角色名称</dt><dd>{{ current.name }}</dd></div>
          <div><dt>层级</dt><dd>{{ controller.LevelTextOf(current.level) }}</dd></div>
          <div><dt>数据范围</dt><dd>{{ controller.DataScopeTextOf(current.dataScope) }}</dd></div>
          <div><dt>关联职位</dt><dd>{{ controller.PositionTextOf(current.id) }}</dd></div>
          <div><dt>权限数</dt><dd>{{ current.permissions.length }}</dd></div>
          <div><dt>创建时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>

        <!-- 权限清单（决议 21）：按权限树三级缩进只显示名称（编码除权限查询页外不显示），框内滚动 -->
        <p class="sys-role__perms-title">权限清单</p>
        <ul v-if="currentLines.length > 0" class="sys-role__perms">
          <li
            v-for="line in currentLines"
            :key="line.code"
            class="sys-role__perm"
            :class="`is-depth-${line.depth}`"
          >
            {{ line.name }}
          </li>
        </ul>
        <p v-else class="doc-list__hint">该角色没有任何权限</p>

        <div class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <button v-if="current.id !== 'role-superadmin'" v-perm="'role:edit'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="editRole">编辑</button>
          <button v-perm="'dept:manage'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="openBind">关联职位</button>
          <button v-if="current.id !== 'role-superadmin'" v-perm="'role:delete'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="openDelete">删除角色</button>
        </div>
      </template>
    </DetailDrawer>

    <FormDialog
      v-model="deleteVisible"
      :title="current ? `删除角色 ${current.name}` : ''"
      confirm-text="确认删除"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) deleteError = ''; }"
      @confirm="submitDelete"
    >
      <div v-if="current" class="doc-list__receive">
        <p class="doc-list__receive-line">
          确认删除角色 <b>{{ current.name }}</b>？删除后不可恢复；仍被账户引用的角色不能删除。
        </p>
        <p v-if="deleteError" class="doc-list__receive-error">{{ deleteError }}</p>
      </div>
    </FormDialog>

    <FormDialog
      :model-value="bindVisible"
      :title="current ? `关联职位 · ${current.name}` : '关联职位'"
      confirm-text="保存关联"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) bindVisible = false; }"
      @confirm="submitBind"
    >
      <div v-if="current" class="doc-list__receive">
        <p class="doc-list__receive-line">
          角色与职位严格一对一关联（一个角色最多关联一个职位，一个职位最多关联一个角色）。
          <template v-if="current.id === 'role-superadmin'">超管角色不可取消关联，只能在超管档（厂长）职位之间切换；且只能由超管本人操作。</template>
        </p>
        <label class="doc-list__receive-field">
          <span>关联职位</span>
          <select v-model="bindPositionId" aria-label="关联职位">
            <option v-if="current.id !== 'role-superadmin'" value="">不关联</option>
            <option v-for="o in bindPositionOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <p v-if="bindError" class="doc-list__receive-error">{{ bindError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
