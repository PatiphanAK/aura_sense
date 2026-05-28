<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from "vue";
import { fetchSleepQuality } from "@/services/sleepQuality";

const props = withDefaults(
  defineProps<{
    /** Endpoint name under /yum, e.g. "yum1", "yum2", "yum3". */
    endpoint: string;
    /** Optional heading shown above the score. */
    title?: string;
    /** Window-hour options offered as buttons. */
    windowOptions?: readonly number[];
    /** Initially selected window in hours. */
    initialWindow?: number;
    /** Auto-refresh interval in milliseconds. */
    refreshMs?: number;
  }>(),
  {
    title: "",
    windowOptions: () => [1, 4, 7, 10],
    initialWindow: 10,
    refreshMs: 30_000,
  },
);

const windowHours = ref<number>(props.initialWindow);
const latestQuality = ref<number | null>(null);
let ctrl: AbortController | null = null;
let timer: number | undefined;

async function load() {
  ctrl?.abort();
  ctrl = new AbortController();
  try {
    const r = await fetchSleepQuality(props.endpoint, windowHours.value, ctrl.signal);
    latestQuality.value = r.value;
  } catch {
    // Silent: the card only shows the score.
  }
}

watch(windowHours, () => {
  latestQuality.value = null;
  load();
});
watch(
  () => props.endpoint,
  () => {
    latestQuality.value = null;
    load();
  },
);

onMounted(() => {
  load();
  timer = window.setInterval(load, props.refreshMs);
});
onUnmounted(() => {
  clearInterval(timer);
  ctrl?.abort();
});
</script>

<template>
  <section class="flex flex-col items-center gap-4 rounded-3xl border border-border bg-surface p-8">
    <h2 v-if="title" class="text-sm font-semibold text-muted">{{ title }}</h2>

    <div v-if="latestQuality !== null" class="text-6xl font-extrabold tabular-nums text-accent">
      {{ Math.round(latestQuality) }}
    </div>
    <div v-else class="text-4xl font-bold text-faint">—</div>

    <div class="flex flex-wrap justify-center gap-2">
      <button
        v-for="w in windowOptions"
        :key="w"
        type="button"
        class="rounded-full px-3 py-1 text-xs font-medium transition active:scale-95"
        :class="
          windowHours === w
            ? 'bg-accent text-white shadow shadow-accent/30'
            : 'border border-border text-muted hover:text-text'
        "
        @click="windowHours = w"
      >
        {{ w }} ชม.
      </button>
    </div>
  </section>
</template>
