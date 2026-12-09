<script setup lang="ts">
// 变更单新建页（D6，d6-plm-pages.md §4.2）：成品下拉 + 基线对照 + 行项目编辑器 + 变更原因。
// 决议①：选中成品后行明细自动预填该产品 active BOM（基于现配方修改，改一行即实质变更）；
// 无编辑模式（领域无 eco.update）——client 预检 → eco.create → 成功 Toast 跳回列表；
// 6003 无实质变更双保险：ValidateForm 预检 + 服务端 eco.create 即拦（v2.3 D31，d6 决议③推翻原"不做预检"案）。
import { computed, onMounted } from "vue";
import { useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import EcoController from "../controller";

const router = useRouter();
const controller = EcoController.Inst;

const PRODUCT_PLACEHOLDER = "请选择成品";
const MATERIAL_PLACEHOLDER = "请选择物料";

/** 成品下拉（仅 finished）；原料行下拉（仅 raw，同采购） */
const finishedProducts = computed(() => controller.Materials.filter((m) => m.type === "finished"));
const rawMaterials = computed(() => controller.Materials.filter((m) => m.type === "raw"));

/** 基线对照（决议①）：选中成品的当前生效版本；null = 无生效 BOM（警示不阻断，服务端 submit 4004 兜底） */
const activeBom = computed(() =>
  controller.ProductCode ? controller.ActiveBomOf(controller.ProductCode) ?? null : null,
);

async function submit(): Promise<void> {
  const result = await controller.Submit();
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(`变更单 ${result.id} 创建成功（草稿）`);
  await router.push({ name: "plm-eco-list" });
}

onMounted(async () => {
  await controller.ResetForm();
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">新建变更单</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">被变更成品</span>
        <select
          :value="controller.ProductCode"
          class="doc-create__input"
          aria-label="被变更成品"
          @change="controller.PickCreateProduct(($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>{{ PRODUCT_PLACEHOLDER }}</option>
          <option v-for="m in finishedProducts" :key="m.code" :value="m.code">
            {{ m.code }} · {{ m.name }}
          </option>
        </select>
      </label>

      <!-- 基线对照（决议①）：载入现配方修改的锚点；无生效 BOM 时警示但不阻断建草稿 -->
      <p v-if="controller.ProductCode" class="eco-create__baseline" :class="{ 'is-warning': !activeBom }">
        <template v-if="activeBom">基于 {{ activeBom.id }}（当前生效版本）修改，行明细已预填</template>
        <template v-else>该产品暂无生效 BOM，提交审核将无法通过（须先有 v1 基线）</template>
      </p>

      <div class="doc-create__lines">
        <p class="doc-create__label">变更后明细（完整明细，非增量）</p>
        <div v-for="(line, i) in controller.Lines" :key="i" class="doc-create__line">
          <select v-model="line.materialCode" class="doc-create__input" :aria-label="`第 ${i + 1} 行物料`">
            <option value="" disabled>{{ MATERIAL_PLACEHOLDER }}</option>
            <option v-for="m in rawMaterials" :key="m.code" :value="m.code">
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
        <p v-if="controller.Lines.length === 0" class="doc-create__lines-hint">尚未添加变更明细</p>
      </div>

      <label class="doc-create__field">
        <span class="doc-create__label">变更原因</span>
        <input
          v-model="controller.Reason"
          class="doc-create__input"
          type="text"
          placeholder="选填，如：工艺升级 / 成本优化"
        />
      </label>

      <footer class="doc-create__footer">
        <button class="doc-create__submit" type="button" :disabled="controller.Submitting" @click="submit">
          {{ controller.Submitting ? "提交中…" : "提交变更单" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
