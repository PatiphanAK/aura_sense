<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from "vue";
import { storeToRefs } from "pinia";
import { useSleepStore } from "@/stores/sleep";
import AppIcon from "@/components/AppIcon.vue";
import { fetchSleepQuality } from "@/services/sleepQuality";

const sleep = useSleepStore();
const { week, avgHours, avgScore, bestNight } = storeToRefs(sleep);

const maxHours = computed(() => Math.max(...week.value.map((n) => n.hours), 8));

const stats = computed(() => [
  {
    icon: "clock",
    label: "เฉลี่ยต่อคืน",
    value: `${avgHours.value.toFixed(1)} ชม.`,
  },
  { icon: "heart", label: "คะแนนเฉลี่ย", value: `${avgScore.value}` },
  {
    icon: "trend",
    label: "คืนที่ดีที่สุด",
    value: `${bestNight.value.score}`,
    sub: bestNight.value.label,
  },
]);

// ── Live sleep-quality score (single value from /yum/yum1/) ───────────────
const WINDOW_OPTIONS = [1, 4, 7, 10] as const;
const windowHours = ref<number>(10);
const REFRESH_MS = 30_000;

const latestQuality = ref<number | null>(null);
let qualityCtrl: AbortController | null = null;
let qualityTimer: number | undefined;

async function loadQuality() {
  qualityCtrl?.abort();
  qualityCtrl = new AbortController();
  try {
    const r = await fetchSleepQuality(windowHours.value, qualityCtrl.signal);
    latestQuality.value = r.value;
  } catch {
    // Silent: the card only shows the score.
  }
}

watch(windowHours, () => {
  latestQuality.value = null;
  loadQuality();
});

onMounted(() => {
  loadQuality();
  qualityTimer = window.setInterval(loadQuality, REFRESH_MS);
});
onUnmounted(() => {
  clearInterval(qualityTimer);
  qualityCtrl?.abort();
});
</script>

<template>
  <div class="mx-auto w-full max-w-md px-5 pt-12 md:max-w-4xl md:px-8">
    <header class="mb-6">
      <h1 class="text-2xl font-bold">Dashboard</h1>
      <p class="text-sm text-muted">ภาพรวมการนอน 7 วันล่าสุด</p>
    </header>

    <!-- Stat cards -->
    <div class="mb-6 grid grid-cols-3 gap-3">
      <div
        v-for="s in stats"
        :key="s.label"
        class="rounded-2xl border border-border bg-surface p-3"
      >
        <AppIcon :name="s.icon" class="mb-2 h-5 w-5 text-accent" />
        <p class="text-lg font-bold leading-tight">{{ s.value }}</p>
        <p class="text-[11px] text-muted">
          {{ s.label }}<template v-if="s.sub"> · {{ s.sub }}</template>
        </p>
      </div>
    </div>

    <!-- Live sleep-quality score from /yum1/ -->
    <section
      class="mb-6 flex flex-col items-center gap-4 rounded-3xl border border-border bg-surface p-8"
    >
      <div v-if="latestQuality !== null" class="text-6xl font-extrabold tabular-nums text-accent">
        {{ Math.round(latestQuality) }}
      </div>
      <div v-else class="text-4xl font-bold text-faint">—</div>

      <div class="flex flex-wrap justify-center gap-2">
        <button
          v-for="w in WINDOW_OPTIONS"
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

    <div class="grid gap-6 lg:grid-cols-2">
      <!-- Weekly chart -->
      <section class="rounded-3xl border border-border bg-surface p-5">
        <h2 class="mb-4 text-sm font-semibold text-muted">ชั่วโมงการนอนรายวัน</h2>
        <div class="flex h-40 items-end justify-between gap-2">
          <div v-for="n in week" :key="n.date" class="flex flex-1 flex-col items-center gap-2">
            <span class="text-[10px] text-muted">{{ n.hours.toFixed(1) }}</span>
            <div class="flex w-full flex-1 items-end">
              <div
                class="flex w-full items-start justify-center rounded-t-lg bg-accent pt-1 text-[10px] font-semibold text-white transition-all duration-500"
                :style="{ height: `${(n.hours / maxHours) * 100}%` }"
              >
                {{ n.score }}
              </div>
            </div>
            <span class="text-[11px] text-muted">{{ n.label }}</span>
          </div>
        </div>
      </section>

      <!-- Sleep stage breakdown of last night -->
      <section class="rounded-3xl border border-border bg-surface p-5">
        <h2 class="mb-4 text-sm font-semibold text-muted">🌙 รายละเอียดแต่ละคืน</h2>
        <ul class="space-y-3">
          <li
            v-for="n in [...week].reverse()"
            :key="n.date"
            class="flex items-center justify-between"
          >
            <div class="flex items-center gap-3">
              <span
                class="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 text-xs font-semibold text-accent"
              >
                {{ n.label }}
              </span>
              <div>
                <p class="text-sm font-medium">{{ n.hours.toFixed(1) }} ชม.</p>
                <p class="text-[11px] text-muted">ลึก {{ n.deepMin }}น · REM {{ n.remMin }}น</p>
              </div>
            </div>
            <span class="text-sm font-bold text-accent">
              {{ n.score }}
            </span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
