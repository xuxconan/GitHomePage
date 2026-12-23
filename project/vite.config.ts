/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";

import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import legacy from "@vitejs/plugin-legacy";
import { VitePWA } from "vite-plugin-pwa";

// Vite中文文档 https://cn.vitejs.dev/config/
// vite-plugin-pwa文档 https://vite-pwa-org.netlify.app/
export default defineConfig(({ mode }) => {
  // 读取对应mode的.env文件（.env / .env.prod / .env.github）
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)));

  return {
    // 部署子路径，来自各环境文件的VITE_BASE
    base: env.VITE_BASE ?? "/",
    plugins: [
      vue(),
      // 旧浏览器兼容：生成ES5降级bundle（nomodule加载）+ 按需polyfill
      // 文档 https://github.com/vitejs/vite-plugin-legacy
      legacy({
        targets: ["defaults", "ie >= 11"],
      }),
      VitePWA({
        registerType: "autoUpdate",
        includeAssets: ["favicon.ico", "robots.txt"],
        manifest: {
          name: "XUX的Github主页",
          short_name: "XUX主页",
          display: "standalone",
          theme_color: "#4DBA87",
          background_color: "#ffffff",
          icons: [
            {
              src: "img/icons/android-chrome-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: "img/icons/android-chrome-512x512.png",
              sizes: "512x512",
              type: "image/png",
            },
            {
              src: "img/icons/android-chrome-maskable-192x192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "maskable",
            },
            {
              src: "img/icons/android-chrome-maskable-512x512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,png,svg,ico,webmanifest}"],
          // GIS 离线瓦片瘦包（public/tiles，d9）不入 PWA 预缓存——几百个瓦片会被全量吞进 SW 缓存清单
          globIgnores: ["**/tiles/**"],
        },
      }),
    ],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: {
      // 产物输出到仓库的website目录，由GitHub Actions部署
      outDir: "../website",
      emptyOutDir: true,
    },
    test: {
      environment: "jsdom",
      css: true, // CSS Modules（themes.module.scss 的 :export）在测试中可导入
    },
  };
});
