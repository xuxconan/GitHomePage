<script setup lang="ts">
// 工单新建页（D5 决议①）：MO 下拉（仅 released/in_production）+ 批量（预填补产配额缺口）。
// 守卫（MO 状态/active BOM/配额 5003）全在服务端，client 预校验（controller.ValidateCreate）只是体验层；
// 提交成功 → Toast + 跳回工单列表（onMounted 自动刷新可见新单）。
import { onMounted } from "vue";
import { useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import WorkorderController from "../controller";

const router = useRouter();
const controller = WorkorderController.Inst;

const MO_PLACEHOLDER = "请选择生产订单";

async function submit(): Promise<void> {
  const result = await controller.Submit();
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(`工单 ${result.id} 创建成功`);
  await router.push({ name: "mes-workorder-list" });
}

onMounted(() => {
  // 工单列表一并装载：配额缺口（QuotaLeftOf）需要该 MO 已有工单的占用数据
  void controller.LoadOrders();
  void controller.ResetForm();
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">新建工单</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">生产订单</span>
        <select
          :value="controller.CreateMoId"
          class="doc-create__input"
          @change="controller.PickCreateMo(($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>{{ MO_PLACEHOLDER }}</option>
          <option v-for="mo in controller.OpenableMos()" :key="mo.id" :value="mo.id">
            {{ mo.id }} · {{ mo.productCode }} × 剩余配额 {{ controller.QuotaLeftOf(mo) }}
          </option>
        </select>
      </label>
      <p class="doc-create__hint">仅显示已下达/生产中的生产订单（待审核订单请先在 ERP 生产管理审核下达）</p>

      <label class="doc-create__field">
        <span class="doc-create__label">工单批量</span>
        <input
          v-model.number="controller.CreateQty"
          class="doc-create__input doc-create__qty"
          type="number"
          min="1"
          step="1"
          placeholder="默认预填剩余配额"
        />
      </label>
      <p class="doc-create__hint">补产配额 = MO 目标数量 + 已报废数量 − 有效工单已占用批量；超配额提交将被服务端拒绝</p>

      <footer class="doc-create__footer">
        <button class="doc-create__submit" type="button" :disabled="controller.Submitting" @click="submit">
          {{ controller.Submitting ? "提交中…" : "提交工单" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
