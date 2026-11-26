// 系统命令入口（骨架）。
// sys.reset 重建种子数据，权限点 sys:reset 仅 superadmin（§2.11），实现于引擎行为阶段补全。
export const sysController = { resource: "sys" } as const;
