import pluginVue from "eslint-plugin-vue";
import defineVueEslintConfig from "@vue/eslint-config-typescript";
import skipFormatting from "@vue/eslint-config-prettier/skip-formatting";

// ESLint 9 flat config，官方说明 https://eslint.org/docs/latest/use/configure/configuration-files
export default [
  ...defineVueEslintConfig(
    {
      scriptSyntaxes: ['<script setup lang="ts">|<script lang="ts">'],
    },
    pluginVue.configs["flat/essential"],
    skipFormatting,
    {
      rules: {
        "no-console": process.env.NODE_ENV === "production" ? "warn" : "off",
        "no-debugger": process.env.NODE_ENV === "production" ? "warn" : "off",
      },
    },
    {
      // core 封装边界（架构方案 §2 规则③④/C2）：Server/core 内部禁止深导入，唯一出口为其 index.ts。
      // 豁免：C14 单文件 error-codes.ts（提示词前后端共用）与 security 算法单文件（stub 中转引用）；
      // Server/stub 是唯一持有 core 实例的客户端桩，自身目录豁免。
      files: ["src/**/*.{ts,tsx,vue}"],
      ignores: ["src/modules/Admin/modules/Server/**", "src/modules/Admin/stub/**", "tests/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: [
                  "**/modules/Server/core/**",
                  "!**/modules/Server/core/index.*",
                  "!**/modules/Server/core/domain/error-codes.*",
                  "!**/modules/Server/core/security/**",
                ],
                message:
                  "Server/core 只允许经其 index.ts 唯一出口引用；豁免清单见架构文档 §2 规则③④。",
              },
            ],
          },
        ],
      },
    },
  ),
  {
    // 在导出数组层面最后追加（defineVueEslintConfig 内部会重排配置，置于其参数内不保证生效）：
    // Controller 基类经 Object.defineProperty 反射转发成员，构造器内 this 别名与 any 是该模式
    // 的固有形态（类型面由类体赋值/IModelExpose 保证）——全局关闭，无副作用
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-this-alias": "off",
    },
  },
];
