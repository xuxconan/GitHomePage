<script setup lang="ts">
// 请假单列表页（D11，ESS）：服务端只返回本人 + 下级（leaderId 链递归）请假单；行点击——
// 待自己审批（pending 且本人是直属领导）→ 进入审批页；其余 → 只读详情抽屉。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import LeaveController, { LEAVE_HALF_TEXT, LEAVE_STATUS_META } from "../controller";

import type { LeaveRequest } from "../../../../Server/core";

const router = useRouter();
const controller = LeaveController.Inst;

const STATUS_META: Record<string, BadgeMeta> = LEAVE_STATUS_META;

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "单号", width: 96 },
  { key: "applicant", label: "申请人", width: 190 },
  { key: "type", label: "类型", width: 80 },
  { key: "startText", label: "开始时间", width: 150 },
  { key: "daysText", label: "时长", width: 80 },
  { key: "status", label: "状态", width: 96 },
  { key: "submittedText", label: "提交时间", width: 150 },
  { key: "reason", label: "事由" },
];

const tableRows = computed(() =>
  controller.Requests.map((r) => ({
    ...r,
    applicant: `${r.employeeName}（${r.employeeNo}）`,
    startText: `${r.startDate} ${LEAVE_HALF_TEXT[r.startHalf] ?? r.startHalf}`,
    daysText: `${r.days} 天`,
    submittedText: formatDateTime(r.submittedAt),
  })),
);

// 只读详情抽屉（非待我审批行）
const current = ref<LeaveRequest | null>(null);
const drawerVisible = ref(false);

function openRow(row: Record<string, unknown>): void {
  const req = row as unknown as LeaveRequest;
  if (controller.CanApprove(req)) {
    void router.push({ name: "ess-leave-approve", query: { id: req.id } });
    return;
  }
  current.value = req;
  drawerVisible.value = true;
}

function goApply(): void {
  void router.push({ name: "ess-leave-apply" });
}

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list leave-page">
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <p v-if="controller.Profile" class="leave-summary">
      {{ controller.Profile.name }}（{{ controller.Profile.employeeNo }}）· 我的剩余年假：<b>{{ controller.Profile.annualLeaveDays }} 天</b>
      · 列表含本人及全部下级的请假单，待您审批的单据点击后进入审批页。
    </p>
    <ListView
      :columns="COLUMNS"
      :rows="tableRows"
      row-key="id"
      :loading="controller.Loading"
      empty-text="暂无请假单——点击「发起请假」提交申请"
      @row-click="openRow"
    >
      <template #actions>
        <!-- D12：未配置直属领导的员工（含超管/厂长）隐藏发起请假（菜单由服务端 auth.menus 同步隐藏） -->
        <button
          v-if="controller.Profile && controller.Profile.leaderId !== ''"
          v-perm="'leave:apply'"
          class="doc-list__new"
          type="button"
          @click="goApply"
        >发起请假</button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `请假单 ${current.id}` : ''" :width="480">
      <template v-if="current">
        <dl class="leave-detail">
          <div><dt>申请人</dt><dd>{{ current.employeeName }}（{{ current.employeeNo }}）</dd></div>
          <div><dt>类型</dt><dd>{{ current.type }}</dd></div>
          <div><dt>开始时间</dt><dd>{{ current.startDate }} {{ LEAVE_HALF_TEXT[current.startHalf] ?? current.startHalf }}</dd></div>
          <div><dt>时长</dt><dd>{{ current.days }} 天</dd></div>
          <div><dt>事由</dt><dd>{{ current.reason }}</dd></div>
          <div><dt>优先使用年假</dt><dd>{{ current.useAnnualFirst ? "是" : "否" }}</dd></div>
          <div>
            <dt>状态</dt>
            <dd><StatusBadge :status="current.status" :map="STATUS_META" /></dd>
          </div>
          <div><dt>直属领导</dt><dd>{{ current.leaderName }}</dd></div>
          <div><dt>审批时间</dt><dd>{{ current.reviewedAt ? formatDateTime(current.reviewedAt) : "—" }}</dd></div>
        </dl>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
