import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

export default {
  darkMode: ["class"],
  content: ["./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "1.25rem",
      screens: { "2xl": "1400px" },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        "border-strong": "hsl(var(--border-strong))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
          soft: "hsl(var(--warning-soft))",
          border: "hsl(var(--warning-border))",
        },
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
          soft: "hsl(var(--primary-soft))",
          glow: "hsl(var(--primary-glow))",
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
        charcoal: {
          DEFAULT: "hsl(var(--charcoal))",
          muted: "hsl(var(--charcoal-muted))",
        },
        "warm-white": "hsl(var(--warm-white))",
        "soft-green": "hsl(var(--soft-green))",
        "host-badge": "hsl(var(--host-badge))",
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 4px)",
        sm: "calc(var(--radius) - 8px)",
        control: "var(--radius-control)",
        card: "var(--radius-card)",
        dialog: "var(--radius-dialog)",
        "2xl": "1.5rem",
        "3xl": "2rem",
      },
      boxShadow: {
        xs: "var(--shadow-xs)",
        soft: "var(--shadow-sm)",
        card: "var(--shadow-md)",
        float: "var(--shadow-lg)",
        green: "var(--shadow-green)",
      },
      spacing: {
        "nav": "var(--nav-height)",
      },
      maxWidth: {
        phone: "var(--phone-max-width)",
      },
      keyframes: {
        "accordion-down": { from: { height: "0" }, to: { height: "var(--radix-accordion-content-height)" } },
        "accordion-up": { from: { height: "var(--radix-accordion-content-height)" }, to: { height: "0" } },
        "fade-in": { from: { opacity: "0", transform: "translateY(4px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "chat-content-in": { from: { opacity: "0", transform: "translateY(-10px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "route-progress": { "0%": { transform: "translateX(-100%)" }, "100%": { transform: "translateX(200%)" } },
        // 2026-11-23 motion pass: reward moments, tab switches, list reveals.
        "sticker-in": {
          "0%": { opacity: "0", transform: "scale(1.7) rotate(-12deg)" },
          "60%": { opacity: "1", transform: "scale(0.94) rotate(3deg)" },
          "100%": { opacity: "1", transform: "scale(1) rotate(0deg)" },
        },
        pop: { "0%": { transform: "scale(0.9)" }, "55%": { transform: "scale(1.07)" }, "100%": { transform: "scale(1)" } },
        unlock: {
          "0%": { opacity: "0.5", filter: "grayscale(1)", transform: "scale(0.92)" },
          "60%": { opacity: "1", filter: "grayscale(0)", transform: "scale(1.04)" },
          "100%": { opacity: "1", filter: "grayscale(0)", transform: "scale(1)" },
        },
        "tab-in": { from: { opacity: "0", transform: "translateX(10px)" }, to: { opacity: "1", transform: "translateX(0)" } },
        "rise-in": { from: { opacity: "0", transform: "translateY(10px) scale(0.98)" }, to: { opacity: "1", transform: "translateY(0) scale(1)" } },
        "ring-ping": { "0%": { transform: "scale(1)", opacity: "0.55" }, "100%": { transform: "scale(2.2)", opacity: "0" } },
        wiggle: { "0%, 100%": { transform: "rotate(0deg)" }, "25%": { transform: "rotate(-6deg)" }, "75%": { transform: "rotate(6deg)" } },
        // 2026-12-10 Explore Challenge spotlight: a gentle hover, a pulsing halo
        // behind the emoji and an occasional nudge of the emoji itself.
        float: { "0%, 100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-4px)" } },
        halo: { "0%": { transform: "scale(1)", opacity: "0.55" }, "100%": { transform: "scale(1.9)", opacity: "0" } },
        "wiggle-slow": {
          "0%, 80%, 100%": { transform: "rotate(0deg)" },
          "85%": { transform: "rotate(-10deg)" },
          "90%": { transform: "rotate(10deg)" },
          "95%": { transform: "rotate(-6deg)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.3s ease-out",
        "chat-content-in": "chat-content-in 0.32s cubic-bezier(0.22, 1, 0.36, 1)",
        "route-progress": "route-progress 1.2s ease-in-out infinite",
        "sticker-in": "sticker-in 0.65s cubic-bezier(0.34, 1.56, 0.64, 1) both",
        pop: "pop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)",
        unlock: "unlock 0.8s ease-out both",
        "tab-in": "tab-in 0.22s ease-out both",
        "rise-in": "rise-in 0.32s cubic-bezier(0.22, 1, 0.36, 1) both",
        "ring-ping": "ring-ping 0.8s ease-out both",
        wiggle: "wiggle 0.5s ease-in-out",
        float: "float 3s ease-in-out infinite",
        halo: "halo 1.8s ease-out infinite",
        "wiggle-slow": "wiggle-slow 4s ease-in-out infinite",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
