<script setup lang="ts">
// 数字孪生大屏(d8 v2):canvas 全幅 + 顶栏(返回/面包屑/刷新)+ 信息组件(悬停标签/设备简卡/
// PanelList 左侧窗口列表:情况窗口+四张详情卡自动排列)+ Loading 遮罩 + WebGL 降级提示。
// 引擎生命周期由 controller 编排(Mount/Unmount);本组件纯展示。
import { onBeforeUnmount, onMounted, ref } from "vue";

import Loading from "@/components/Loading/index.vue";

import TwinController from "../controller";
import { ModelState } from "../controller/model";
import EmployeeCard from "../components/EmployeeCard/index.vue";
import EquipmentCard from "../components/EquipmentCard/index.vue";
import EquipmentDetail from "../components/EquipmentDetail/index.vue";
import HoverLabel from "../components/HoverLabel/index.vue";
import MaterialCard from "../components/MaterialCard/index.vue";
import PanelList from "../components/PanelList/index.vue";
import ProductCard from "../components/ProductCard/index.vue";
import SidePanel from "../components/SidePanel/index.vue";

const controller = TwinController.Inst;
const canvasHost = ref<HTMLElement | null>(null);

onMounted(() => {
  void controller.Mount(canvasHost.value!);
  // 指针交互:事件自 canvas 冒泡到宿主容器,controller 内部换算 ndc 并按下一层配置组归属
  const host = canvasHost.value;
  if (host) {
    host.addEventListener("pointermove", (ev) => controller.HandlePointerMove(ev));
    host.addEventListener("click", (ev) => controller.HandleClick(ev));
    host.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      controller.HandleContextMenu();
    });
  }
});
onBeforeUnmount(() => {
  controller.Unmount();
});
</script>

<template>
  <main class="screen">
    <div ref="canvasHost" class="screen__canvas" />
    <header class="screen__topbar">
      <!-- 顶部焦点层级(root)无上级可返,不渲染返回按钮(d8,2026-12-16) -->
      <button
        v-if="ModelState.path.length > 0"
        class="screen__back"
        type="button"
        @click="controller.Back()"
      >
        ← 返回上级
      </button>
      <nav class="screen__crumbs">
        <span>厂区</span>
        <template v-for="name in ModelState.path" :key="name">
          <span class="screen__crumb-sep">/</span>
          <span class="screen__crumb">{{ name }}</span>
        </template>
      </nav>
      <button class="screen__refresh" type="button" @click="controller.RefreshButton()">
        ↻ 刷新状态
      </button>
    </header>
    <p v-if="ModelState.error" class="screen__error">{{ ModelState.error }}</p>
    <Loading v-if="ModelState.loading" immediate position="absolute" teleport-to=".screen" />
    <HoverLabel />
    <EquipmentCard />
    <!-- 左侧窗口列表容器:显示中的窗口放入后自动排列(有情况窗口时详情在其右侧,无则靠左) -->
    <PanelList>
      <SidePanel />
      <EquipmentDetail />
      <MaterialCard />
      <ProductCard />
      <EmployeeCard />
    </PanelList>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
