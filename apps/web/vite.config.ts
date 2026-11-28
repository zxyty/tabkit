import { defineConfig } from 'vite';
import path from 'node:path';
import fs from 'node:fs';

// ESP32 的芯片 ROM 和官方 MicroPython 固件不在仓库里（tools/get-esp32c3.sh 取到 out/esp32c3/），开发服务器把它们放在 /fw/ 下
const firmware = () => ({ name: 'tabkit-firmware', configureServer(server: any) {
  server.middlewares.use('/fw', (req: any, res: any, next: any) => {
    const name = String(req.url ?? '').split('?')[0].replace(/^\//, ''), file = path.resolve(__dirname, '../../out/esp32c3', name);
    if (!/^[\w.-]+$/.test(name) || !fs.existsSync(file)) { res.statusCode = 404; res.end('not found'); return; }
    res.setHeader('content-type', 'application/octet-stream'); res.setHeader('cache-control', 'max-age=3600'); fs.createReadStream(file).pipe(res);
  });
} });

// 页面直接引用仓库里的 packages/、parts/、lessons/，所以允许读上两级目录
export default defineConfig({
  plugins: [firmware()],
  server: { fs: { allow: [path.resolve(__dirname, '../..')] }, proxy: { '/agent': { target: 'http://127.0.0.1:5312', changeOrigin: false }, '/compile': { target: 'http://127.0.0.1:5313', changeOrigin: false } } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
