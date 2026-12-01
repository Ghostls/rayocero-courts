/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0A0A0A', 900: '#0E0E0E', 800: '#141414', 700: '#1B1B1B', 600: '#242424', 500: '#2E2E2E' },
        paper: '#F4F4F0',
        lime: { DEFAULT: '#C6F135', 300: '#D8F76A', 600: '#9CC41A' },
        ok: '#4ADE80',
        warn: '#FBBF24',
        bad: '#FB5B4B',
      },
      fontFamily: {
        display: ['Unbounded', 'Space Grotesk', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      borderRadius: { '4xl': '2rem' },
    },
  },
  plugins: [],
};
