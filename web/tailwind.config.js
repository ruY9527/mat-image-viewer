/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        workbench: '#080d14',
        panel: '#101824',
        line: '#223044',
        accent: '#44d7b6',
      },
    },
  },
  plugins: [],
};
