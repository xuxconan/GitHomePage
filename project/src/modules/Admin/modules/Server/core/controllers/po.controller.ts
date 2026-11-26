// 采购单命令入口。Phase A 的 po:create 守卫/副作用为引擎内置样例处理器（engine.service），
// 端到端贯通权限→字段校验→发号→落账→持久化全管线；po.confirm/receive/cancel 于引擎行为阶段补全。
// Phase B 起本文件承担参数绑定与视图模型映射（经 transportStub 调用，不持 core 实例）。
export const poController = { resource: "po" } as const;
