import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { strictPort: true, port: 1420, host: '127.0.0.1' },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 40,
            },
            {
              name: 'vendor-radix',
              test: /[\\/]node_modules[\\/](radix-ui|@radix-ui|@floating-ui|react-remove-scroll|react-remove-scroll-bar|react-style-singleton|use-callback-ref|use-sidecar|aria-hidden|get-nonce|detect-node-es|tslib)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-i18n',
              test: /[\\/]node_modules[\\/](i18next|react-i18next|@babel[\\/]runtime|html-parse-stringify|void-elements)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-tauri',
              test: /[\\/]node_modules[\\/]@tauri-apps[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-diff',
              test: /[\\/]node_modules[\\/]diff[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-cmdk',
              test: /[\\/]node_modules[\\/]cmdk[\\/]/,
              priority: 30,
            },
            {
              name: 'i18n-backend',
              test: /([\\/]core[\\/]src[\\/]messages\.json$|[\\/]ui[\\/]src[\\/]i18n[\\/]backend\.ts$)/,
              priority: 25,
              includeDependenciesRecursively: false,
            },
            {
              name: 'i18n-ui',
              test: /[\\/]ui[\\/]src[\\/]i18n[\\/](editors|shell|workflow|controller|actions)\.ts$/,
              priority: 25,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
});
