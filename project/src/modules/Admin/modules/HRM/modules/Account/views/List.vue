<script setup lang="ts">
// 账户列表页（D7，d7-hrm-pages.md §4.1）：ListView 三件套 + StatCard + DetailDrawer 操作区（编辑 / 重置密码 / 删除）。
// 数据经 AccountController（views → controller → apis → stub → core）：服务端只返回操作者可管理的账户
//（D32 全覆盖规则），本页不做范围判断；命令成功 Toast + 整体重查。
// 重置密码（D36）：确认弹窗 → user.resetPassword → 结果弹窗显示随机新密码（明文只返回一次，不走 Toast）。
// 密码列（决议 16 / 领域 D39，仅超管）：默认掩码，行内眼睛点击才经 user.revealPassword 单条取回后显示。
import { computed, onMounted, ref, watch } from "vue";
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
import { WORK_STATUS_META as WORK_STATUS_META_DICT } from "../../../../../controller/status-meta";
import AccountController, { MANAGEMENT_LEVEL } from "../controller";

import type { AccountRow } from "../apis";

const router = useRouter();
const controller = AccountController.Inst;

// 层级分组 → 徽标映射（受控组件约定：映射由使用方传入）
const LEVEL_META: Record<string, BadgeMeta> = {
  management: { label: "管理层", type: "primary" },
  "non-management": { label: "非管理层", type: "info" },
};

// 工作状态 → 徽标映射（领域 v2.9/D43：on_duty 在岗 / rest 休息；本期无修改入口仅展示）——共享字典单一映射处
const WORK_STATUS_META: Record<string, BadgeMeta> = { ...WORK_STATUS_META_DICT };

const FILTERS: FilterField[] = [
  { key: "levelGroup", label: "层级", options: [
    { label: "全部", value: "" },
    { label: "管理层", value: "management" },
    { label: "非管理层", value: "non-management" },
  ] },
];

/** "密码"列（决议 16 / 领域 D39，仅超管）：标注直接显示在表头，不做悬停提示 */
const PASSWORD_COLUMN: DataTableColumn = { key: "password", label: "密码（密码查看功能仅用于测试员工账号）", width: 256 };

/** 列定义：会话持有查看密码权限（超管专属 user:reveal）时，"密码"列出现在手机号之后；不持有时没有这一列。
 *  v2.9（D43）：工号列在账号之前（身份标识），工作状态列在层级之后（徽标展示，本期无编辑入口） */
const COLUMNS = computed<DataTableColumn[]>(() => [
  { key: "employeeNo", label: "工号", width: 156 },
  { key: "username", label: "账号", width: 110 },
  { key: "displayName", label: "姓名", width: 100 },
  { key: "phone", label: "手机号", width: 124 },
  ...(controller.CanRevealPassword() ? [PASSWORD_COLUMN] : []),
  { key: "rolesText", label: "角色" },
  { key: "levelGroup", label: "层级", width: 140 },
  { key: "workStatus", label: "工作状态", width: 96 },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
]);

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Accounts.map((account) => ({
    ...account,
    rolesText: controller.RoleNamesOf(account.roleIds), // 角色名顿号分隔
    levelGroup: controller.LevelGroupOf(account.level),
    createdAtText: formatDateTime(account.createdAt),
  })),
);

const stats = computed(() => [
  { label: "账户总数", value: controller.Accounts.length },
  { label: "管理层账户", value: controller.Accounts.filter((a) => a.level >= MANAGEMENT_LEVEL).length },
  { label: "非管理层账户", value: controller.Accounts.filter((a) => a.level < MANAGEMENT_LEVEL).length },
  { label: "可管理角色数", value: controller.Roles.length },
]);

// 详情抽屉（选中账户 = 视图态）
const current = ref<AccountRow | null>(null);
const drawerVisible = ref(false);

/** 排序变化（D24 模式）：创建时间服务端排序重查（分页跨页顺序正确） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  void controller.LoadAccounts(sort ? { field: "createdAt", order: sort.order } : undefined);
}

function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as AccountRow; // 展示行 = 原始快照 + 派生展示字段
  drawerVisible.value = true;
}

/** 编辑（D21 同例）：跳新建页编辑模式（query.id），账号在编辑页只读 */
function editAccount(): void {
  if (!current.value) return;
  drawerVisible.value = false;
  void router.push({ name: "hrm-account-create", query: { id: current.value.id } });
}

