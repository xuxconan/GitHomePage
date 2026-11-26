// 加密烟测（C9/C10/C13）：可逆算法 roundtrip 与替换性、信封篡改→401、密钥 TTL→401、
// 不可逆散列（无解密接口、标准向量、种子耦合）。
import { describe, expect, it } from "vitest";

import { ADMIN_PASSWORD_HASH } from "@/modules/Admin/modules/Server/core/data/seed";
import {
  aesGcmAlgorithm,
  xorDemoAlgorithm,
} from "@/modules/Admin/modules/Server/core/security/algorithm";
import { sha256Hash } from "@/modules/Admin/modules/Server/core/security/hash";
import { call, createTestCore, seqRandom } from "./harness";

describe("crypto 可逆传输加密（AES-GCM 默认 + XOR 演示）", () => {
  const random = seqRandom(7);

  it("AES-GCM roundtrip：密文 ≠ 明文，可解密还原", async () => {
    const key = await aesGcmAlgorithm.generateKey(random);
    const cipher = await aesGcmAlgorithm.encrypt("工厂模拟器", key);
    expect(cipher).not.toContain("工厂模拟器");
    await expect(aesGcmAlgorithm.decrypt(cipher, key)).resolves.toBe("工厂模拟器");
  });

  it("密钥不匹配 → 解密失败（传输层据此转 401）", async () => {
    const k1 = await aesGcmAlgorithm.generateKey(random);
    const k2 = await aesGcmAlgorithm.generateKey(random);
    const cipher = await aesGcmAlgorithm.encrypt("secret", k1);
    await expect(aesGcmAlgorithm.decrypt(cipher, k2)).rejects.toThrow();
  });

  it("算法可替换：XOR 演示实现同样 roundtrip", async () => {
    const key = await xorDemoAlgorithm.generateKey(random);
    const cipher = await xorDemoAlgorithm.encrypt("替换性验证", key);
    await expect(xorDemoAlgorithm.decrypt(cipher, key)).resolves.toBe("替换性验证");
  });

  it("信封端到端：握手后加密调用 200；篡改 payload → 明文 401", async () => {
    const { core } = createTestCore();
    const { keyId, material } = await core.exchange.handshake();
    const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method: "auth.currentUser" }), { material });
    const ok200 = await core.exchange.send({ keyId, payload });
    expect(ok200.status).toBe(200);
    const tampered = await core.exchange.send({ keyId, payload: `${payload.slice(0, -4)}AAAA` });
    expect(tampered.status).toBe(401); // 解密失败与密钥失效同路（§4.5）
  });

  it("密钥 TTL 30 分钟过期 → 401（Phase B stub 透明重握手重放一次）", async () => {
    const { core, clock } = createTestCore();
    const { keyId, material } = await core.exchange.handshake();
    clock.advance(30 * 60_000 + 1_000);
    const payload = await aesGcmAlgorithm.encrypt(JSON.stringify({ method: "auth.currentUser" }), { material });
    const r = await core.exchange.send({ keyId, payload });
    expect(r.status).toBe(401);
  });

  it("C10 全覆盖：查询也走加密信封", async () => {
    const { core } = createTestCore();
    await call(core, "auth.login", { username: "admin", password: "88888888" });
    const r = await call(core, "query.list", { resource: "equipments" });
    expect(r.body?.code).toBe(0);
    expect(r.body?.data).toHaveLength(3);
  });
});

describe("hash 不可逆散列（C13/D15）", () => {
  it("SHA-256 标准向量", async () => {
    await expect(sha256Hash.digest("abc")).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("接口无 decrypt——类型上表达不可逆；运行期也不存在还原方法", () => {
    expect(sha256Hash).not.toHaveProperty("decrypt");
    expect(sha256Hash).not.toHaveProperty("encrypt");
  });

  it("种子耦合：admin 密码摘要与默认散列一致", async () => {
    await expect(sha256Hash.digest("88888888")).resolves.toBe(ADMIN_PASSWORD_HASH);
  });
});
