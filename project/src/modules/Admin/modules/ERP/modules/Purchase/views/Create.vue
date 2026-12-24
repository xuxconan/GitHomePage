<script setup lang="ts">
// 采购单新建/编辑页（D4/v1.2-r13）：供应商下拉（字典化，2026-12-22）+ 行项目编辑器（原料字典下拉 + 正整数数量）。
// 供应商改为只读字典下拉：选中即显示发货地址预览；坐标不进表单，po.create/update 由服务端按字典快照落账。
// 编辑模式（D21）：路由带 ?id=<单号> 时回填待审核/未通过单据，提交走 po.update，
// 成功后重归待审核；client 预校验（controller.ValidateForm）→ 服务端校验为最终防线。
import { computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import PurchaseController from "../controller";

const router = useRouter();
const route = useRoute();
const controller = PurchaseController.Inst;

const RAW_MATERIALS_PLACEHOLDER = "请选择原料";

/** 选中供应商的发货地址（下拉预览用）：字典只读数据，未选中/未命中为 null */
const selectedSupplierAddress = computed(
  () => controller.Suppliers.find((s) => s.name === controller.Supplier)?.address ?? null,
);

/** 编辑单号（query.id）：非空 = 编辑模式（D21）——响应式（A12）：同路由 query 变化组件复用不重跑 setup，watch 重装载 */
const editId = computed(() => (typeof route.query.id === "string" && route.query.id ? route.query.id : null));
const isEdit = computed(() => editId.value !== null);

async function loadForm(): Promise<void> {
  controller.ResetForm();
  const tasks: Promise<void>[] = [controller.LoadMaterials(), controller.LoadSuppliers(), controller.LoadUsers()];
  const id = editId.value;
  if (id !== null) {
    // 编辑模式：先拉列表再按 id 回填（单据字典来自 query.list 快照）
    tasks.push(controller.LoadOrders().then(() => {
      if (!controller.FillFrom(id)) {
        controller.CreateError = `未找到采购单 ${id}（可能已删除或已归档）`;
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
  showToast(isEdit.value ? `采购单 ${result.id} 已修改，重新提交审核` : `采购单 ${result.id} 创建成功`);
  await router.push({ name: "erp-purchase-list" });
}

onMounted(loadForm);
watch(editId, (id, prev) => {
  if (id !== prev) void loadForm(); // A12：query 变化重装载（修复同路由跳转时旧单残留）
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">{{ isEdit ? "编辑采购单" : "新建采购单" }}</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">供应商</span>
        <select v-model="controller.Supplier" class="doc-create__input" aria-label="供应商">
          <option value="" disabled>请选择供应商</option>
          <option v-for="s in controller.Suppliers" :key="s.name" :value="s.name">{{ s.name }}</option>
        </select>
      </label>
      <p v-if="selectedSupplierAddress" class="doc-create__addr">
        发货地址：{{ selectedSupplierAddress.text }}（{{ selectedSupplierAddress.lng }}, {{ selectedSupplierAddress.lat }}）
      </p>

      <div class="doc-create__lines">
        <p class="doc-create__label">行项目（原料）</p>
        <div v-for="(line, i) in controller.Lines" :key="i" class="doc-create__line">
          <select v-model="line.materialCode" class="doc-create__input" :aria-label="`第 ${i + 1} 行物料`">
            <option value="" disabled>{{ RAW_MATERIALS_PLACEHOLDER }}</option>
            <option v-for="m in controller.Materials.filter((x) => x.type === 'raw')" :key="m.code" :value="m.code">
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
          {{ controller.Submitting ? "提交中…" : isEdit ? "提交修改" : "提交采购单" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");

/* 供应商发货地址预览（字典化下拉附带展示，2026-12-22）：弱化呈现，不抢行项目焦点 */
.doc-create__addr {
  margin: -4px 0 0;
  font-size: 12px;
  color: var(--color-text-dim);
}
</style>
