<script setup lang="ts">
// 变更单列表页（D6，d6-plm-pages.md §4.1）：ListView 三件套 + StatCard + DetailDrawer 状态推进操作区。
// ECO 领域差异：无编辑/删除命令（draft 只能提交或取消）、无审核人/归档字段（排序仅 createdAt）；
// 提交/批准/驳回同 ERP 审核流直接按钮，发布/取消走确认弹窗（决议②：发布预览新版本号）。
// 命令成功 Toast + 整体重查；发布生成新 BOM 版本（L4 联动）服务端同一事务完成，重查即见。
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
import EcoController from "../controller";

import type { Eco } from "../../../../Server/core";

const router = useRouter();
const controller = EcoController.Inst;

// 状态 → 徽标映射（受控组件约定：映射由使用方传入；approved=warning 提醒待发布；
// obsolete=已失效为 D30 终态——同基线竞争单被他单批准/发布自动置入）
const STATUS_META: Record<string, BadgeMeta> = {
  draft: { label: "草稿", type: "info" },
  submitted: { label: "审批中", type: "primary" },
  approved: { label: "已批准", type: "warning" },
  released: { label: "已发布", type: "success" },
  rejected: { label: "已驳回", type: "danger" },
  cancelled: { label: "已取消", type: "info" },
  obsolete: { label: "已失效", type: "info" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "草稿", value: "draft" },
    { label: "审批中", value: "submitted" },
    { label: "已批准", value: "approved" },
    { label: "已驳回", value: "rejected" },
    { label: "已发布", value: "released" },
    { label: "已取消", value: "cancelled" },
    { label: "已失效", value: "obsolete" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "单号", width: 110 },
  { key: "productCode", label: "产品", width: 90 },
  { key: "linesSummary", label: "变更后明细", width: 220 },
  { key: "baseBomText", label: "基线版本", width: 130 },
  { key: "newBomText", label: "新版本", width: 130 },
  { key: "status", label: "状态", width: 96 },
  { key: "createdByName", label: "创建人", width: 104 },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Ecos.map((eco) => ({
    ...eco,
    linesSummary: eco.newLines.map((l) => `${l.materialCode}×${l.qty}`).join(" + "),
    baseBomText: eco.baseBomId || "—", // draft 期基线为空串（submit 时落账）
    newBomText: eco.newBomId ?? "—",
    createdByName: controller.NameOf(eco.createdBy),
    createdAtText: formatDateTime(eco.createdAt),
  })),
);

const stats = computed(() => [
  { label: "变更单总数", value: controller.Ecos.length },
  { label: "草稿", value: controller.Ecos.filter((e) => e.status === "draft").length },
  { label: "审批中", value: controller.Ecos.filter((e) => e.status === "submitted").length },
  { label: "已发布", value: controller.Ecos.filter((e) => e.status === "released").length },
]);

// 详情抽屉（选中单据 = 视图态；命令后从重查快照按 id 取最新）
const current = ref<Eco | null>(null);
const drawerVisible = ref(false);

/** 排序变化（D24）：服务端排序重查（分页跨页顺序正确） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  void controller.LoadEcos(sort ? { field: sort.key as "createdAt", order: sort.order } : undefined);
}

function openDrawer(eco: Record<string, unknown>): void {
  current.value = eco as unknown as Eco; // 展示行 = 原始快照 + 派生展示字段
  drawerVisible.value = true;
}

/** 命令后同步抽屉内的单据为最新快照 */
function syncCurrent(): void {
  if (!current.value) return;
  current.value = controller.Ecos.find((e) => e.id === current.value!.id) ?? current.value;
}

/** 提交审核（draft → submitted，落基线） */
async function submitForReview(): Promise<void> {
  if (!current.value) return;
  const error = await controller.SubmitForReview(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("变更单已提交审批，基线已锁定");
    syncCurrent();
  }
}

/** 批准（submitted → approved） */
async function approveEco(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Approve(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("变更单已批准");
    syncCurrent();
  }
}

/** 驳回（submitted → rejected 终态） */
async function rejectEco(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Reject(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("变更单已驳回", "info");
    syncCurrent();
  }
}

// ── 发布确认弹窗（决议②：预览将生成的新版本号，生成后旧版永久 superseded） ──
const releaseVisible = ref(false);
const releaseError = ref("");

function openRelease(): void {
  releaseError.value = "";
  releaseVisible.value = true;
}

