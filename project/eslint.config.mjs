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
  ),
  {
    // core 封装边界（架构方案 §2 规则③④/C2）：Server/core 内部禁止深导入，唯一出口为其 index.ts。
    // 豁免：C14 单文件 error-codes.ts（提示词前后端共用）与 security 算法单文件（stub 中转与
    // Login/apis 记住凭据加密引用）；Server/stub 是唯一持有 core 实例的客户端桩，自身目录豁免。
    // 注意：本块必须在导出数组层面——置于 defineVueEslintConfig 参数内会因其内部重排而不生效
    // （该规则曾因此自落档起从未生效：全面检查三轮之检查三经违规探针验证发现后移出修复）。
    files: ["src/**/*.{ts,tsx,vue}"],
    ignores: ["src/modules/Admin/modules/Server/**", "src/modules/Admin/stub/**", "tests/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          // regex 模式（v2.8 后全面检查三轮发现 group 通配对 "../"、"@/" 等路径形态匹配不稳定，
          // data/seed 等深导入漏拦）：对原始 import 字符串匹配——路径中出现
          // modules/Server/core/<非豁免入口> 即拦（相对路径、@ 别名、裸名全覆盖）。
          // 豁免：core/index.*（唯一出口）、domain/error-codes.*（C14 前后端共用）、security/**（规则③算法单文件双端共用）。
          patterns: [
            {
              regex: "modules/Server/core/(?!index($|\\.)|domain/error-codes($|\\.)|security(/|$))",
              message:
                "Server/core 只允许经其 index.ts 唯一出口引用；豁免清单见架构文档 §2 规则③④。",
            },
          ],
        },
      ],
    },
  },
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
