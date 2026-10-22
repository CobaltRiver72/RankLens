/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: { "2xl": "1400px" },
    },
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // Meaning colours: text + soft background (docs/DESIGN-SYSTEM.md §1.1)
        good: { DEFAULT: "hsl(var(--good))", soft: "hsl(var(--good-soft))" },
        warning: { DEFAULT: "hsl(var(--warning))", soft: "hsl(var(--warning-soft))" },
        bad: { DEFAULT: "hsl(var(--bad))", soft: "hsl(var(--bad-soft))" },
        info: { DEFAULT: "hsl(var(--info))", soft: "hsl(var(--info-soft))" },
        claude: "hsl(var(--claude))",
        main: "hsl(var(--main))",
        // The five backlink tools: G A S M D chips (docs/DESIGN-SYSTEM.md §1.1)
        tool: {
          gsc: { DEFAULT: "hsl(var(--tool-gsc))", soft: "hsl(var(--tool-gsc-soft))" },
          ahrefs: { DEFAULT: "hsl(var(--tool-ahrefs))", soft: "hsl(var(--tool-ahrefs-soft))" },
          semrush: { DEFAULT: "hsl(var(--tool-semrush))", soft: "hsl(var(--tool-semrush-soft))" },
          mangools: { DEFAULT: "hsl(var(--tool-mangools))", soft: "hsl(var(--tool-mangools-soft))" },
          dataforseo: { DEFAULT: "hsl(var(--tool-dataforseo))", soft: "hsl(var(--tool-dataforseo-soft))" },
        },
        // Position color bands
        pos: {
          top: "hsl(142 71% 45%)", // green <=3
          good: "hsl(217 91% 60%)", // blue 4-10
          mid: "hsl(38 92% 50%)", // amber 11-20
          low: "hsl(0 84% 60%)", // red 20+
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      boxShadow: {
        soft: "0 1px 2px 0 rgb(0 0 0 / 0.04), 0 4px 16px -4px rgb(0 0 0 / 0.06)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
