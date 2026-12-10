/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: {
          main: '#0B0C0E',
          panel: '#121417',
          elevated: '#1A1D22',
          inset: '#08090B',
        },
        accent: {
          primary: '#E5854B',
          secondary: '#38B583',
          steel: '#7CA7D9',
        },
        status: {
          warning: '#E6B445',
          critical: '#E05252',
        },
        text: {
          main: '#ECEFF4',
          secondary: '#8B929E',
          muted: '#5C6370',
        },
        border: {
          subtle: '#272B33',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
