// 系统命令入口（资源占位壳）。
// sys.reset 重建种子数据，权限点 sys:reset 仅 superadmin（§2.11），实现已在 engine.service 落地；本文件暂只声明资源名。
export const sysController = { resource: "sys" } as const;
