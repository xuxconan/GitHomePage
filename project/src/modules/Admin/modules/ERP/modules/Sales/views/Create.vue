<script setup lang="ts">
// 销售单新建页（D4，v1.2-r12）：客户 + 行项目编辑器（成品字典下拉 + 正整数数量）。
// client 预校验（controller.ValidateForm）→ so.create → 成功 Toast + 跳回列表页（评审决议②）；
// 服务端校验为最终防线，业务码文案展示在表单顶部。
import { computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import SalesController from "../controller";

const router = useRouter();
const route = useRoute();
const controller = SalesController.Inst;

const FINISHED_PLACEHOLDER = "请选择成品";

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
        controller.CreateError = `未找到销售单 ${id}（可能已删除或已归档）`;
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
  showToast(isEdit.value ? `销售单 ${result.id} 已修改，重新提交审核` : `销售单 ${result.id} 创建成功`);
  await router.push({ name: "erp-sales-list" });
}

onMounted(loadForm);
watch(editId, (id, prev) => {
  if (id !== prev) void loadForm(); // A12：query 变化重装载（修复同路由跳转时旧单残留）
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">{{ isEdit ? "编辑销售单" : "新建销售单" }}</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">客户</span>
        <input
          v-model="controller.Customer"
          class="doc-create__input"
          type="text"
          placeholder="客户名称（必填）"
        />
      </label>

      <div class="doc-create__lines">
        <p class="doc-create__label">行项目（成品）</p>
        <div v-for="(line, i) in controller.Lines" :key="i" class="doc-create__line">
          <select v-model="line.productCode" class="doc-create__input" :aria-label="`第 ${i + 1} 行物料`">
            <option value="" disabled>{{ FINISHED_PLACEHOLDER }}</option>
            <option v-for="m in controller.Materials.filter((x) => x.type === 'finished')" :key="m.code" :value="m.code">
              {{ m.code }} · {{ m.name }}
            </option>
          </select>
          <input
            v-model.number="line.qty"
            class="doc-create__input doc-create__qty"
            type="number"
            min="1"
            step="1"
            aria-label="数量"
          />
          <button class="doc-create__line-remove" type="button" aria-label="移除行" @click="controller.RemoveLine(i)">×</button>
        </div>
        <button class="doc-create__line-add" type="button" @click="controller.AddLine">+ 添加行</button>
        <p v-if="controller.Lines.length === 0" class="doc-create__lines-hint">尚未添加行项目</p>
      </div>

      <footer class="doc-create__footer">
        <button class="doc-create__submit" type="button" :disabled="controller.Submitting" @click="submit">
          {{ controller.Submitting ? "提交中…" : isEdit ? "提交修改" : "提交销售单" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
