import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local development without Docker: forward each API path to its service
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/auth': 'http://localhost:4001',
      '/api/courses': 'http://localhost:4002',
      '/api/assignments': 'http://localhost:4003',
      '/api/submissions': 'http://localhost:4003',
      '/uploads': 'http://localhost:4003',
      '/course-files': 'http://localhost:4002',
      '/api/notifications': 'http://localhost:4004',
      '/api/quizzes': 'http://localhost:4005',
      '/api/audit': 'http://localhost:4006',
      '/api/attendance': 'http://localhost:4007',
      '/api/messages': 'http://localhost:4008',
      '/api/forum': 'http://localhost:4009'
    }
  }
});
