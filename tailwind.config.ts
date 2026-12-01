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
        "krusim-black": "#1a0a12",
        "krusim-dark": "#2d1b26",
        "krusim-card": "#3d2535",
        "krusim-border": "#5c3a4e",
        "krusim-white": "#fdf2f8",
        "krusim-muted": "#c084a8",
        "krusim-gray": "#9b7a8c",
        "krusim-gray-light": "#c4a0b4",
        "krusim-pink": "#ec4899",
        "krusim-pink-light": "#f9a8d4",
        "krusim-pink-dark": "#be185d",
        "krusim-amber": "#f59e0b",
        "krusim-amber-light": "#fbbf24",
        "krusim-amber-dark": "#d97706",
        "krusim-emerald": "#ec4899",
        "krusim-emerald-light": "#f472b6",
        "krusim-emerald-dark": "#db2777",
        "krusim-red": "#ef4444",
      },
      fontFamily: {
        santee: ["FHSantee", "sans-serif"],
      },
      animation: {
        "fade-in": "fadeIn 0.3s ease-out forwards",
        "slide-up": "slideUp 0.4s ease-out forwards",
        "bounce-in": "bounceIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards",
        "number-reveal": "numberReveal 0.4s ease-out forwards",
        "pulse-glow": "pulseGlow 2s infinite",
      },
    },
  },
  plugins: [],
};

export default config;
