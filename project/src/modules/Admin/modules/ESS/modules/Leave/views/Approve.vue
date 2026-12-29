<script setup lang="ts">
// 请假审批页（D11，ESS）：从请假单列表待审批行进入（?id=LV-xxxx）。展示请假详情与直属领导审批区；
// 本人为该单直属领导且状态待审批时显示 通过 / 驳回（单级审批）；其余情况只读并提示原因。
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";

import FormDialog from "@/components/FormDialog/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import { formatDateTime } from "../../../../../utils/format";
import LeaveController, { LEAVE_HALF_TEXT, LEAVE_STATUS_META } from "../controller";

import type { LeaveRequest } from "../../../../Server/core";

const route = useRoute();
const router = useRouter();
const controller = LeaveController.Inst;

const STATUS_META: Record<string, BadgeMeta> = LEAVE_STATUS_META;

const id = computed(() => (typeof route.query.id === "string" ? route.query.id : ""));
const row = computed<LeaveRequest | null>(() => controller.Requests.find((r) => r.id === id.value) ?? null);
const canApprove = computed(() => row.value !== null && controller.CanApprove(row.value));

const rejectVisible = ref(false);

function backToList(): void {
  void router.push({ name: "ess-leave-list" });
}

async function audit(pass: boolean): Promise<void> {
  if (!row.value) return;
  const error = await controller.Audit(row.value.id, pass);
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast(pass ? "已通过请假申请" : "已驳回请假申请", "info");
  rejectVisible.value = false;
  backToList();
}

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list leave-page">
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>

    <p v-if="controller.Loading && !row" class="leave-hint">加载中…</p>
    <section v-else-if="!id || !row" class="leave-card">
      <p class="leave-hint">未找到请假单，请从请假单列表进入审批页。</p>
      <footer class="leave-card__footer">
        <button class="doc-list__op" type="button" @click="backToList">返回请假单列表</button>
      </footer>
    </section>

    <section v-else class="leave-card">
      <header class="leave-card__head">
        <h2 class="leave-card__title">
          请假审批 · {{ row.id }}
          <StatusBadge :status="row.status" :map="STATUS_META" />
        </h2>
      </header>

      <dl class="leave-detail">
        <div><dt>申请人</dt><dd>{{ row.employeeName }}（{{ row.employeeNo }}）</dd></div>
        <div><dt>请假类型</dt><dd>{{ row.type }}</dd></div>
        <div><dt>开始时间</dt><dd>{{ row.startDate }} {{ LEAVE_HALF_TEXT[row.startHalf] ?? row.startHalf }}</dd></div>
        <div><dt>请假时长</dt><dd>{{ row.days }} 天</dd></div>
        <div><dt>请假事由</dt><dd>{{ row.reason }}</dd></div>
        <div><dt>优先使用年假</dt><dd>{{ row.useAnnualFirst ? "是" : "否" }}</dd></div>
        <div><dt>提交时间</dt><dd>{{ formatDateTime(row.submittedAt) }}</dd></div>
      </dl>

      <section class="leave-approval">
        <h3 class="leave-approval__title">审批</h3>
        <div class="leave-approval__row">
          <span class="leave-approval__label">直属领导审批</span>
          <span class="leave-approval__leader">{{ row.leaderName }}</span>
          <span class="leave-approval__state">
            <template v-if="row.status === 'pending'">待审批</template>
            <template v-else-if="row.status === 'approved'">已通过 · {{ row.reviewedAt ? formatDateTime(row.reviewedAt) : "—" }}</template>
            <template v-else-if="row.status === 'rejected'">已驳回 · {{ row.reviewedAt ? formatDateTime(row.reviewedAt) : "—" }}</template>
            <template v-else>已失效（直属领导变更或领导离职，请重新申请）</template>
          </span>
        </div>
        <p v-if="row.status === 'pending' && !canApprove" class="leave-hint leave-hint--warn">
          当前待直属领导（{{ row.leaderName }}）审批，您不可审批该请假单。
        </p>
        <p v-else-if="canApprove" class="leave-hint">
          通过后若类型为"年假"或勾选了"优先使用年假"，将扣减申请人剩余年假（扣至 0 为止）。
        </p>
      </section>

      <div v-if="canApprove" class="doc-list__ops leave-approve-ops" :class="{ 'is-acting': controller.Acting }">
        <button v-perm="'leave:approve'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="audit(true)">通过</button>
        <button v-perm="'leave:approve'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="rejectVisible = true">驳回</button>
      </div>
      <footer class="leave-card__footer">
        <button class="doc-list__op" type="button" :disabled="controller.Acting" @click="backToList">返回请假单列表</button>
      </footer>
    </section>

    <FormDialog
      :model-value="rejectVisible"
      title="驳回请假申请"
      confirm-text="确认驳回"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) rejectVisible = false; }"
      @confirm="audit(false)"
    >
      <p class="leave-hint">确认驳回 {{ row?.employeeName }} 的请假申请（{{ row?.id }}）？驳回后申请人会收到通知，且不可恢复。</p>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
