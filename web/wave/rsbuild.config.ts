import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig, loadEnv } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ envMode }) => {
  const env = loadEnv({ mode: envMode, prefixes: ['VITE_'] })
  const serverUrl =
    process.env.VITE_REACT_APP_SERVER_URL ||
    env.rawPublicVars.VITE_REACT_APP_SERVER_URL ||
    'http://localhost:3000'
  const isProd = envMode === 'production'

  return {
    // The Wave app lives next to the Default app and reuses its node_modules.
    // `root` keeps entry/template resolution anchored on this directory even
    // when the build is started from `web/`.
    root: __dirname,
    plugins: [pluginReact(), pluginTailwindcss({ optimize: false })],
    source: {
      entry: {
        index: './src/main.tsx',
      },
    },
    resolve: {
      alias: {
        // Shared dashboard modules (pricing helpers, system-config store) keep
        // their `@/` imports working inside the Wave bundle.
        '@': path.resolve(__dirname, '../src'),
        '@wave': path.resolve(__dirname, './src'),
      },
    },
    html: {
      template: './index.html',
    },
    server: {
      host: '0.0.0.0',
      port: 5174,
      proxy: Object.fromEntries(
        (['/api', '/mj', '/pg'] as const).map((key) => [
          key,
          { target: serverUrl, changeOrigin: true },
        ])
      ) as Record<string, { target: string; changeOrigin: boolean }>,
    },
    output: {
      minify: isProd,
      target: 'web',
      distPath: {
        root: 'dist',
      },
      // Reuse the site's own logo and favicon instead of shipping copies.
      copy: [
        { from: '../public/logo.png', to: 'logo.png' },
        { from: '../public/favicon.ico', to: 'favicon.ico' },
      ],
    },
    performance: {
      removeConsole: isProd ? ['log'] : false,
      buildCache: false,
    },
  }
})
