import { ref, watch, onMounted, onUnmounted, type Ref } from "vue";
import { fetchSleepQuality } from "@/services/sleepQuality";

/**
 * Polls one of the /yum* sleep-quality endpoints and exposes its latest
 * `value` as a reactive ref. Splitting this out of SleepQualityCard lets the
 * card stay purely presentational while the parent owns the data and any
 * derived state (e.g. colour tinting per score direction).
 */
export function useSleepQuality(
  endpoint: string,
  windowHours: Ref<number>,
  refreshMs = 30_000,
) {
  const data = ref<number | string | null>(null);
  const loading = ref(false);
  const error = ref("");
  let ctrl: AbortController | null = null;
  let timer: number | undefined;

  async function refresh(): Promise<void> {
    ctrl?.abort();
    ctrl = new AbortController();
    loading.value = true;
    try {
      const r = await fetchSleepQuality(endpoint, windowHours.value, ctrl.signal);
      data.value = r.value;
      error.value = "";
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        error.value = e instanceof Error ? e.message : "โหลดไม่สำเร็จ";
      }
    } finally {
      loading.value = false;
    }
  }

  watch(windowHours, () => {
    data.value = null;
    void refresh();
  });

  onMounted(() => {
    void refresh();
    timer = window.setInterval(() => void refresh(), refreshMs);
  });
  onUnmounted(() => {
    clearInterval(timer);
    ctrl?.abort();
  });

  return { data, loading, error, refresh };
}
