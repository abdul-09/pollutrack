/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        coral: "#F7F3EC",     // bleached coral-stone background (Old Town Mombasa architecture)
        ink: "#1B2A2E",       // deep indigo-charcoal, dhow-sail-at-dusk
        rust: "#C1512D",      // baobab bark / kanga red -- primary accent
        tide: "#2F6E68",      // dhow sail teal / shallow Indian Ocean water
        sisal: "#D8B26E",     // rope/sisal sand tone, used sparingly for highlights
        aqiGood: "#4C9A63",
        aqiModerate: "#D9A441",
        aqiUnhealthy: "#C1512D",
        aqiHazardous: "#6B3FA0",
      },
      fontFamily: {
        display: ["'Fraunces'", "serif"],
        body: ["'Inter'", "sans-serif"],
        mono: ["'IBM Plex Mono'", "monospace"],
      },
    },
  },
  plugins: [],
};
