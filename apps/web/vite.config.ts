import { defineConfig } from 'vite';
import path from 'node:path';

// 页面直接引用仓库里的 packages/、parts/、lessons/，所以允许读上两级目录
export default defineConfig({
  server: { fs: { allow: [path.resolve(__dirname, '../..')] }, proxy: { '/agent': { target: 'http://127.0.0.1:5312', changeOrigin: false } } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
