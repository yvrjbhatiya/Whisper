/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        display: ["Bricolage Grotesque", "DM Sans", "sans-serif"],
        sans: ["DM Sans", "system-ui", "sans-serif"],
      },
      colors: {
        // Dark surfaces / light-mode text
        ink: { 950: "#0a0c17", 900: "#0e1120", 800: "#0e1018", 700: "#2a3157", 600: "#38406b", 500: "#59628a", 400: "#68729a" },
        // Light surfaces / dark-mode text
        fog: { 50: "#f5f7fd", 100: "#ebeefb", 200: "#d6dcf0", 300: "#b6c0e0", 400: "#a3aed3", 500: "#8c98c2" },
        coal: { DEFAULT: "#000000", header: "#141416", raised: "#1c1c1e", input: "#2c2c2e" },
        iris: {
          50: "#7dd3fc", 100: "#7dd3fc", 200: "#7dd3fc",
          300: "rgb(var(--iris-300, 125 211 252) / <alpha-value>)",
          400: "rgb(var(--iris-400, 125 211 252) / <alpha-value>)",
          500: "rgb(var(--iris-500, 125 211 252) / <alpha-value>)",
          600: "rgb(var(--iris-600, 125 211 252) / <alpha-value>)",
          700: "rgb(var(--iris-700, 125 211 252) / <alpha-value>)",
          800: "#7dd3fc",
        },
        // Accent for badges / private rooms (was referenced but never defined)
        ember: { 400: "#ff8a4c", 500: "#e4580f", 600: "#c2410c" },
      },
      keyframes: {
        pop: { "0%": { opacity: 0, transform: "scale(.96) translateY(6px)" }, "100%": { opacity: 1, transform: "none" } },
        fade: { "0%": { opacity: 0 }, "100%": { opacity: 1 } },
        drift: { "0%,100%": { transform: "translate3d(0,0,0)" }, "50%": { transform: "translate3d(0,-18px,0)" } },
        slideIn: { "0%": { transform: "translateX(-100%)" }, "100%": { transform: "none" } },
      },
      animation: {
        pop: "pop .22s ease-out both",
        fade: "fade .2s ease-out both",
        drift: "drift 9s ease-in-out infinite",
        slideIn: "slideIn .26s cubic-bezier(.2,.8,.2,1) both",
      },
    },
  },
  plugins: [],
};
