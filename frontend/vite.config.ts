import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { searchForWorkspaceRoot } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import postcssColorMixFallback from './scripts/postcss-color-mix-fallback.mjs'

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
  plugins: [react()],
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
    rollupOptions: {
      output: {
        // 拆分大体积三方依赖到独立 chunk，避免主 bundle 过大
        // reactflow + dagre 约 130KB gzipped，单独成 chunk 可按需加载
        // recharts 用于诊断面板统计条，与执行计划图无强依赖，单独 chunk
        manualChunks: {
          reactflow: ['reactflow'],
          dagre: ['dagre'],
          charts: ['recharts'],
        },
      },
    },
  }
})
