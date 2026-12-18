// 关注梯度配置 schema v2(d8 二阶段,2026-12-16 用户定稿,见 assets/setting/factory.json 规则注释):
// - 配置组树:node_name(通配 *,如 Equipment*)+ orbit + callbacks + children;root 另有 init_func/prefab_map
// - callbacks 九键:enter/leave/dive_from/dive_to/back_from/back_to/click/hover_in/hover_out
// - "//" 开头的键是注释(用户在 JSON 里模拟注释),解析时**深度剥离**
// - 区间两种等价形态:[min,max] 数组或 {min,max} 对象,解析时归一化为对象(未归一化会让滑轨取 .min 得 undefined → NaN,旧版教训)
// - 0 占位不做 schema 层处理(原样透传,orbit.ts 运行期容错:0 无业务意义视为未配置)
// 结构校验失败收集 errors 不抛出(大屏零中断);旧 schema(types.ts)由装配层切换后废弃。

export interface Range {
  min: number;
  max: number;
}

/** orbit 位置/注视点:纯 xyz 为世界坐标;带 node 为该节点局部坐标偏移转世界(node 可为 "NODE" 保留字=当前触发实例) */
export interface OrbitPosConfig {
  x?: number;
  y?: number;
  z?: number;
  node?: string;
}

export interface OrbitConfig {
  camera_position?: OrbitPosConfig;
  target?: OrbitPosConfig;
  distance?: Range;
  angle?: {
    polar?: Range;
    azimuth?: Range;
  };
}

export type CallbackKey =
  | "enter"
  | "leave"
  | "dive_from"
  | "dive_to"
  | "back_from"
  | "back_to"
  | "click"
  | "hover_in"
  | "hover_out";

export type CallbacksConfig = Partial<Record<CallbackKey, string>>;

/** 一个配置组:root 无 node_name;node_name 支持 * 通配匹配多个实例;layer_name = 层级显示名(面包屑/面板标题) */
export interface ConfigGroup {
  layer_name?: string;
  node_name?: string;
  orbit?: OrbitConfig;
  callbacks?: CallbacksConfig;
  children?: ConfigGroup[];
}

/** 根配置:init_func 读取配置后立即执行;prefab_map = prefab 名 → 文件名对应表(传给装载方法) */
export interface TwinSetting extends ConfigGroup {
  init_func?: string;
  prefab_map?: Record<string, string>;
}

export type ParseSettingResult =
  | { ok: true; setting: TwinSetting }
  | { ok: false; errors: string[] };

const CALLBACK_KEYS: readonly CallbackKey[] = [
  "enter", "leave", "dive_from", "dive_to", "back_from", "back_to", "click", "hover_in", "hover_out",
];

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** 区间两种等价形态:[min,max] 或 {min,max} → 归一化为 {min,max} */
function normalizeRange(v: unknown): Range | undefined {
  if (Array.isArray(v)) {
    if (v.length === 2 && isNumber(v[0]) && isNumber(v[1])) return { min: v[0], max: v[1] };
    return undefined;
  }
  if (typeof v === "object" && v !== null) {
    const r = v as Record<string, unknown>;
    if (isNumber(r.min) && isNumber(r.max)) return { min: r.min, max: r.max };
  }
  return undefined;
}

function normalizePos(v: unknown): OrbitPosConfig | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  const hasXYZ = r.x !== undefined || r.y !== undefined || r.z !== undefined;
  if (!hasXYZ && typeof r.node !== "string") return undefined;
  const pos: OrbitPosConfig = {};
  if (r.x !== undefined) {
    if (!isNumber(r.x)) return undefined;
    pos.x = r.x;
  }
  if (r.y !== undefined) {
    if (!isNumber(r.y)) return undefined;
    pos.y = r.y;
  }
  if (r.z !== undefined) {
    if (!isNumber(r.z)) return undefined;
    pos.z = r.z;
  }
  if (r.node !== undefined) {
    if (typeof r.node !== "string") return undefined;
    pos.node = r.node;
  }
  return pos;
}

function normalizeAngle(v: unknown): OrbitConfig["angle"] | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  const angle: NonNullable<OrbitConfig["angle"]> = {};
  if (r.polar !== undefined) {
    angle.polar = normalizeRange(r.polar);
    if (!angle.polar) return undefined;
  }
  if (r.azimuth !== undefined) {
    angle.azimuth = normalizeRange(r.azimuth);
    if (!angle.azimuth) return undefined;
  }
  return angle;
}

function normalizeOrbit(v: unknown): OrbitConfig | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  const orbit: OrbitConfig = {};
  if (r.camera_position !== undefined) {
    orbit.camera_position = normalizePos(r.camera_position);
    if (!orbit.camera_position) return undefined;
  }
  if (r.target !== undefined) {
    orbit.target = normalizePos(r.target);
    if (!orbit.target) return undefined;
  }
  if (r.distance !== undefined) {
    orbit.distance = normalizeRange(r.distance);
    if (!orbit.distance) return undefined;
  }
  if (r.angle !== undefined) {
    orbit.angle = normalizeAngle(r.angle);
    if (!orbit.angle) return undefined;
  }
  return orbit;
}

