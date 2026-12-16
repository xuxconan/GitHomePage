// 场景匹配器(d8 二阶段,规则 4/7):配置组 node_name 与模型场景树的连接——
// 1) 通配匹配(规则 4):"Material*" 匹配 MaterialA/B,无 * 为精确名;
// 2) 节点解析:在场景树中广度优先收集 pattern 命中的**全部**节点(重名/多实例都收——NODE = 当前触发的那个);
// 3) 拾取映射(规则 7):raycast 命中物沿父链向上,找已解析配置组节点集中**离命中物最近**的祖先
//    (最深匹配——车间子树里有设备实例时,hover 设备命中设备组而非车间组);同一节点命中多组按组声明顺序取首。
// 结构化入参(THREE Object3D 的 name/children/parent 子集),vitest 用普通对象裸测。
export interface SceneNodeLike {
  name?: string;
  children?: SceneNodeLike[];
  parent?: SceneNodeLike | null;
}

/**
 * 通配匹配:* 匹配任意序列(可多处出现),无 * 为精确匹配;大小写敏感。
 * 实现:转义正则元字符后把 \* 还原为 .*,全串匹配。
 */
export function matchesPattern(name: string, pattern: string): boolean {
  const regex = new RegExp(
    `^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );
  return regex.test(name);
}

/** 广度优先收集 root 子树中 name 匹配 pattern 的全部节点(不含 root 自身;隐藏节点也收集,可见性由渲染层管) */
export function resolveGroupNodes<T extends SceneNodeLike = SceneNodeLike>(root: SceneNodeLike, pattern: string): T[] {
  const hits: T[] = [];
  const queue: SceneNodeLike[] = [...(root.children ?? [])];
  while (queue.length > 0) {
    const node = queue.shift()!;
    if (node.name !== undefined && matchesPattern(node.name, pattern)) hits.push(node as T);
    queue.push(...(node.children ?? []));
  }
  return hits;
}

export interface GroupBinding<T = SceneNodeLike> {
  /** 配置组标识(编排层给,如配置组在树中的引用或序号) */
  id: string;
  /** 该组 node_name 解析出的场景节点集合 */
  nodes: Set<T>;
}

/**
 * 拾取映射(规则 7 下半):raycast 的 intersectObjects 已限定"下一层配置组节点及其子树"(编排层负责传参),
 * 本函数只做归属判定——命中物沿 parent 链向上(含命中物自身),返回**第一个**出现在某组节点集合中的祖先
 * (= 离命中物最近的组节点,即最深匹配);同一命中物匹配多组时按 groups 声明顺序取首。
 * 返回 null = 命中物不属于任何下层配置组(编排层忽略——理论上不会发生,拾取集已限定)。
 */
export function matchHitToGroup<T extends SceneNodeLike = SceneNodeLike>(
  hit: SceneNodeLike,
  groups: Array<GroupBinding<T>>,
): { id: string; node: T } | null {
  let cur: SceneNodeLike | null = hit;
  while (cur) {
    for (const binding of groups) {
      if (binding.nodes.has(cur as T)) return { id: binding.id, node: cur as T };
    }
    cur = cur.parent ?? null;
  }
  return null;
}
