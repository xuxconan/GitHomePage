// 密码保险库（D39，仅演示环境，v1.2-r24）：seal / open 往返、随机 IV、密钥不匹配与密文篡改、
// 种子密文常量 ↔ 保险库密钥 ↔ 散列常量三方一致的强耦合把守，以及不变式 I19 的种子态。
import { describe, expect, it } from "vitest";

import {
  ADMIN_PASSWORD_CIPHER,
  ADMIN_PASSWORD_HASH,
  DEMO_PASSWORD_CIPHER,
  DEMO_PASSWORD_HASH,
  buildSeedDb,
} from "@/modules/Admin/modules/Server/core/data/seed";
import { aesGcmAlgorithm } from "@/modules/Admin/modules/Server/core/security/algorithm";
import { sha256Hash } from "@/modules/Admin/modules/Server/core/security/hash";
import { createPasswordVault } from "@/modules/Admin/modules/Server/core/security/vault";
import { seqRandom } from "./harness";

describe("vault 密码保险库（D39 演示例外）", () => {
  const vault = createPasswordVault();

  it("roundtrip：密文 ≠ 明文，可解密还原", async () => {
    const cipher = await vault.seal("123456");
    expect(cipher).not.toContain("123456");
    await expect(vault.open(cipher)).resolves.toBe("123456");
  });

  it("随机 IV：同一密码两次加密的密文不同，都能还原", async () => {
    const [a, b] = await Promise.all([vault.seal("abc123"), vault.seal("abc123")]);
    expect(a).not.toBe(b);
    await expect(vault.open(a)).resolves.toBe("abc123");
    await expect(vault.open(b)).resolves.toBe("abc123");
  });

  it("密钥不匹配或密文被篡改 → open 抛错（调用方转 8023）", async () => {
    const cipher = await vault.seal("abc123");
    const other = createPasswordVault(aesGcmAlgorithm, await aesGcmAlgorithm.generateKey(seqRandom(11)));
    await expect(other.open(cipher)).rejects.toThrow(); // 换了密钥
    const [iv, body] = cipher.split(".");
    await expect(vault.open(`${iv}.${body!.slice(0, -4)}AAAA`)).rejects.toThrow(); // 密文被改
    await expect(vault.open("not-a-cipher")).rejects.toThrow(); // 格式非法
  });

  it("种子密文常量 ↔ 保险库密钥 ↔ 散列常量三方一致（种子↔密钥强耦合把守）", async () => {
    await expect(vault.open(ADMIN_PASSWORD_CIPHER)).resolves.toBe("88888888");
    await expect(vault.open(DEMO_PASSWORD_CIPHER)).resolves.toBe("123456");
    await expect(sha256Hash.digest(await vault.open(ADMIN_PASSWORD_CIPHER))).resolves.toBe(ADMIN_PASSWORD_HASH);
    await expect(sha256Hash.digest(await vault.open(DEMO_PASSWORD_CIPHER))).resolves.toBe(DEMO_PASSWORD_HASH);
  });

  it("I19 种子态：每个账户解密后的明文，其散列恒等于 passwordHash", async () => {
    for (const u of buildSeedDb().users) {
      await expect(sha256Hash.digest(await vault.open(u.passwordCipher))).resolves.toBe(u.passwordHash);
    }
  });
});
