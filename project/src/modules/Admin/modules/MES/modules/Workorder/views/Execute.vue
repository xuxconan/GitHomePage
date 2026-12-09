<script setup lang="ts">
// 工单执行页（D5 决议②，工作台）：左侧活动工单清单 + 右侧执行面板。
// 需料对照 = BOM 快照明细 × 批量（D1）vs 已领 pickedQty vs 现库存（不足标红，服务端 5006 兜底）；
// 操作链按状态：created→领料 / picked→开工（自动分配设备 D8）/ in_progress→报工（D11 弹窗录数）；
// 任一命令成功 Toast + 整体重查——L2/L5 联动（MO 累计落账/自动转移、设备占用释放）服务端同一事务完成，重查即见。
import { computed, onMounted, ref, watch } from "vue";

import FormDialog from "@/components/FormDialog/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import WorkorderController, { type WoNeedLine } from "../controller";

import type { WorkOrder } from "../../../../Server/core";

const controller = WorkorderController.Inst;

const STATUS_META: Record<string, BadgeMeta> = {
  created: { label: "待领料", type: "info" },
  picked: { label: "已领料", type: "primary" },
  in_progress: { label: "加工中", type: "warning" },
};

const stats = computed(() => [
  { label: "活动工单", value: controller.ActiveOrders().length },
  { label: "加工中", value: controller.Orders.filter((w) => w.status === "in_progress").length },
  { label: "空闲设备", value: controller.Equipments.filter((e) => e.status === "idle").length },
  { label: "维护中", value: controller.Equipments.filter((e) => e.status === "maintenance").length },
]);

const selected = computed<WorkOrder | null>(() => controller.Selected());
const needLines = computed<WoNeedLine[]>(() => (selected.value ? controller.NeedLinesOf(selected.value) : []));

/** 左清单点选：记选中 id（面板内容经 controller.Selected() 派生，仅认活动工单） */
function select(id: string): void {
  controller.SelectForExecute(id);
}

// ── 报工弹窗（D11 报工质检合一；弹窗态 = 视图态，同 ERP 发货弹窗模式） ──
const reportVisible = ref(false);
const reportQualified = ref(0);
const reportDefective = ref(0);
const reportError = ref("");

function openReport(): void {
  if (!selected.value) return;
  reportQualified.value = selected.value.qty; // 预填：全部合格
  reportDefective.value = 0;
  reportError.value = "";
  reportVisible.value = true;
}

/** 合格数改动自动补报废数 = 批量 − 合格数（可再手改）；非法输入清零报废侧联动 */
function onQualifiedInput(): void {
  if (!selected.value) return;
  const rest = selected.value.qty - reportQualified.value;
  reportDefective.value = Number.isInteger(rest) && rest >= 0 ? rest : 0;
}

async function submitReport(): Promise<void> {
  if (!selected.value) return;
  const invalid = controller.ValidateReport(selected.value, reportQualified.value, reportDefective.value);
  if (invalid) {
    reportError.value = invalid;
    return;
  }
  const error = await controller.Report(selected.value.id, reportQualified.value, reportDefective.value);
  if (error) {
    reportError.value = error;
    return;
  }
  showToast(`报工完成，合格 ${reportQualified.value} 件已入库`);
  reportVisible.value = false;
}

/** 领料/开工（无弹窗命令）：成功 Toast 由各状态语义定制 */
async function runAction(action: "pick" | "start"): Promise<void> {
  if (!selected.value) return;
  const id = selected.value.id;
  const error = action === "pick" ? await controller.Pick(id) : await controller.Start(id);
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast(action === "pick" ? "领料完成，原料已出库" : "已开工，设备自动分配");
}

// ── 取消结清申报弹窗（D26，与列表抽屉同构）──
const cancelVisible = ref(false);
const cancelQualified = ref(0);
const cancelDefective = ref(0);
const cancelError = ref("");

function openCancel(): void {
  if (!selected.value) return;
  cancelQualified.value = 0;
  cancelDefective.value = 0;
  cancelError.value = "";
  cancelVisible.value = true;
}

async function submitCancel(): Promise<void> {
  if (!selected.value) return;
  const wo = selected.value;
  const invalid = controller.ValidateCancel(wo, cancelQualified.value, cancelDefective.value);
  if (invalid) {
    cancelError.value = invalid;
    return;
  }
  const error = await controller.Cancel(wo.id, cancelQualified.value, cancelDefective.value);
  if (error) {
    cancelError.value = error;
    return;
  }
  // Toast 口径：created 未领料无料可退；picked 纯取消全额退料；加工中按是否申报产出区分
  const produced = cancelQualified.value > 0 || cancelDefective.value > 0;
  const message = wo.status === "created"
    ? "工单已取消"
    : produced
      ? "工单已取消结清：产出已入库、报废已落账、未开始用料已退回"
      : "工单已取消，已领物料已全额退回";
  showToast(message, "info");
  cancelVisible.value = false;
}

onMounted(() => {
  void controller.LoadOrders();
  void controller.LoadRefs();
});

// 选中工单从活动清单消失（取消/完成）时清空选中，避免面板滞留旧快照
watch(selected, (value) => {
  if (!value) controller.SelectForExecute("");
});
</script>

