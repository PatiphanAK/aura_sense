<script setup lang="ts">
import { ref, computed } from "vue";
import { storeToRefs } from "pinia";
import { useSleepStore } from "@/stores/sleep";
import AppIcon from "@/components/AppIcon.vue";
import SleepQualityCard from "@/components/SleepQualityCard.vue";
import { useSleepQuality } from "@/composables/useSleepQuality";

const sleep = useSleepStore();
const { week, avgHours, avgScore, bestNight } = storeToRefs(sleep);

const maxHours = computed(() => Math.max(...week.value.map((n) => n.hours), 8));

// Each yum* card owns its own window selection; yum3 (wake-time prediction)
// doesn't expose windowing in the UI, so we pin its query window here.
const WINDOW_OPTIONS = [1, 4, 7, 10] as const;
const yum1Window = ref(10);
const yum2Window = ref(10);
const yum3Window = ref(10);

const { data: yum1Value } = useSleepQuality("yum1", yum1Window);
const { data: yum2Value } = useSleepQuality("yum2", yum2Window);
const { data: yum3Value } = useSleepQuality("yum3", yum3Window);

/**
 * Maps a 0–100 score to a traffic-light Tailwind class.
 *   "higher-better" → low = red, high = green (e.g. sleep score)
 *   "lower-better"  → low = green, high = red (e.g. disturbance score)
 */
function scoreColor(
  v: number | string | null,
  direction: "higher-better" | "lower-better",
): string {
  if (typeof v !== "number") return "text-faint";
  const good = direction === "higher-better" ? v >= 70 : v <= 30;
  const bad = direction === "higher-better" ? v < 40 : v > 70;
  if (good) return "text-emerald-500";
  if (bad) return "text-red-500";
  return "text-amber-500";
}

const yum1Color = computed(() => scoreColor(yum1Value.value, "higher-better"));
const yum2Color = computed(() => scoreColor(yum2Value.value, "lower-better"));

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

    <!-- Live sleep-quality scores. Add another card per endpoint as it ships. -->
    <div class="mb-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <SleepQualityCard
        title="คะแนนการนอน"
        :value="yum1Value"
        :value-class="yum1Color"
        :window-options="WINDOW_OPTIONS"
        v-model:window-hours="yum1Window"
      />
      <SleepQualityCard
        title="คะแนนสิ่งรบกวน"
        :value="yum2Value"
        :value-class="yum2Color"
        :window-options="WINDOW_OPTIONS"
        v-model:window-hours="yum2Window"
      />
      <SleepQualityCard title="เวลาตื่นโดยประมาณ" :value="yum3Value" format="datetime" />
    </div>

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