// ── 重置密码（D36）：确认弹窗 → user.resetPassword → 结果弹窗显示随机新密码（不走 Toast） ──
const resetVisible = ref(false);
const resetError = ref("");
/** 重置结果（非 null = 结果弹窗显示中）：password = 随机 6 位数字明文，仅随本次响应返回一次 */
const resetResult = ref<{ id: string; password: string } | null>(null);

function openReset(): void {
  resetError.value = "";
  resetVisible.value = true;
}

async function submitReset(): Promise<void> {
  if (!current.value) return;
  const result = await controller.ResetPassword(current.value.id);
  if ("error" in result) {
    resetError.value = result.error; // 失败就地显示（如 8009 不在管理范围内）
    return;
  }
  resetVisible.value = false;
  resetResult.value = { id: current.value.id, password: result.password };
}

// ── 删除确认弹窗（软删除：不可登录，历史单据保留） ──
const deleteVisible = ref(false);
const deleteError = ref("");

function openDelete(): void {
  deleteError.value = "";
  deleteVisible.value = true;
}

/** 确认删除：成功 Toast（info）并关闭弹窗与抽屉；失败（8009）就地显示 */
async function submitDelete(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Delete(current.value.id);
  if (error) {
    deleteError.value = error;
    return;
  }
  showToast("账户已删除", "info");
  deleteVisible.value = false;
  drawerVisible.value = false;
}

// ── 查看密码（决议 16 / 领域 D39，仅超管）：默认掩码，点击眼睛才经 user.revealPassword 单条取回 ──
const PASSWORD_MASK = "******";

/** 已显示的密码明文（账户 id → 明文）：视图态，不落 Model */
const revealed = ref<Record<string, string>>({});
// 列表开始重查即全部恢复掩码（数据即将刷新，不保留已显示的明文）——不依赖列表引用是否变化
watch(() => controller.Loading, (loading) => {
  if (loading) revealed.value = {};
});

function isRevealed(row: Record<string, unknown>): boolean {
  return Object.hasOwn(revealed.value, String(row.id));
}

/** 单元格文案：已显示 → 明文；否则掩码 */
function passwordText(row: Record<string, unknown>): string {
  return revealed.value[String(row.id)] ?? PASSWORD_MASK;
}

/** 点击眼睛：未显示 → 取回并显示；已显示 → 恢复掩码（不重复请求）。失败走 Toast 并保持掩码 */
async function toggleReveal(row: Record<string, unknown>): Promise<void> {
  const id = String(row.id);
  if (isRevealed(row)) {
    revealed.value = Object.fromEntries(Object.entries(revealed.value).filter(([key]) => key !== id));
    return;
  }
  const result = await controller.RevealPassword(id);
  if ("error" in result) {
    showToast(result.error, "error");
    return;
  }
  revealed.value = { ...revealed.value, [id]: result.password };
}

