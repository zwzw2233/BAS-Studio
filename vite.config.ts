import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const vendorDir = resolve(here, 'vendor');

/**
 * 把官方 jquery.min.js 与 bas.js 以经典 <script> 内联进页面。
 * bas.js 依赖全局 $，且是 UMD，直接内联最稳妥；这样产物是单个 html，双击即可离线使用。
 */
function inlineBasEngine(): Plugin {
  const read = (name: string) =>
    readFileSync(resolve(vendorDir, name), 'utf8').replace(/<\/script/gi, '<\\/script');
  return {
    name: 'inline-bas-engine',
    transformIndexHtml: {
      order: 'pre',
      handler() {
        return [
          { tag: 'script', children: read('jquery.min.js'), injectTo: 'head' },
          { tag: 'script', children: read('bas.js'), injectTo: 'head' },
        ];
      },
    },
  };
}

/** 构建完成后把 dist/index.html 复制成仓库根目录下的 BAS-Studio.html */
function copyToRepoRoot(): Plugin {
  return {
    name: 'copy-to-repo-root',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const notices = readFileSync(resolve(here, 'THIRD_PARTY_NOTICES.md'), 'utf8');
        return html + '\n<!--\n' + notices + '-->\n';
      },
    },
    closeBundle() {
      const out = resolve(here, 'dist/index.html');
      if (existsSync(out)) copyFileSync(out, resolve(here, 'BAS-Studio.html'));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), inlineBasEngine(), viteSingleFile(), copyToRepoRoot()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 4096,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
