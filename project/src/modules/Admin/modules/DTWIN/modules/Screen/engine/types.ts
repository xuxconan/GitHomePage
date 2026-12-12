// 关注梯度配置类型(d8 §3):配置只声明"关注语义"(视角/回调/子级名单),模型本体由 assets/prefabs 提供——
// 配置是模型与代码的唯一粘合点(无 id、无几何字段)。
// name = 场景树节点名(BFS 查找键,root 无 name);坐标相对父节点局部系,引擎换算世界坐标;
// 缺省规则:focus → 包围盒中心;camera.position → 包围盒自动退距;distance/angle → 继承父节点(§3.2)。
// 结构校验(parseConfig)在装载时执行;表达式字段(init_func/hover_callback/click_callback)留到执行期解析(callback-expr)。

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Range2 {
  min: number;
  max: number;
}

export interface AngleConfig {
  polar?: Range2;
  azimuth?: Range2;
}

export interface CameraConfig {
  position?: Vec3;
  distance?: Range2;
  angle?: AngleConfig;
}

/** 节点数据绑定(§6):设备/材料等按服务端快照驱动;缺省规则 = 节点 name 即数据 id */
export interface BindingConfig {
  resource: string;
  id: string;
}

export interface TwinNodeConfig {
  /** 场景树节点名(查找键);root 无此字段 */
  name?: string;
  /** 关注中心(缺省 → 节点世界包围盒中心) */
  focus?: Vec3;
  /** 相机滑轨:关注后初始位置 + 远近/角度限制 */
  camera?: CameraConfig;
  /** 进入前等待执行的表达式(d8 决议 6);root = 页面初始化时 */
  init_func?: string | null;
  hover_callback?: string | null;
  click_callback?: string | null;
  /** 数据绑定(缺省 → name 即数据 id) */
  binding?: BindingConfig | null;
  /** 下级关注名单(递归同构;动态加载的设备/材料由 controller 运行期注册,不入静态配置) */
  children?: TwinNodeConfig[];
}

/** 根配置(厂区):无 name */
export type TwinConfig = TwinNodeConfig;

export type ParseResult =
  | { ok: true; config: TwinConfig }
  | { ok: false; errors: string[] };

function isVec3(v: unknown): v is Vec3 {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.x === "number" && typeof r.y === "number" && typeof r.z === "number";
}

/** 区间两种等价形态:{min,max} 或 [min,max](§3.1 文档示例用数组区间,如 "polar": [0.15, 1.45]) */
function isRange2(v: unknown): v is Range2 {
  if (Array.isArray(v)) return v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number";
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.min === "number" && typeof r.max === "number";
}

/** 数组区间 → 对象区间归一化(引擎与滑轨只消费 {min,max};不做归一化会让 .min 取到 undefined → NaN 污染相机) */
function normRange(v: unknown): Range2 {
  if (Array.isArray(v)) return { min: v[0] as number, max: v[1] as number };
  return v as Range2;
}

function normVec3(v: unknown): Vec3 {
  const r = v as Vec3;
  return { x: r.x, y: r.y, z: r.z };
}

/** 校验同时产出归一化配置(深拷贝;Range 数组 → {min,max})——调用方拿到的 config 即为运行期形态 */
function normalize(node: unknown): TwinNodeConfig {
  const r = node as Record<string, unknown>;
  const out: TwinNodeConfig = {};
  if (r.name !== undefined) out.name = r.name as string;
  if (r.focus !== undefined) out.focus = normVec3(r.focus);
  if (r.camera !== undefined) {
    const c = r.camera as Record<string, unknown>;
    const cam: CameraConfig = {};
    if (c.position !== undefined) cam.position = normVec3(c.position);
    if (c.distance !== undefined) cam.distance = normRange(c.distance);
    if (c.angle !== undefined) {
      const a = c.angle as Record<string, unknown>;
      const angle: AngleConfig = {};
      if (a.polar !== undefined) angle.polar = normRange(a.polar);
      if (a.azimuth !== undefined) angle.azimuth = normRange(a.azimuth);
      cam.angle = angle;
    }
    out.camera = cam;
  }
  for (const key of ["init_func", "hover_callback", "click_callback"] as const) {
    if (r[key] !== undefined) out[key] = r[key] as string | null;
  }
  if (r.binding !== undefined && r.binding !== null) {
    const b = r.binding as BindingConfig;
    out.binding = { resource: b.resource, id: b.id };
  }
  if (Array.isArray(r.children)) out.children = r.children.map((child) => normalize(child));
  return out;
}

function isCamera(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  if (r.position !== undefined && !isVec3(r.position)) return false;
  if (r.distance !== undefined && !isRange2(r.distance)) return false;
  if (r.angle !== undefined) {
    if (typeof r.angle !== "object" || r.angle === null) return false;
    const a = r.angle as Record<string, unknown>;
    if (a.polar !== undefined && !isRange2(a.polar)) return false;
    if (a.azimuth !== undefined && !isRange2(a.azimuth)) return false;
  }
  return true;
}

/** 结构校验(纯函数):只验形状,不解析表达式;坏结构经 errors 上报(调用方 console.error),不抛出 */
export function parseConfig(raw: unknown): ParseResult {
  const errors: string[] = [];
  function walk(node: unknown, path: string): boolean {
    if (typeof node !== "object" || node === null) {
      errors.push(`${path}: 节点必须是对象`);
      return false;
    }
    const r = node as Record<string, unknown>;
    let ok = true;
    if (r.name !== undefined && typeof r.name !== "string") {
      errors.push(`${path}.name: 必须是字符串`);
      ok = false;
    }
    if (r.focus !== undefined && !isVec3(r.focus)) {
      errors.push(`${path}.focus: 形状须为 {x,y,z}`);
      ok = false;
    }
    if (r.camera !== undefined && !isCamera(r.camera)) {
      errors.push(`${path}.camera: 结构非法(position/distance/angle)`);
      ok = false;
    }
    for (const key of ["init_func", "hover_callback", "click_callback"] as const) {
      const v = r[key];
      if (v !== undefined && v !== null && typeof v !== "string") {
        errors.push(`${path}.${key}: 必须是表达式字符串或 null`);
        ok = false;
      }
    }
    if (r.binding !== undefined && r.binding !== null) {
      const b = r.binding as Record<string, unknown>;
      if (typeof b !== "object" || typeof b.resource !== "string" || typeof b.id !== "string") {
        errors.push(`${path}.binding: 形状须为 {resource,id}`);
        ok = false;
      }
    }
    if (r.children !== undefined) {
      if (!Array.isArray(r.children)) {
        errors.push(`${path}.children: 必须是数组`);
        ok = false;
      } else {
        r.children.forEach((child, i) => {
          if (!walk(child, `${path}.children[${i}]`)) ok = false;
        });
      }
    }
    return ok;
  }
  if (!walk(raw, "root")) return { ok: false, errors };
  return { ok: true, config: normalize(raw) };
}