async function submitRelease(): Promise<void> {
  if (!current.value) return;
  const result = await controller.Release(current.value.id);
  if ("error" in result) {
    releaseError.value = result.error;
    return;
  }
  showToast(`已发布，新版本 ${result.bomId} 已生效`);
  releaseVisible.value = false;
  syncCurrent();
}

// ── 取消确认弹窗（draft 专用，不可恢复——ECO 无编辑命令，建错只能取消重开） ──
const cancelVisible = ref(false);
const cancelError = ref("");

function openCancel(): void {
  cancelError.value = "";
  cancelVisible.value = true;
}

async function submitCancel(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Cancel(current.value.id);
  if (error) {
    cancelError.value = error;
    return;
  }
  showToast("变更单已取消", "info");
  cancelVisible.value = false;
  drawerVisible.value = false;
}

onMounted(() => {
  void controller.LoadEcos();
  void controller.LoadRefs();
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
      empty-text="暂无变更单，点击「新建变更单」开始产品配方变更"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #actions>
        <button
          v-perm="'eco:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'plm-eco-create' })"
        >
          新建变更单
        </button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `变更单 ${current.id}` : ''" :width="520">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>产品</dt><dd>{{ current.productCode }}</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>创建人</dt><dd>{{ controller.NameOf(current.createdBy) }} · {{ formatDateTime(current.createdAt) }}</dd></div>
          <div><dt>基线版本</dt><dd>{{ current.baseBomId || "—（提交审核时锁定）" }}</dd></div>
          <div><dt>新版本</dt><dd>{{ current.newBomId ?? (current.status === "obsolete" ? "—（已失效，不会发布）" : "—（发布后生成）") }}</dd></div>
        </dl>
        <p v-if="current.reason" class="doc-list__hint">变更原因：{{ current.reason }}</p>

        <table class="doc-list__lines">
          <thead>
            <tr><th>物料</th><th>名称</th><th>数量</th></tr>
          </thead>
          <tbody>
            <tr v-for="line in current.newLines" :key="line.materialCode">
              <td>{{ line.materialCode }}</td>
              <td>{{ controller.MaterialNameOf(line.materialCode) }}</td>
              <td>{{ line.qty }}</td>
            </tr>
          </tbody>
        </table>

        <div class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <!-- 草稿：提交审核 + 取消（无编辑命令——建错只能取消重开，d6 §2） -->
          <template v-if="current.status === 'draft'">
            <button v-perm="'eco:submit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="submitForReview">提交审核</button>
            <button v-perm="'eco:cancel'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="openCancel">取消变更</button>
          </template>
          <!-- 审批中：批准/驳回 -->
          <template v-else-if="current.status === 'submitted'">
            <button v-perm="'eco:approve'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="approveEco">批准</button>
            <button v-perm="'eco:reject'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="rejectEco">驳回</button>
          </template>
          <!-- 已批准：发布（生成新 BOM 版本，不可逆 → 确认弹窗） -->
          <template v-else-if="current.status === 'approved'">
            <button v-perm="'eco:release'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="openRelease">发布变更</button>
          </template>
          <!-- 终态（rejected/cancelled/released）：无操作 -->
        </div>
      </template>
    </DetailDrawer>

    <!-- 发布确认弹窗（决议②）：预览将生成的新版本号（客户端口径与服务端 release 同式） -->
    <FormDialog
      v-model="releaseVisible"
      :title="current ? `发布变更 ${current.id}` : ''"
      confirm-text="确认发布"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) releaseError = ''; }"
      @confirm="submitRelease"
    >
      <div v-if="current" class="doc-list__receive">
        <p class="doc-list__receive-line">
          发布后将生成新 BOM 版本并生效：<b>{{ controller.NextBomIdOf(current.productCode) }}</b>
          （替代 {{ current.baseBomId || "当前生效版本" }}，旧版本永久标记已替代）
        </p>
        <p v-if="releaseError" class="doc-list__receive-error">{{ releaseError }}</p>
      </div>
    </FormDialog>
    <!-- 取消确认弹窗（draft 不可恢复） -->
    <FormDialog
      v-model="cancelVisible"
      :title="current ? `取消变更 ${current.id}` : ''"
      confirm-text="确认取消"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) cancelError = ''; }"
      @confirm="submitCancel"
    >
      <div v-if="current" class="doc-list__receive">
        <p class="doc-list__receive-line">确认放弃此变更单？草稿取消后不可恢复（变更单无编辑命令，如需调整请重新创建）。</p>
        <p v-if="cancelError" class="doc-list__receive-error">{{ cancelError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
