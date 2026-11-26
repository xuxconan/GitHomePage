// 销售单命令入口（骨架）。命令处理于引擎行为阶段补全（dispatch 未注册 → 业务码 1005 兜底）；
// Phase B 起本文件承担参数绑定与视图模型映射（经 transportStub 调用，不持 core 实例）。
export const soController = { resource: "so" } as const;
