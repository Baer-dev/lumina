import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Forward the WHOLE /api prefix to the FastAPI backend on port 8000.
      // Every backend route lives under /api (/api/chat, /api/settings, …), so
      // this one rule covers them all — including future endpoints, with no
      // further config changes. The browser only ever talks to Vite (5173), so
      // no CORS; in production FastAPI serves everything from one origin and the
      // same fetch("/api/…") code works unchanged.
      '/api': 'http://localhost:8000',
    },
  },
})
