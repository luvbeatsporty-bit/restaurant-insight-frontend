import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 前端独立运行在 5173；/api 代理到 FastAPI 后端（Phase 2，默认 8000）。
// 后端 CORS 白名单已固定 localhost/127.0.0.1:5173，端口不可改。
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.RI_BACKEND_URL || 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
})
