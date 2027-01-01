import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { searchForWorkspaceRoot } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import postcssColorMixFallback from './scripts/postcss-color-mix-fallback.mjs'
import { startupCatalogPlugin } from './scripts/startup-catalog-plugin.mjs'

const dependencyPatchHash = createHash('sha256')
const dependencyPatchesUrl = new URL('./patches/', import.meta.url)

for (const patchFile of readdirSync(dependencyPatchesUrl).filter((name) => name.endsWith('.patch')).sort()) {
  dependencyPatchHash.update(patchFile)
  dependencyPatchHash.update(readFileSync(new URL(patchFile, dependencyPatchesUrl)))
}

const dependencyPatchFingerprint = dependencyPatchHash.digest('hex')

const aiCodeHighlightDeps = [
  'react-syntax-highlighter/dist/esm/prism-light',
  'react-syntax-highlighter/dist/esm/languages/prism/bash',
  'react-syntax-highlighter/dist/esm/languages/prism/css',
  'react-syntax-highlighter/dist/esm/languages/prism/diff',
  'react-syntax-highlighter/dist/esm/languages/prism/go',
  'react-syntax-highlighter/dist/esm/languages/prism/ini',
  'react-syntax-highlighter/dist/esm/languages/prism/java',
  'react-syntax-highlighter/dist/esm/languages/prism/javascript',
  'react-syntax-highlighter/dist/esm/languages/prism/json',
  'react-syntax-highlighter/dist/esm/languages/prism/jsx',
  'react-syntax-highlighter/dist/esm/languages/prism/markdown',
  'react-syntax-highlighter/dist/esm/languages/prism/markup',
  'react-syntax-highlighter/dist/esm/languages/prism/php',
  'react-syntax-highlighter/dist/esm/languages/prism/python',
  'react-syntax-highlighter/dist/esm/languages/prism/ruby',
  'react-syntax-highlighter/dist/esm/languages/prism/rust',
  'react-syntax-highlighter/dist/esm/languages/prism/sql',
  'react-syntax-highlighter/dist/esm/languages/prism/toml',
  'react-syntax-highlighter/dist/esm/languages/prism/tsx',
  'react-syntax-highlighter/dist/esm/languages/prism/typescript',
  'react-syntax-highlighter/dist/esm/languages/prism/yaml',
  'react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus',
  'react-syntax-highlighter/dist/esm/styles/prism/vs',
]

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), startupCatalogPlugin()],
  css: {
    postcss: {
      plugins: [postcssColorMixFallback()],
    },
  },
  test: {
    setupFiles: ['./src/test/setupI18nCatalogs.ts'],
  },
  optimizeDeps: {
    // Vite only tracks the patches directory mtime. Editing an existing
    // patch-package file does not update that mtime, so make its real content
    // part of the dependency-optimizer hash and never serve a stale patch.
    esbuildOptions: {
      define: {
        __GONAVI_DEPENDENCY_PATCH_FINGERPRINT__: JSON.stringify(dependencyPatchFingerprint),
      },
    },
    // Pre-bundle startup locale modules before Wails starts proxying the WebView.
    include: [
      'antd/locale/de_DE',
      'antd/locale/en_US',
      'antd/locale/ja_JP',
      'antd/locale/ru_RU',
      'antd/locale/zh_CN',
      'antd/locale/zh_TW',
      'dayjs/locale/de',
      'dayjs/locale/ja',
      'dayjs/locale/ru',
      'dayjs/locale/zh-cn',
      'dayjs/locale/zh-tw',
      // Keep lazy AI panel imports out of Vite's mid-session dependency discovery.
      // A discovery reload invalidates React.lazy inside Wails and used to leave the panel blank.
      ...aiCodeHighlightDeps,
    ],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Let Wails discover the next available port when another Vite instance
    // is already listening on the default development port.
    strictPort: false,
    // The wails3 dev window loads through Wails' own asset proxy, so Vite sees
    // "wails" as the Host header instead of localhost. Without this allowlist
    // the development window only renders "Blocked request. This host
    // (\"wails\") is not allowed." and never reaches the application.
    allowedHosts: ['wails'],
    // The page origin is wails://wails, so Vite's default HMR host would be
    // the non-routable name "wails". Point the socket back at the loopback
    // server that Wails proxies assets from.
    hmr: {
      host: '127.0.0.1',
    },
    fs: {
      // Worktrees may share node_modules through a directory junction. Vite's
      // CSS asset URLs use its real path, including Monaco's codicon font.
      allow: [
        searchForWorkspaceRoot(fileURLToPath(new URL('.', import.meta.url))),
        realpathSync(fileURLToPath(new URL('./node_modules', import.meta.url))),
      ],
    },
  },
  build: {
    // WebView2 109 is the final runtime supporting Windows 7 SP1.
    target: 'chrome109',
    cssTarget: 'chrome109',
    outDir: 'dist', // Standard Wails output directory
    emptyOutDir: true,
    // 不对 reactflow / dagre / recharts / sql-formatter 等按需依赖做手动 manualChunks：
    // Rollup 会把 react、react-is 与 \0commonjsHelpers.js 反向塞进 manualChunk，
    // 反而导致主入口 main.js 冷启动静态加载这些重型依赖（合计 >1MB）。
    // 交给 Rollup 默认按动态 import 图自动拆 chunk，即可保证重型依赖 100% 懒加载。
    rollupOptions: {
      output: {
        // 浏览器 Mock 与启动期导出弹窗共享依赖时会被合并进首屏；显式隔离后
        // 仅在 Web 预览真正需要 Mock 时加载，桌面端启动不再携带这段运行时。
        manualChunks(id) {
          const normalized = String(id || '').replace(/\\/g, '/');
          if (
            normalized.includes('/src/dev/browserMock/')
            || normalized.includes('/src/utils/browserMockConnections.ts')
          ) {
            return 'browser-mock-runtime';
          }
          return undefined;
        },
        onlyExplicitManualChunks: true,
        // 默认拆分会把首屏共享的小模块拆成上百个独立请求；Wails 自定义协议下
        // 请求调度开销明显。8KB 阈值只合并碎图标/工具请求，避免把 12KB 以上的
        // 懒加载面板重新并回主包，也不改动入口与重型按需依赖的边界。
        experimentalMinChunkSize: 8_000,
      },
    },
  }
})
