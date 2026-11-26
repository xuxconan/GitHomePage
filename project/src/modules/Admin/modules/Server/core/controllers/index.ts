// 控制器汇总（架构文档 §3 API 面）。auth 为真实现；业务资源为骨架壳，
// 引擎行为阶段补全后各自承担参数绑定 → dispatch 的薄壳职责。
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
