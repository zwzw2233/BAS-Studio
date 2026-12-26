import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function getDependencyChunkName(id: string): string | null {
  const normalized = id.replace(/\\/g, '/').split('?')[0];
  const marker = '/node_modules/';
  const index = normalized.lastIndexOf(marker);
  if (index === -1) return null;
  const subPath = normalized.slice(index + marker.length);
  const parts = subPath.split('/');
  if (!parts[0]) return null;
  const pkgName = parts[0].startsWith('@') && parts[1] ? `${parts[0].slice(1)}-${parts[1]}` : parts[0];
  return `vendor-${pkgName}`;
}

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20,
            },
            {
              debugName: 'vendor-deps',
              test: /[\\/]node_modules[\\/]/,
              name: (id) => getDependencyChunkName(id),
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
