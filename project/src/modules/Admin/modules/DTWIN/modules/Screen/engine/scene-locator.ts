// 节点查找(d8 §3.3,决议 3):配置树是关注梯度逻辑树,模型场景树是物理树,两者仅靠 name 连接——
// 在父节点(当前关注节点)的场景子树中广度优先搜索,可以不是直属子节点;
// 首个 name 匹配立即返回(重名取 BFS 首个);未命中返回 null(调用方 console.error + 该配置项失效)。

/**
 * 广度优先查找 name:从 root 的直接子级逐层入队,匹配即返回(不入队 root 自身——查找范围是"子树")。
 * 结构化入参(Object3D 的 name/children 子集),vitest 可用普通对象直接断言次序与重名语义。
 */
export function locateByName(root: { name?: string; children?: readonly unknown[] }, name: string): unknown | null {
  const queue: unknown[] = [...(root.children ?? [])];
  while (queue.length > 0) {
    const node = queue.shift();
    if (!node) continue;
    const obj = node as { name?: string; children?: unknown[] };
    if (obj.name === name) return node;
    if (Array.isArray(obj.children)) queue.push(...obj.children);
  }
  return null;
}
