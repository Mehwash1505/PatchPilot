/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        'bg-base': '#0B0E14',
        'bg-card': '#111622',
        'bg-elevated': '#161D2E',
        'border-hairline': '#1E2536',
        'border-muted': '#252D3D',
        'text-primary': '#E8EAF0',
        'text-secondary': '#8A93A8',
        'text-muted': '#525C73',
        'accent-indigo': '#6366F1',
        'accent-crimson': '#EF4444',
        'accent-emerald': '#10B981',
        'accent-amber': '#F59E0B',
      },
      fontFamily: {
        'sans': ['Inter', 'system-ui', 'sans-serif'],
        'mono': ['"JetBrains Mono"', '"Fira Code"', 'monospace'],
      },
    },
  },
  plugins: [],
}
