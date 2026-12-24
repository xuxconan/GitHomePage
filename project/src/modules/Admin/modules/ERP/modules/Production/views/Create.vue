<script setup lang="ts">
// 生产订单新建页（D4，v1.2-r12）：单产品单数量（D6）——成品下拉 + 数量。
// 下达时需产品有 active BOM（服务端守卫 MO_NO_ACTIVE_BOM）。
import { computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import ProductionController from "../controller";

const router = useRouter();
const route = useRoute();
const controller = ProductionController.Inst;

/** 编辑单号（query.id）：非空 = 编辑模式（D21）——响应式（A12）：同路由 query 变化组件复用不重跑 setup，watch 重装载 */
const editId = computed(() => (typeof route.query.id === "string" && route.query.id ? route.query.id : null));
const isEdit = computed(() => editId.value !== null);

async function loadForm(): Promise<void> {
  controller.ResetForm();
  const tasks: Promise<void>[] = [controller.LoadMaterials(), controller.LoadUsers()];
  const id = editId.value;
  if (id !== null) {
    tasks.push(controller.LoadOrders().then(() => {
      if (!controller.FillFrom(id)) {
        controller.CreateError = `未找到生产订单 ${id}（可能已删除或已归档）`;
      }
    }));
  }
  await Promise.all(tasks);
}

async function submit(): Promise<void> {
  const result = await controller.Submit(editId.value);
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(isEdit.value ? `生产订单 ${result.id} 已修改，重新提交审核` : `生产订单 ${result.id} 创建成功`);
  await router.push({ name: "erp-production-list" });
}

onMounted(loadForm);
watch(editId, (id, prev) => {
  if (id !== prev) void loadForm(); // A12：query 变化重装载（修复同路由跳转时旧单残留）
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">{{ isEdit ? "编辑生产订单" : "新建生产订单" }}</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">成品</span>
        <select v-model="controller.ProductCode" class="doc-create__input">
          <option value="" disabled>请选择成品</option>
          <option v-for="m in controller.Materials.filter((x) => x.type === 'finished')" :key="m.code" :value="m.code">
            {{ m.code }} · {{ m.name }}
          </option>
        </select>
      </label>

      <label class="doc-create__field">
        <span class="doc-create__label">数量</span>
        <input
          v-model.number="controller.Qty"
          class="doc-create__input doc-create__qty"
          type="number"
          min="1"
          step="1"
        />
      </label>
      <p class="doc-create__hint">单订单单产品（D6）：审核通过后下达，再到 MES 新建工单（工单创建时快照产品 active BOM）</p>

      <footer class="doc-create__footer">
        <button class="doc-create__submit" type="button" :disabled="controller.Submitting" @click="submit">
          {{ controller.Submitting ? "提交中…" : isEdit ? "提交修改" : "提交生产订单" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
