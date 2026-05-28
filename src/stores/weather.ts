import { ref, computed, watch } from "vue";
import { defineStore } from "pinia";
import { useLocationStore } from "@/stores/location";
import {
  currentWeather,
  weatherCodeInfo,
  type CurrentWeather,
} from "@/services/weather";

/** Re-fetch at most this often, even if coords keep updating. */
const MIN_REFRESH_MS = 10 * 60_000;

/**
 * Current weather for the user's GPS location. Reads `coords` from the location
 * store and fetches from Open-Meteo whenever a fix first arrives or the cached
 * reading goes stale; moving around won't spam the API thanks to MIN_REFRESH_MS.
 */
export const useWeatherStore = defineStore("weather", () => {
  const location = useLocationStore();

  const current = ref<CurrentWeather | null>(null);
  const loading = ref(false);
  const error = ref("");
  const fetchedAt = ref<number | null>(null);

  let inflight: AbortController | null = null;

  const hasData = computed(() => current.value !== null);
  const info = computed(() =>
    current.value ? weatherCodeInfo(current.value.weatherCode) : null,
  );

  /** Fetch now for the current fix. No-op (unless `force`) when data is fresh. */
  async function refresh(force = false): Promise<void> {
    const coords = location.coords;
    if (!coords) return;
    if (
      !force &&
      fetchedAt.value !== null &&
      Date.now() - fetchedAt.value < MIN_REFRESH_MS
    ) {
      return;
    }

    inflight?.abort();
    inflight = new AbortController();
    loading.value = true;
    error.value = "";
    try {
      current.value = await currentWeather(
        coords.lat,
        coords.lng,
        inflight.signal,
      );
      fetchedAt.value = Date.now();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      error.value = (e as Error).message || "ดึงข้อมูลสภาพอากาศไม่สำเร็จ";
    } finally {
      loading.value = false;
    }
  }

  // Fetch as soon as a location fix becomes available, then keep it reasonably
  // fresh as the fix updates (throttled by refresh()'s MIN_REFRESH_MS guard).
  watch(
    () => location.coords,
    (coords) => {
      if (coords) void refresh();
    },
    { immediate: true },
  );

  return {
    current,
    info,
    loading,
    error,
    fetchedAt,
    hasData,
    refresh,
  };
});
