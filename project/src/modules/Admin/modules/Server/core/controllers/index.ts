// 控制器汇总（架构文档 §3 API 面）。auth 为真实现；业务资源为占位壳——各 *.controller.ts 暂只声明资源名：
// 命令的守卫与副作用全部在 engine.service 的 handlers（D2 已全量落地），传输层 default 分支按方法名直接
// 路由 engine.dispatch（未登记命令 → 1006 UNKNOWN_COMMAND，已登记未实现 → 1007 NOT_IMPLEMENTED）。
export { createAuthController, type AuthController } from "./auth.controller";
export { poController } from "./po.controller";
export { soController } from "./so.controller";
export { moController } from "./mo.controller";
export { woController } from "./wo.controller";
export { ecoController } from "./eco.controller";
export { eqController } from "./eq.controller";
export { sysController } from "./sys.controller";

import { poController } from "./po.controller";
import { soController } from "./so.controller";
import { moController } from "./mo.controller";
import { woController } from "./wo.controller";
import { ecoController } from "./eco.controller";
import { eqController } from "./eq.controller";
import { sysController } from "./sys.controller";

export const controllers = {
  po: poController,
  so: soController,
  mo: moController,
  wo: woController,
  eco: ecoController,
  eq: eqController,
  sys: sysController,
} as const;
