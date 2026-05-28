import { ref, computed, watchEffect } from "vue";
import { defineStore } from "pinia";
import { useLocationStore } from "@/stores/location";
import { computePeriod, type Period } from "@/composables/sun";

/** Thai label per period, for display. */
const LABELS: Record<Period, string> = {
  dawn: "รุ่งอรุณ",
  day: "กลางวัน",
  dusk: "พลบค่ำ",
  night: "กลางคืน",
};

/** Emoji per period. */
const EMOJI: Record<Period, string> = {
  dawn: "🌅",
  day: "☀️",
  dusk: "🌇",
  night: "🌙",
};

/** PWA status-bar colour per period — matches each palette's --c-bg. */
const META_COLOR: Record<Period, string> = {
  dawn: "#fff3f5",
  day: "#eef6ff",
  dusk: "#fff6ec",
  night: "#f3f1fb",
};

const DARK_BG = "#0d0b1a";
const DARK_STORAGE_KEY = "theme.dark";

/**
 * Drives the app's time-of-day theme. Ticks once a minute, derives the current
 * period from the user's GPS location (sunrise/sunset) when available — falling
 * back to the device clock — and applies it via a `data-theme` attribute on
 * <html> plus the PWA `theme-color` meta tag.
 */
export const useThemeStore = defineStore("theme", () => {
  const location = useLocationStore();
  const now = ref(new Date());
  let clock: number | undefined;

  const darkMode = ref<boolean>(
    typeof window !== "undefined" &&
      window.localStorage?.getItem(DARK_STORAGE_KEY) === "1",
  );

  const info = computed(() =>
    computePeriod(
      now.value,
      location.coords
        ? { lat: location.coords.lat, lng: location.coords.lng }
        : null,
    ),
  );

  const period = computed(() => info.value.period);
  const periodLabel = computed(() =>
    darkMode.value ? "โหมดมืด" : LABELS[period.value],
  );
  const periodEmoji = computed(() =>
    darkMode.value ? "🌌" : EMOJI[period.value],
  );
  const sunrise = computed(() => info.value.sunrise);
  const sunset = computed(() => info.value.sunset);
  /** "sun" when boundaries follow real daylight, "clock" otherwise. */
  const source = computed(() => info.value.source);

  function start(): void {
    if (clock !== undefined) return;
    void location.init();
    clock = window.setInterval(() => {
      now.value = new Date();
    }, 60_000);
  }

  function stop(): void {
    clearInterval(clock);
    clock = undefined;
  }

  function setDarkMode(on: boolean): void {
    darkMode.value = on;
    window.localStorage?.setItem(DARK_STORAGE_KEY, on ? "1" : "0");
  }

  function toggleDarkMode(): void {
    setDarkMode(!darkMode.value);
  }

  // Reflect the active palette onto the document and the PWA status bar.
  watchEffect(() => {
    const applied = darkMode.value ? "dark" : period.value;
    document.documentElement.dataset.theme = applied;
    const color = darkMode.value ? DARK_BG : META_COLOR[period.value];
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", color);
  });

  return {
    now,
    period,
    periodLabel,
    periodEmoji,
    sunrise,
    sunset,
    source,
    darkMode,
    setDarkMode,
    toggleDarkMode,
    start,
    stop,
  };
});
