// 面板手风琴接入 composable（2026-12-31 用户裁决 v2）：各面板组件标题栏点击收起/展开。
// 状态由 PanelList 集中持有（collapsedMap + togglePanel，provide 下发）——本文件只做 inject 封装，
// 让面板组件一行接入；脱离 PanelList 使用（无 provider）时兜底为恒展开。
import { computed, inject, type ComputedRef } from "vue";

export interface PanelCollapse {
  collapsedMap: Record<string, boolean>;
  togglePanel: (id: string) => void;
}

export const PANEL_COLLAPSE_KEY = "panel-collapse";

interface PanelCollapseBinding {
  isCollapsed: ComputedRef<boolean>;
  onTitleClick: () => void;
}

export function usePanelCollapse(id: string): PanelCollapseBinding {
  const collapse = inject<PanelCollapse>(PANEL_COLLAPSE_KEY);
  if (!collapse) {
    return { isCollapsed: computed(() => false), onTitleClick: () => {} };
  }
  return {
    isCollapsed: computed(() => collapse.collapsedMap[id] === true),
    onTitleClick: () => collapse.togglePanel(id),
  };
}