/** 深度剥离 "//" 开头的键(用户在 JSON 里用这种键模拟注释,不属于配置的一部分) */
function stripCommentKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCommentKeys);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (key.startsWith("//")) continue;
      out[key] = stripCommentKeys(v);
    }
    return out;
  }
  return value;
}

/** 校验 + 归一化一个配置组(node_name/orbit/callbacks/children),坏结构收集 errors */
function normalizeGroup(raw: unknown, path: string, errors: string[]): ConfigGroup | undefined {
  if (typeof raw !== "object" || raw === null) {
    errors.push(`${path}: 配置组必须是对象`);
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  const group: ConfigGroup = {};
  let ok = true;
  if (r.layer_name !== undefined) {
    if (typeof r.layer_name !== "string") {
      errors.push(`${path}.layer_name: 必须是字符串`);
      ok = false;
    } else {
      group.layer_name = r.layer_name;
    }
  }
  if (r.node_name !== undefined) {
    if (typeof r.node_name !== "string" || r.node_name.trim() === "") {
      errors.push(`${path}.node_name: 必须是非空字符串`);
      ok = false;
    } else {
      group.node_name = r.node_name;
    }
  }
  if (r.orbit !== undefined) {
    const orbit = normalizeOrbit(r.orbit);
    if (!orbit) {
      errors.push(`${path}.orbit: 结构非法(camera_position/target 须 {node?,x?,y?,z?},distance 须 {min,max},angle 须 {polar?,azimuth?} 且区间为 [min,max] 或 {min,max})`);
      ok = false;
    } else {
      group.orbit = orbit;
    }
  }
  if (r.callbacks !== undefined) {
    if (typeof r.callbacks !== "object" || r.callbacks === null) {
      errors.push(`${path}.callbacks: 必须是对象`);
      ok = false;
    } else {
      const c = r.callbacks as Record<string, unknown>;
      const callbacks: CallbacksConfig = {};
      let callbacksOk = true;
      for (const [key, value] of Object.entries(c)) {
        if (!(CALLBACK_KEYS as readonly string[]).includes(key)) {
          errors.push(`${path}.callbacks.${key}: 未知的回调时机(合法:${CALLBACK_KEYS.join("/")})`);
          callbacksOk = false;
          continue;
        }
        if (typeof value !== "string") {
          errors.push(`${path}.callbacks.${key}: 必须是表达式字符串`);
          callbacksOk = false;
          continue;
        }
        callbacks[key as CallbackKey] = value;
      }
      if (callbacksOk) group.callbacks = callbacks;
      else ok = false;
    }
  }
  if (r.children !== undefined) {
    if (!Array.isArray(r.children)) {
      errors.push(`${path}.children: 必须是数组`);
      ok = false;
    } else {
      const children: ConfigGroup[] = [];
      r.children.forEach((child, i) => {
        const normalized = normalizeGroup(child, `${path}.children[${i}]`, errors);
        if (normalized) children.push(normalized);
        else ok = false;
      });
      group.children = children;
    }
  }
  return ok ? group : undefined;
}

/** 解析根配置:深度剥离注释键 → 结构校验 + 归一化;失败收集 errors(调用方 console.error),不抛出 */
export function parseSetting(raw: unknown): ParseSettingResult {
  const cleaned = stripCommentKeys(raw) as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof cleaned !== "object" || cleaned === null) {
    return { ok: false, errors: ["root: 配置必须是对象"] };
  }
  const setting: TwinSetting = {};
  let ok = true;
  if (cleaned.init_func !== undefined) {
    if (typeof cleaned.init_func !== "string") {
      errors.push("root.init_func: 必须是表达式字符串");
      ok = false;
    } else {
      setting.init_func = cleaned.init_func;
    }
  }
  if (cleaned.prefab_map !== undefined) {
    const map: Record<string, string> = {};
    let mapOk = typeof cleaned.prefab_map === "object" && cleaned.prefab_map !== null;
    if (mapOk) {
      for (const [key, value] of Object.entries(cleaned.prefab_map as Record<string, unknown>)) {
        if (typeof value !== "string") {
          errors.push(`root.prefab_map.${key}: 必须是文件名字符串`);
          mapOk = false;
          continue;
        }
        map[key] = value;
      }
    } else {
      errors.push("root.prefab_map: 必须是对象");
    }
    if (mapOk) setting.prefab_map = map;
    else ok = false;
  }
  const group = normalizeGroup({ orbit: cleaned.orbit, callbacks: cleaned.callbacks, children: cleaned.children }, "root", errors);
  if (!group) ok = false;
  else {
    setting.orbit = group.orbit;
    setting.callbacks = group.callbacks;
    setting.children = group.children;
  }
  if (!ok || errors.length > 0) return { ok: false, errors };
  return { ok: true, setting };
}
