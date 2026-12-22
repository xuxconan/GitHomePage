// 错误码体系烟测（C14/§4.7 v1.6 分段制）：0 成功、四位分段制（千位=业务域、段内递增无重号）、提示词全覆盖。
import { describe, expect, it } from "vitest";

import { ERROR_CODE, ERROR_MESSAGES, STATUS_MESSAGES } from "@/modules/Admin/modules/Server/core/domain/error-codes";

describe("error-codes 错误码体系（分段制）", () => {
  it("0 = 业务成功；错误码四位分段：千位=业务域（1~9）、段内自 001 递增无重号", () => {
    const errors = Object.values(ERROR_CODE).filter((c) => c !== 0);
    expect(new Set(errors).size).toBe(errors.length);
    for (const code of errors) {
      const domain = Math.floor(code / 1000);
      expect(domain).toBeGreaterThanOrEqual(1);
      expect(domain).toBeLessThanOrEqual(9);
      expect(code % 1000).toBeGreaterThanOrEqual(1); // 段内自 001 起
    }
  });

  it("每个码都有非空提示词（含成功码与 status 层文案）", () => {
    for (const code of Object.values(ERROR_CODE)) {
      expect(ERROR_MESSAGES[code]?.length ?? 0).toBeGreaterThan(0);
    }
    expect(STATUS_MESSAGES[401]?.length ?? 0).toBeGreaterThan(0);
    expect(STATUS_MESSAGES[500]?.length ?? 0).toBeGreaterThan(0);
  });

  it("段内连续（同一域的已用码之间无跳号，新码必须接续分配）", () => {
    const byDomain = new Map<number, number[]>();
    for (const code of Object.values(ERROR_CODE).filter((c) => c !== 0)) {
      const domain = Math.floor(code / 1000);
      byDomain.set(domain, [...(byDomain.get(domain) ?? []), code % 1000]);
    }
    for (const [, seqs] of byDomain) {
      seqs.sort((a, b) => a - b);
      for (let i = 1; i < seqs.length; i += 1) {
        expect(seqs[i]).toBe((seqs[i - 1] ?? 0) + 1);
      }
    }
  });

  it("关键语义抽查（领域文档 v1.6 §3.8 分段口径）", () => {
    // 1xxx 通用引擎
    expect(ERROR_CODE.FORBIDDEN).toBe(1001);
    expect(ERROR_CODE.INVALID_TRANSITION).toBe(1002);
    expect(ERROR_CODE.GUARD_FAILED).toBe(1003);
    expect(ERROR_CODE.VALIDATION).toBe(1005);
    expect(ERROR_CODE.UNKNOWN_COMMAND).toBe(1006);
    expect(ERROR_CODE.NOT_IMPLEMENTED).toBe(1007);
    expect(ERROR_CODE.INVALID_KEY).toBe(1008);
    // 2xxx 采购
    expect(ERROR_CODE.PO_SUPPLIER_REQUIRED).toBe(2001);
    expect(ERROR_CODE.PO_MATERIAL_NOT_RAW).toBe(2005);
    expect(ERROR_CODE.PO_SUPPLIER_NOT_FOUND).toBe(2009);
    // 8xxx 认证会话
    expect(ERROR_CODE.AUTH_FAILED).toBe(8001);
    expect(ERROR_CODE.LOGIN_FIELDS_INCOMPLETE).toBe(8002);
    expect(ERROR_CODE.PHONE_FORMAT_INVALID).toBe(8003);
    expect(ERROR_CODE.NO_SESSION).toBe(8004);
    expect(ERROR_CODE.UNKNOWN_RESOURCE).toBe(8005);
    // 8xxx 认证与权限（v2.4 起段名扩展，D32~D37）
    expect(ERROR_CODE.USER_OUT_OF_SCOPE).toBe(8009);
    expect(ERROR_CODE.ROLE_OUT_OF_SCOPE).toBe(8015);
    expect(ERROR_CODE.ROLE_CLONE_FORBIDDEN).toBe(8020);
    expect(ERROR_CODE.ROLE_PERMISSION_DEPENDENCY).toBe(8022);
    // 9xxx 短信
    expect(ERROR_CODE.SMS_COOLDOWN).toBe(9001);
    expect(ERROR_CODE.SMS_INVALID).toBe(9002);
    expect(ERROR_CODE.PHONE_NOT_BOUND).toBe(9003);
    expect(ERROR_CODE.PHONE_REQUIRED).toBe(9004);
  });
});
