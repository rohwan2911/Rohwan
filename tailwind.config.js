/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      colors: {
        agri: {
          50: '#edf5f0',
          100: '#dceee5',
          200: '#cee6db',
          300: '#bedbcd',
          400: '#7ca894',
          500: '#2f7d3e',
          600: '#16977f',
          700: '#135c3f',
          800: '#0f4a33',
          900: '#0b3a27',
          950: '#07281c',
        },
        gold: {
          100: '#fff5d6',
          200: '#f4e4ad',
          300: '#f4d98a',
          400: '#e4be5b',
          700: '#9a6e1f',
        },
      },
    },
  },
  plugins: [],
};
