<script setup lang="ts">
// DetailDrawer —— 通用右侧抽屉（受控组件）：显隐由 modelValue 驱动，内容经默认插槽注入，
// 本组件不含任何业务数据与内部状态。
withDefaults(
  defineProps<{
    modelValue: boolean;
    title: string;
    width?: number | string;
    /** 点击遮罩是否触发关闭 */
    closeOnMask?: boolean;
  }>(),
  { width: 420, closeOnMask: true },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: boolean): void;
}>();

function close(): void {
  emit("update:modelValue", false);
}
</script>

<template>
  <Teleport to="body">
    <Transition name="drawer">
      <div v-if="modelValue" class="detail-drawer__mask" @click.self="closeOnMask && close()">
        <aside class="detail-drawer" :style="{ width: typeof width === 'number' ? `${width}px` : width }">
          <header class="detail-drawer__header">
            <h3 class="detail-drawer__title">{{ title }}</h3>
            <button type="button" class="detail-drawer__close" aria-label="关闭" @click="close">×</button>
          </header>
          <div class="detail-drawer__body">
            <slot />
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
