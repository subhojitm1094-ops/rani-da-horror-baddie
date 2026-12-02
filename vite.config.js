export default {
  base: './',
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 0,
    minify: false,
    chunkSizeWarningLimit: 1500,
  },
  optimizeDeps: {
    noDiscovery: true,
    include: [],
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
};
