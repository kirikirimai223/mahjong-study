import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // pxr の計算（onnxruntime-web）は、WebAssembly を自分の場所から読むので、Worker を ES モジュールにする
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