onMounted(() => {
  void controller.LoadAccounts();
  void controller.LoadRoles();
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
      empty-text="当前没有可管理的账户"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #actions>
        <button
          v-perm="'user:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'hrm-account-create' })"
        >
          新建账户
        </button>
      </template>
      <!-- 角色列（唯一的弹性列）：内容给最小宽度，保证加入密码列后不被挤到逐字换行；更窄的屏幕由表格容器横向滚动 -->
      <template #cell-rolesText="{ value }">
        <span class="hrm-account__roles">{{ value }}</span>
      </template>
      <!-- 密码列（仅持有 user:reveal 的会话有这一列）：默认掩码，行内眼睛点击才显示；点击不触发行点击（不打开抽屉） -->
      <template #cell-password="{ row }">
        <span class="hrm-account__secret">
          <span class="hrm-account__secret-text">{{ passwordText(row) }}</span>
          <button
            class="hrm-account__eye"
            type="button"
            :disabled="controller.Revealing"
            :aria-label="`${isRevealed(row) ? '隐藏' : '显示'} ${String(row.username)} 的密码`"
            @click.stop="toggleReveal(row)"
          >
            <svg v-if="isRevealed(row)" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8Z" fill="none" stroke="currentColor" stroke-width="1.3" />
              <path d="m3.5 12.5 9-9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
            </svg>
            <svg v-else viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8Z" fill="none" stroke="currentColor" stroke-width="1.3" />
              <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.3" />
            </svg>
          </button>
        </span>
      </template>
      <template #cell-levelGroup="{ value, row }">
        <StatusBadge :status="String(value)" :map="LEVEL_META" />
        <span class="hrm-account__level">{{ row.level }} 级</span>
      </template>
      <!-- 工作状态（领域 v2.9/D43）：徽标展示（on_duty 在岗 / rest 休息） -->
      <template #cell-workStatus="{ value }">
        <StatusBadge :status="String(value)" :map="WORK_STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `账户 ${current.username}` : ''" :width="520">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>工号</dt><dd>{{ current.employeeNo }}</dd></div>
          <div><dt>账号</dt><dd>{{ current.username }}</dd></div>
          <div><dt>姓名</dt><dd>{{ current.displayName }}</dd></div>
          <div><dt>手机号</dt><dd>{{ current.phone }}</dd></div>
          <div><dt>角色</dt><dd>{{ controller.RoleNamesOf(current.roleIds) }}</dd></div>
          <div><dt>层级</dt><dd>{{ controller.LevelTextOf(current.level) }}</dd></div>
          <div><dt>工作状态</dt><dd>{{ WORK_STATUS_META[current.workStatus]?.label ?? current.workStatus }}</dd></div>
          <div><dt>创建时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>

        <!-- 操作区：全部 v-perm + Acting 统一禁点（重置密码复用 user:edit，D33/D36） -->
        <div class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <button v-perm="'user:edit'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="editAccount">编辑</button>
          <button v-perm="'user:edit'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="openReset">重置密码</button>
          <button v-perm="'user:delete'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="openDelete">删除账户</button>
        </div>
      </template>
    </DetailDrawer>

    <!-- 重置密码确认弹窗：重置后该账户的会话全部吊销，需重新登录 -->
    <FormDialog
      v-model="resetVisible"
      :title="current ? `重置密码 ${current.username}` : ''"
      confirm-text="确认重置"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) resetError = ''; }"
      @confirm="submitReset"
    >
      <div v-if="current" class="doc-list__receive">
        <p class="doc-list__receive-line">
          确认为账户 <b>{{ current.username }}</b>（{{ current.displayName }}）重置密码？原密码立即失效，新密码为随机 6 位数字。
        </p>
        <p v-if="resetError" class="doc-list__receive-error">{{ resetError }}</p>
      </div>
    </FormDialog>

    <!-- 重置密码结果弹窗：随机新密码明文只显示这一次（服务端不留存） -->
    <FormDialog
      :model-value="resetResult !== null"
      title="密码已重置"
      cancel-text="关闭"
      confirm-text="我已记下"
      @update:model-value="(v: boolean) => { if (!v) resetResult = null; }"
      @confirm="resetResult = null"
    >
      <div v-if="resetResult" class="doc-list__receive">
        <p class="doc-list__receive-line">账户 <b>{{ current?.username }}</b> 的新密码：</p>
        <p class="hrm-account__password">{{ resetResult.password }}</p>
        <p class="doc-list__hint">新密码仅显示一次，请尽快转告本人；对方需重新登录。</p>
      </div>
    </FormDialog>

    <!-- 删除确认弹窗（软删除：不可登录，历史单据保留） -->
    <FormDialog
      v-model="deleteVisible"
      :title="current ? `删除账户 ${current.username}` : ''"
      confirm-text="确认删除"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) deleteError = ''; }"
      @confirm="submitDelete"
    >
      <div v-if="current" class="doc-list__receive">
        <p class="doc-list__receive-line">
          确认删除账户 <b>{{ current.username }}</b>（{{ current.displayName }}）？删除后该账户不可登录，历史单据保留。
        </p>
        <p v-if="deleteError" class="doc-list__receive-error">{{ deleteError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
