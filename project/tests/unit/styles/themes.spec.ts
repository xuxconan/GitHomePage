// 子系统主题色板数学断言（themes.module.scss 设计规则，S5.5 修订口径）：
// 八子系统与主界面同基调（同饱和度/明度）；主题色 = 子系统记忆点——
// ①硬约束：每个子系统 vs 主界面环形色相距离 ≥ 40°；②子系统两两同族可放宽（≥ 25° 防重色）；
// ③全部子系统无例外配主题。色值单一事实源 = themes.module.scss 的 :export，本文件不复制色值。
import { describe, expect, it } from "vitest";

import themes from "@/styles/themes.module.scss";

// vite CSS Modules 会将 :export 的键 hash 化（如 _erp-accent_5b4aa3）——按包含关系模糊取值
const themeRecord = themes as unknown as Record<string, string>;
const pick = (name: string, kind: "accent" | "strong" | "bg" | "bg-soft"): string => {
  const key = Object.keys(themeRecord).find((k) => k.includes(`${name}-${kind}`));
  if (!key) throw new Error(`themes.module.scss 缺少导出：${name}-${kind}`);
  return themeRecord[key]!;
};

const ACCENTS: Record<string, string> = {
  default: "#4dba87", // 主界面权威定义在 index.scss :root（PWA theme_color 沿用）
  erp: pick("erp", "accent"),
  mes: pick("mes", "accent"),
  plm: pick("plm", "accent"),
  sys: pick("sys", "accent"),
  ess: pick("ess", "accent"),
  dtwin: pick("dtwin", "accent"),
  gis: pick("gis", "accent"),
  hrm: pick("hrm", "accent"),
};

const SUBSYSTEMS = ["erp", "mes", "plm", "sys", "ess", "dtwin", "gis", "hrm"] as const;

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = hex.replace("#", "");
  const r = parseInt(m.slice(0, 2), 16) / 255;
  const g = parseInt(m.slice(2, 4), 16) / 255;
  const b = parseInt(m.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/** 环形色相距离（0~180） */
function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

const NAMES = Object.keys(ACCENTS);

// 背景 token（v1.2-r10 整页换肤）：导出为 hsl(H, S%, L%) 字符串（dart-sass 也可能折算为 hex）
const HSL_RE = /hsl\(([\d.]+),\s*([\d.]+)%,\s*([\d.]+)%\)/;
const pickHsl = (name: string, kind: "bg" | "bg-soft"): { h: number; s: number; l: number } => {
  const raw = pick(name, kind);
  if (raw.startsWith("#")) return hexToHsl(raw);
  const m = raw.match(HSL_RE);
  if (!m) throw new Error(`背景导出格式异常：${name}-${kind} = ${raw}`);
  return { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) };
};

const EXPECTED_HUES: Record<string, number> = { erp: 205, mes: 30, plm: 262, sys: 335, ess: 90, dtwin: 60, gis: 5, hrm: 300 };

describe("子系统主题色板（同基调异色相，S5.5 口径）", () => {
  it(":export 与八主题全部导出且为合法 hex", () => {
    for (const name of SUBSYSTEMS) {
      expect(ACCENTS[name]).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("八子系统主题色互不相同、且与主界面色不同", () => {
    const values = NAMES.map((n) => ACCENTS[n]!.toLowerCase());
    expect(new Set(values).size).toBe(values.length);
  });

  it("同基调：各主题饱和度/明度与主界面一致（|ΔS| ≤ 2、|ΔL| ≤ 2）", () => {
    const base = hexToHsl(ACCENTS.default!);
    for (const name of SUBSYSTEMS) {
      const { s, l } = hexToHsl(ACCENTS[name]!);
      expect(Math.abs(s - base.s)).toBeLessThanOrEqual(2);
      expect(Math.abs(l - base.l)).toBeLessThanOrEqual(2);
    }
  });

  it("记忆点（硬约束）：每个子系统 vs 主界面环形色相距离 ≥ 40°", () => {
    const mainHue = hexToHsl(ACCENTS.default!).h;
    for (const name of SUBSYSTEMS) {
      expect(hueDistance(mainHue, hexToHsl(ACCENTS[name]!).h)).toBeGreaterThanOrEqual(40);
    }
  });

  it("子系统两两可辨（同族放宽口径）：环形色相距离 ≥ 25°（防重色下限）", () => {
    for (let i = 0; i < SUBSYSTEMS.length; i += 1) {
      for (let j = i + 1; j < SUBSYSTEMS.length; j += 1) {
        const a = hexToHsl(ACCENTS[SUBSYSTEMS[i]!]!).h;
        const b = hexToHsl(ACCENTS[SUBSYSTEMS[j]!]!).h;
        expect(hueDistance(a, b)).toBeGreaterThanOrEqual(25);
      }
    }
  });

  it("约定色相：ERP 蓝 205 / MES 橙 30 / PLM 紫 262 / SYS 玫红 335 / ESS 青绿 90 / DTWIN 金 60 / GIS 朱红 5 / HRM 品红 300（±3° 容差）", () => {
    for (const [name, hue] of Object.entries(EXPECTED_HUES)) {
      expect(Math.abs(hexToHsl(ACCENTS[name]!).h - hue)).toBeLessThanOrEqual(3);
    }
  });
});

describe("背景三件 token（v1.2-r10 整页换肤）", () => {
  it("同基调：八主题背景 S/L 一致（bg 25/8、bg-soft 30/14，容差 ±1），仅色相随主题", () => {
    for (const kind of ["bg", "bg-soft"] as const) {
      const base = pickHsl("erp", kind);
      for (const name of ["mes", "plm", "sys", "ess", "dtwin", "gis", "hrm"] as const) {
        const cur = pickHsl(name, kind);
        expect(Math.abs(cur.s - base.s)).toBeLessThanOrEqual(1);
        expect(Math.abs(cur.l - base.l)).toBeLessThanOrEqual(1);
      }
      const expectedS = kind === "bg" ? 25 : 30;
      const expectedL = kind === "bg" ? 8 : 14;
      expect(Math.abs(base.s - expectedS)).toBeLessThanOrEqual(1);
      expect(Math.abs(base.l - expectedL)).toBeLessThanOrEqual(1);
    }
  });

  it("背景色相随主题约定色相（±3°）且互可辨识（同族放宽口径：环形距离 ≥ 25°）", () => {
    const hues = SUBSYSTEMS.map((n) => pickHsl(n, "bg").h);
    SUBSYSTEMS.forEach((name, i) => {
      expect(Math.abs(hues[i]! - EXPECTED_HUES[name]!)).toBeLessThanOrEqual(3);
      for (let j = i + 1; j < hues.length; j += 1) {
        expect(hueDistance(hues[i]!, hues[j]!)).toBeGreaterThanOrEqual(25);
      }
    });
  });
});
