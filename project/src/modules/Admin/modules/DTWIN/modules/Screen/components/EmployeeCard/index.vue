<script setup lang="ts">
// 雇员详情卡(showEmployeeInfo 契约的组件承载):雇员名+工号(v2.9/D43)+部门/职位/性别年龄/学历/在岗状态
// (H2 扩展——employees 真实体投影全字段就绪);位置由 PanelList 容器统一排列,本组件只管内容观感。
// 直连 ModelState 响应式状态。
// 手风琴（2026-12-31 用户裁决）：标题栏点击收起/展开，状态由 PanelList 集中管理。
import { ModelState } from "../../controller/model";
import { usePanelCollapse } from "../PanelList/usePanelCollapse";

const { isCollapsed, onTitleClick } = usePanelCollapse("employee-card");
</script>

<template>
  <aside v-if="ModelState.employeeDetail" class="detail-panel" :class="{ 'is-collapsed': isCollapsed }">
    <p class="detail-panel__title" :aria-expanded="!isCollapsed" @click="onTitleClick">
      <span class="detail-panel__fold" aria-hidden="true">{{ isCollapsed ? "▸" : "▾" }}</span>
      雇员 {{ ModelState.employeeDetail.name }}
    </p>
    <p class="detail-panel__row">工号:{{ ModelState.employeeDetail.employeeNo }}</p>
    <p class="detail-panel__row">部门:{{ ModelState.employeeDetail.deptName }}</p>
    <p class="detail-panel__row">职位:{{ ModelState.employeeDetail.positionName }}</p>
    <p class="detail-panel__row">性别/年龄:{{ ModelState.employeeDetail.genderAge }}</p>
    <p class="detail-panel__row">学历:{{ ModelState.employeeDetail.education }}</p>
    <p class="detail-panel__row">状态:{{ ModelState.employeeDetail.workStatusText }}</p>
  </aside>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
