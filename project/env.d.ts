/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

import "vue-router";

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

