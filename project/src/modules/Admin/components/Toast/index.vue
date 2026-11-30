<script setup lang="ts">
// Toast host（v1.2-r12）：Teleport 到 body 的右上角提示栈，数据来自 toast 服务（useToasts）。
// 全局唯一实例，App.vue 挂载一次；命令式调用走 showToast()，本组件零 props 零 emits。
import { useToasts } from "./toast";

const { items } = useToasts();
</script>

<template>
  <Teleport to="body">
    <div class="toast-stack" aria-live="polite">
      <TransitionGroup name="toast">
        <div v-for="item in items" :key="item.id" class="toast-stack__item" :class="`is-${item.type}`" role="status">
          {{ item.message }}
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
