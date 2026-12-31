/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '-apple-system', 'BlinkMacSystemFont', 'SF Pro Text',
          'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB',
          'Microsoft YaHei', 'Segoe UI', 'Roboto', 'sans-serif',
        ],
        mono: [
          'SF Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo',
          'Consolas', 'Liberation Mono', 'monospace',
        ],
      },
    },
  },
  plugins: [],
}
