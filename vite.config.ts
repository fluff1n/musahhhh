import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// BASE_PATH is only set when building for GitHub Pages, e.g. BASE_PATH=/my-repo/
// Local development always runs at the root (http://127.0.0.1:5173/).
const base = process.env.BASE_PATH ?? '/'

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
})
