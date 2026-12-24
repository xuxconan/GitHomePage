// 密码保险库（D39，仅演示环境，v1.2-r24）：账户密码密文的 seal / open。
// 这是对 C13"密码只落摘要、只比对、从不还原"的显式演示例外——真实系统的密码不可逆，任何角色都查看不了；
// 密文只服务超管的"查看密码"（user.revealPassword），登录仍只比对 passwordHash。
// 复用 CryptoAlgorithm 的 AES-GCM 原语，但密钥独立于传输加密的动态会话密钥（分钥：一把被破译不波及另一把）。
// 密钥只能是常量：种子是同步纯函数，种子密文必须预计算成常量；而模拟服务端运行在浏览器，密钥对客户端
// 本就不可保密——该密文的真实强度同样不构成安全边界（同传输加密口径）。
import { aesGcmAlgorithm, type CryptoAlgorithm, type CryptoKeyMaterial } from "./algorithm";

/** 保险库密钥（base64 的 32 字节）：更换它必须用新密钥重算种子的密文常量（单测经 createVault 默认参数把守一致性，I19） */
const PASSWORD_VAULT_KEY: CryptoKeyMaterial = { material: "2l3g5j8EF+oRL4Aj2XPvgBH0VFolaQgXYO+awPuN7d4=" };

export interface PasswordVault {
  readonly name: string;
  /** 明文密码 → 密文（base64）；实现自含随机 IV，同一密码每次加密的密文都不同 */
  seal(plain: string): Promise<string>;
  /** 密文 → 明文密码；密钥不匹配或密文损坏时抛错（调用方转业务码 8023） */
  open(cipher: string): Promise<string>;
}

export function createPasswordVault(
  algorithm: CryptoAlgorithm = aesGcmAlgorithm,
  key: CryptoKeyMaterial = PASSWORD_VAULT_KEY,
): PasswordVault {
  return {
    name: `vault:${algorithm.name}`,
    seal: (plain) => algorithm.encrypt(plain, key),
    open: (cipher) => algorithm.decrypt(cipher, key),
  };
}
