<script setup lang="ts">
// BaseChart —— ECharts 容器（受控组件）：图表配置 option 完整由使用方传入，
// 本组件不组装任何业务数据、不含默认图表类型；仅负责生命周期（初始化/更新/自适应/销毁）与 loading。
// 【预留组件】当前无业务调用方（生产构建不含本文件与 echarts），为后续工作台子系统（Dashboard 数据图表）保留——勿删。
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";

const props = withDefaults(
  defineProps<{
    option: EChartsOption;
    height?: number | string;
    loading?: boolean;
  }>(),
  { height: 300, loading: false },
);

const el = ref<HTMLDivElement | null>(null);
let chart: echarts.ECharts | null = null;
let observer: ResizeObserver | null = null;

onMounted(() => {
  if (!el.value) return;
  chart = echarts.init(el.value, null, { renderer: "svg" }); // SVG renderer：矢量清晰且 jsdom 可测
  chart.setOption(props.option);
  // 容器尺寸变化自适应（组件不感知页面布局）
  observer = new ResizeObserver(() => chart?.resize());
  observer.observe(el.value);
});

watch(
  () => props.option,
  (option) => chart?.setOption(option, true), // notMerge：完整替换，保持"option 即所见"的受控语义
  { deep: true },
);

watch(
  () => props.loading,
  (loading) => {
    if (!chart) return;
    if (loading) chart.showLoading();
    else chart.hideLoading();
  },
  { immediate: true }, // 初值为 true 时挂载即显示 loading（v1.2-r20 修复：原仅值变化才生效）
);

onBeforeUnmount(() => {
  observer?.disconnect();
  chart?.dispose();
  chart = null;
});
</script>

<template>
  <div class="base-chart" :style="{ height: typeof height === 'number' ? `${height}px` : height }">
    <div ref="el" class="base-chart__canvas" />
  </div>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
