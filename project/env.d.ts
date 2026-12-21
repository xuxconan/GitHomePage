/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

import "vue-router";

import type { PerspectiveCamera, Scene } from "three";

// 自定义环境变量类型声明
interface ImportMetaEnv {
  /** 部署子路径，如 /GitHomePage/ */
  readonly VITE_BASE: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// 路由meta字段类型声明（声明合并进vue-router的RouteMeta）
declare module "vue-router" {
  interface RouteMeta {
    /** NavBar面包屑展示名 */
    label?: string;
    /** 是否是页面（v1.2-r10）：页面路由 true；布局等框架层级缺省 false——NavBar 返回只落 isPage 节点 */
    isPage?: boolean;
    /** 子系统标识（erp/mes/plm/hrm）：registry 注册布局路由时写入，App.vue 据此挂载 body 主题 class */
    sysPath?: string;
  }
}

declare global {
  interface Window {
    /** DTWIN 调试：数字孪生场景引用（TwinWorld 创建时挂载，Unmount 时清除）——控制台直查节点数据 */
    __twinScene?: Scene;
    /** DTWIN 调试：数字孪生相机引用（与 __twinScene 同步挂载/清除） */
    __twinCamera?: PerspectiveCamera;
    /** DTWIN 调试：OrbitControls 引用（与 __twinCamera 同步挂载/清除）——控制台直设 position/target 摆机位（仅改 rotation 会被 lookAt 每帧覆盖） */
    __twinControls?: { target: { copy(v: { x: number; y: number; z: number }): void }; update(): void };
  }
}

