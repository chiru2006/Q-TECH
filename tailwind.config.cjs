/** @type {import('tailwindcss').Config} */
// Q-Tech look: "Seva". A calm, official public-service look: deep navy for trust, saffron for "this is you / act
// here", India green for "done / safe", on light grey. Big clear Noto Sans type that also covers Hindi and Kannada.
// Fonts are self-hosted, so it works offline and under the strict font-src 'self' policy.
const sans = ['"Noto Sans Variable"', '"Noto Sans Devanagari Variable"', '"Noto Sans Kannada Variable"', "system-ui", "sans-serif"];
module.exports = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      // One family everywhere (headings too), so `serif` simply points at the same stack.
      fontFamily: { sans, serif: sans },
      colors: {
        // primary action blue: dark enough for white text (AA)
        brand: { 50: "#eef2f8", 100: "#dbe3f0", 200: "#b6c5de", 500: "#13294b", 600: "#0f2240", 700: "#0b1a33", 900: "#07111f" },
        // the warm accent: marks where you are and what is yours (focus, token, current tab)
        mari: { 50: "#fff4e8", 100: "#ffe2c2", 400: "#f08a24", 500: "#e07612", 700: "#8a4100" },
        // metro lines. "soft" is the tinted background, "ink" is the readable text colour on it.
        line: {
          blue: "#1d4e89", "blue-soft": "#e8edf6", "blue-ink": "#13294b",
          green: "#0f7a3d", "green-soft": "#e6f4ec", "green-ink": "#0b5c2d",
          orange: "#f08a24", "orange-soft": "#fff1e2", "orange-ink": "#8a4100",
          purple: "#7c5cfc", "purple-soft": "#f1eeff", "purple-ink": "#3e2699",
          pink: "#b4234f", "pink-soft": "#fde8ee", "pink-ink": "#8f143b",
        },
        ink: "#13294b",
        rule: "#d9dee7",
      },
      borderRadius: { DEFAULT: "12px", md: "12px", lg: "16px", xl: "16px", "2xl": "20px", "3xl": "24px" },
      boxShadow: {
        sm: "0 1px 2px rgba(27,36,48,0.06)",
        md: "0 4px 14px -6px rgba(27,36,48,0.18)",
        lg: "0 14px 34px -12px rgba(19,41,75,0.28)",
      },
      keyframes: {
        // the "you are here" dot on a metro line breathes
        ping2: { "0%": { transform: "scale(1)", opacity: "0.55" }, "100%": { transform: "scale(2.4)", opacity: "0" } },
        // people walking toward the bank on the home page
        walk: { "0%": { transform: "translateX(0)" }, "100%": { transform: "translateX(34px)" } },
      },
      animation: { walk: "walk 3.2s ease-in-out infinite alternate", ping2: "ping2 1.8s cubic-bezier(0,0,0.2,1) infinite" },
    },
  },
  plugins: [],
};