<template>
  <main class="wo-execute">
    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>

    <div class="wo-execute__layout">
      <!-- 左：活动工单清单 -->
      <aside class="wo-execute__list">
        <p class="wo-execute__list-title">活动工单</p>
        <p v-if="controller.ActiveOrders().length === 0" class="doc-list__hint">
          暂无活动工单，请先在「工单列表」新建（须先有已下达的生产订单）
        </p>
        <button
          v-for="wo in controller.ActiveOrders()"
          :key="wo.id"
          class="wo-execute__item"
          :class="{ 'is-active': wo.id === controller.SelectedId }"
          type="button"
          @click="select(wo.id)"
        >
          <span class="wo-execute__item-id">{{ wo.id }}</span>
          <span class="wo-execute__item-desc">{{ wo.productCode }} × {{ wo.qty }}</span>
          <StatusBadge :status="wo.status" :map="STATUS_META" />
        </button>
      </aside>

      <!-- 右：执行面板 -->
      <section class="wo-execute__panel">
        <template v-if="selected">
          <header class="wo-execute__head">
            <h3 class="wo-execute__title">{{ selected.id }} · {{ selected.productCode }} × {{ selected.qty }}</h3>
            <StatusBadge :status="selected.status" :map="STATUS_META" />
          </header>
          <p class="wo-execute__meta">
            所属 {{ selected.productionOrderId }} · BOM 快照 {{ selected.bomId }}（创建时锁定，D1）
          </p>

          <p class="wo-execute__label">需料对照（BOM 明细 × 批量）</p>
          <table class="wo-execute__table">
            <thead>
              <tr><th>物料</th><th>需料</th><th>已领</th><th>现库存</th><th>判定</th></tr>
            </thead>
            <tbody>
              <tr v-for="line in needLines" :key="line.materialCode" :class="{ 'is-short': line.short }">
                <td>{{ line.materialCode }}</td>
                <td>{{ line.need }}</td>
                <td>{{ line.picked }}</td>
                <td>{{ line.stock }}</td>
                <td>{{ line.short ? "不足" : "充足" }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="needLines.length === 0" class="doc-list__hint">BOM 快照缺失（异常态，请重置演示数据）</p>

          <p class="wo-execute__label">占用设备</p>
          <p class="wo-execute__meta">{{ selected.equipmentId ?? "—（开工后自动分配，D8）" }}</p>

          <div class="wo-execute__ops" :class="{ 'is-acting': controller.Acting }">
            <template v-if="selected.status === 'created'">
              <button v-perm="'wo:pick'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="runAction('pick')">领料</button>
            </template>
            <template v-else-if="selected.status === 'picked'">
              <button v-perm="'wo:start'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="runAction('start')">开工</button>
            </template>
            <template v-else-if="selected.status === 'in_progress'">
              <button v-perm="'wo:report'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="openReport">报工</button>
            </template>
            <button v-perm="'wo:cancel'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="openCancel">取消</button>
          </div>
        </template>
        <p v-else class="wo-execute__empty">从左侧选择一张活动工单开始执行</p>
      </section>
    </div>

    <FormDialog
      v-model="reportVisible"
      :title="selected ? `工单报工 ${selected.id}` : ''"
      confirm-text="确认报工"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) reportError = ''; }"
      @confirm="submitReport"
    >
      <div v-if="selected" class="wo-execute__report">
        <p class="wo-execute__report-line">批量 {{ selected.qty }} 件 · 合格数 + 报废数必须等于批量</p>
        <label class="wo-execute__report-field">
          <span>合格数</span>
          <input v-model.number="reportQualified" type="number" min="0" :max="selected.qty" step="1" @input="onQualifiedInput" />
        </label>
        <label class="wo-execute__report-field">
          <span>报废数</span>
          <input v-model.number="reportDefective" type="number" min="0" :max="selected.qty" step="1" />
        </label>
        <p v-if="reportError" class="wo-execute__report-error">{{ reportError }}</p>
      </div>
    </FormDialog>
    <!-- 取消（D26/D29）：未开工（created/picked）= 确认式纯取消（picked 全额退料）；加工中 = 申报结清 -->
    <FormDialog
      v-model="cancelVisible"
      :title="selected ? `取消工单 ${selected.id}` : ''"
      :confirm-text="selected?.status === 'in_progress' ? '确认取消结清' : '确认取消'"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) cancelError = ''; }"
      @confirm="submitCancel"
    >
      <div v-if="selected" class="wo-execute__report">
        <p v-if="selected.status === 'created'" class="wo-execute__report-line">未投产工单：无产出、无领料占用，确认后直接取消。</p>
        <p v-else-if="selected.status === 'picked'" class="wo-execute__report-line">已领料未开工：无产出，确认后已领物料全额退回（未开工就是全部未开始）。</p>
        <template v-else>
          <p class="wo-execute__report-line">
            中断结清：合格数成品入库、报废数落账（不入库）；已完成 + 报废不可超过批量 {{ selected.qty }}（刚好做完可满额补报，此时无料可退）；
            未开始部分（批量 − 合格 − 报废）的用料自动退回，已完成部分用料视为已消耗。
          </p>
          <label class="wo-execute__report-field">
            <span>合格数</span>
            <input v-model.number="cancelQualified" type="number" min="0" :max="selected.qty" step="1" />
          </label>
          <label class="wo-execute__report-field">
            <span>报废数</span>
            <input v-model.number="cancelDefective" type="number" min="0" :max="selected.qty" step="1" />
          </label>
        </template>
        <p v-if="cancelError" class="wo-execute__report-error">{{ cancelError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
