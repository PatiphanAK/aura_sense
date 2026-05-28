<script setup lang="ts">
// Lightweight inline-SVG icon set (stroke style, currentColor).
// Avoids shipping an icon font for a handful of glyphs.
defineProps<{ name: string }>();

const paths: Record<string, string> = {
  home: "M3 11.5 12 4l9 7.5M5 10v10h5v-6h4v6h5V10",
  dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  settings:
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13a7.8 7.8 0 0 0 0-2l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-1.7-1l-.3-2.6h-4l-.3 2.6a7.6 7.6 0 0 0-1.7 1l-2.3-1-2 3.4L4.6 11a7.8 7.8 0 0 0 0 2l-2 1.5 2 3.4 2.3-1c.5.4 1.1.7 1.7 1l.3 2.6h4l.3-2.6c.6-.3 1.2-.6 1.7-1l2.3 1 2-3.4z",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2H14.5c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z",
  ac: "M3 5h18v8H3zM7 17v2M12 17v2M17 17v2",
  curtain: "M3 3h18M5 3v18M19 3v18M5 3c4 4 4 14 0 18M19 3c-4 4-4 14 0 18",
  mist: "M7 13a5 5 0 1 1 10 0M5 17h14M7 21h10",
  sound: "M11 5 6 9H3v6h3l5 4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  zap: "M13 2 4 14h7l-1 8 9-12h-7z",
  trend: "M3 17l6-6 4 4 8-8M21 7v6M21 7h-6",
  heart:
    "M12 21C5 14.5 3 11 3 8a4.5 4.5 0 0 1 8.3-2.4l.7 1 .7-1A4.5 4.5 0 0 1 21 8c0 3-2 6.5-9 13z",
  logout: "M16 17l5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  check: "M20 6 9 17l-5-5",
  plus: "M12 5v14M5 12h14",
  pause: "M9 5v14M15 5v14",
  play: "M6 4l14 8-14 8z",
  mail: "M4 5h16v14H4zM4 6l8 6 8-6",
  lock: "M6 11h12v9H6zM9 11V7a3 3 0 0 1 6 0v4",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  sunrise:
    "M3 18h18M12 9V3M5.6 11.6 4 10M18.4 11.6 20 10M8 18a4 4 0 0 1 8 0M2 21h20",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4 4.2 19.8M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z",
  cycle:
    "M3 12a9 9 0 0 1 15.5-6.3M21 4v5h-5M21 12a9 9 0 0 1-15.5 6.3M3 20v-5h5",
  wave: "M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0M3 17c2-4 4-4 6 0s4 4 6 0 4-4 6 0",
  window:
    "M4 3h16v18H4zM12 3v18M4 12h16",
  compass:
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM15.5 8.5l-2 5.5-5.5 2 2-5.5z",
};
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
