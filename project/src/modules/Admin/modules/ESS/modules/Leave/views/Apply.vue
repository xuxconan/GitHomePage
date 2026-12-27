<script setup lang="ts">
// 请假申请页（D11，ESS 全员）：类型必选（扩展9类）/ 开始日期(工作日)+上午下午 / 连续 n*0.5 天 / 事由 /
// 「优先使用年假」复选框 / 显示剩余年假；审批流程区仅"直属领导审批"一行——显示领导姓名，审批结果留空占位
// （提示需直属领导审批，不可操作）。提交后通知直属领导并跳请假单列表。
import { computed, onMounted } from "vue";
import { useRouter } from "vue-router";

import { LEAVE_TYPES } from "../../../../Server/core";

import { showToast } from "../../../../../components/Toast/toast";
import LeaveController from "../controller";

const router = useRouter();
const controller = LeaveController.Inst;

const hasLeader = computed(() => !!controller.Profile && controller.Profile.leaderId !== "");
const leaderText = computed(() => {
  if (!controller.Profile) return "—";
  return hasLeader.value ? controller.Profile.leaderName : "未配置直属领导";
});
const cannotSubmit = computed(
  () => controller.Acting || controller.Loading || (controller.Profile !== null && !hasLeader.value),
);

async function submit(): Promise<void> {
  const error = await controller.Apply();
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast("请假申请已提交，等待直属领导审批", "info");
  await router.push({ name: "ess-leave-list" });
}

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list leave-page">
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <section class="leave-card">
      <header class="leave-card__head">
        <h2 class="leave-card__title">请假申请</h2>
        <p v-if="controller.Profile" class="leave-card__who">
          {{ controller.Profile.name }}（{{ controller.Profile.employeeNo }}）· {{ controller.Profile.deptName }} ·
          <span class="leave-annual">剩余年假：{{ controller.Profile.annualLeaveDays }} 天</span>
        </p>
      </header>

      <div class="leave-form">
        <label class="leave-field">
          <span>请假类型 *</span>
          <select v-model="controller.LeaveType" aria-label="请假类型">
            <option value="">请选择请假类型</option>
            <option v-for="t in LEAVE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
        <label class="leave-field">
          <span>开始日期 *</span>
          <input v-model="controller.StartDate" type="date" aria-label="开始日期" />
        </label>
        <label class="leave-field">
          <span>开始时段 *</span>
          <select v-model="controller.StartHalf" aria-label="开始时段">
            <option value="am">上午（09:00–12:00）</option>
            <option value="pm">下午（13:00–17:00）</option>
          </select>
        </label>
        <label class="leave-field">
          <span>请假时长（天）*</span>
          <input v-model="controller.Days" type="number" min="0.5" step="0.5" placeholder="0.5 的整数倍，如 0.5 / 1 / 1.5" aria-label="请假时长" />
        </label>
        <label class="leave-field leave-field--top">
          <span>请假事由 *</span>
          <textarea v-model="controller.Reason" rows="3" maxlength="200" placeholder="请填写请假事由（1~200 字）" aria-label="请假事由"></textarea>
        </label>
        <label class="leave-check">
          <input v-model="controller.UseAnnualFirst" type="checkbox" />
          <span>优先使用年假（勾选或类型为年假时，审批通过后扣减剩余年假，扣至 0 为止）</span>
        </label>
      </div>

      <section class="leave-approval">
        <h3 class="leave-approval__title">审批流程</h3>
        <div class="leave-approval__row">
          <span class="leave-approval__label">直属领导审批</span>
          <span class="leave-approval__leader">{{ leaderText }}</span>
          <!-- 审批结果留空占位：提示需直属领导审批，申请人不在此操作 -->
          <span class="leave-approval__result" aria-label="审批结果留空"></span>
        </div>
        <p v-if="controller.Profile && !hasLeader" class="leave-hint leave-hint--warn">
          当前员工未配置直属领导，无法提交请假申请；请联系人事在员工档案中补设。
        </p>
        <p v-else class="leave-hint">提交后将通知直属领导审批；审批通过后，在岗状态按请假时段自动切换为"请假"。</p>
      </section>

      <footer class="leave-card__footer">
        <button class="doc-list__new leave-submit" type="button" :disabled="cannotSubmit" @click="submit">提交申请</button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
