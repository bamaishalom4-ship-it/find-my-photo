import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        bg: "#f6f1e9",
        ink: "#1d1a17",
        mute: "#6f675d",
        line: "#e3dbcf",
        card: "#fffdf9",
        accent: {
          DEFAULT: "#0e6b5c",
          dark: "#0a5246",
          soft: "#e2efeb",
        },
        gold: "#b8872f",
        danger: {
          DEFAULT: "#a33a2a",
          soft: "#f6e3df",
        },
        warn: "#f3e6c8",
      },
      fontFamily: {
        serif: ["'Fraunces'", "Georgia", "serif"],
        sans: ["'Plus Jakarta Sans'", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
