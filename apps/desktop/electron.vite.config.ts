import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// electron-vite builds three independent bundles from one config:
//   main     -> Node/Electron main process   (src/main)
//   preload  -> the contextBridge script      (src/preload)
//   renderer -> the React app, built with Vite like any web app (src/renderer)
//
// `externalizeDepsPlugin()` on main/preload keeps npm deps as real `require()`
// calls instead of bundling them. That matters here because mysql2 and
// nodejs-polars ship native (non-JS) bindings that Rollup can't bundle.
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
        },
      },
    },
  },
  // The preload runs with `sandbox: true` (see src/main/index.ts), so it must
  // be one fully bundled CommonJS file: a sandboxed preload can't load ESM or
  // require npm packages. It only imports `electron` (always external) and
  // ../shared code, which gets inlined.
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
      },
    },
    plugins: [tailwindcss(), react()],
  },
});
