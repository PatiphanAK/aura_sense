<script setup lang="ts">
import { computed } from "vue";
import { storeToRefs } from "pinia";
import { useAuthStore } from "@/stores/auth";
import { useSleepStore } from "@/stores/sleep";
import { useThemeStore } from "@/stores/theme";
import AppIcon from "@/components/AppIcon.vue";

const auth = useAuthStore();
const sleep = useSleepStore();
const theme = useThemeStore();
const { devices, lastNight } = storeToRefs(sleep);
const { now, periodLabel, periodEmoji, sunrise, sunset, source } = storeToRefs(theme);

const greeting = computed(() => {
  const h = now.value.getHours();
  if (h < 12) return "อรุณสวัสดิ์ 🌤️";
  if (h < 18) return "สวัสดีตอนบ่าย 👋";
  return "สวัสดีตอนค่ำ ✨";
});

// Live clock — `now` ticks once a minute from the theme store.
const clock = computed(() =>
  now.value.toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit",
  }),
);
const today = computed(() =>
  now.value.toLocaleDateString("th-TH", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }),
);

function fmtTime(d: Date | null) {
  return d ? d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "";
}

function fmtHours(h: number) {
  const hr = Math.floor(h);
  const min = Math.round((h - hr) * 60);
  return `${hr} ชม. ${min} นาที`;
}

// Sleep cycle planner. A full cycle is ~90 min; we assume ~15 min to fall asleep.
const SLEEP_CYCLE_MIN = 90;
const FALL_ASLEEP_MIN = 15;

// Today's sunrise if still ahead, otherwise tomorrow's (drift over 24h is seconds).
const nextSunrise = computed<Date | null>(() => {
  if (!sunrise.value) return null;
  const t = sunrise.value.getTime();
  return t > now.value.getTime()
    ? sunrise.value
    : new Date(t + 24 * 60 * 60 * 1000);
});

const sleepPlan = computed(() => {
  const wakeBy = nextSunrise.value;
  if (!wakeBy) {
    return { count: 0, totalHours: 0, wakeTimes: [] as Date[], lastWake: null as Date | null };
  }
  const sleepStartMs = now.value.getTime() + FALL_ASLEEP_MIN * 60_000;
  const availableMin = (wakeBy.getTime() - sleepStartMs) / 60_000;
  const count = Math.max(0, Math.floor(availableMin / SLEEP_CYCLE_MIN));
  const wakeTimes = Array.from(
    { length: count },
    (_, i) => new Date(sleepStartMs + (i + 1) * SLEEP_CYCLE_MIN * 60_000),
  );
  return {
    count,
    totalHours: (count * SLEEP_CYCLE_MIN) / 60,
    wakeTimes,
    lastWake: wakeTimes[wakeTimes.length - 1] ?? null,
  };
});

const activeCount = computed(() => devices.value.filter((d) => d.on).length);
</script>

<template>
  <div class="mx-auto w-full max-w-md px-5 pt-12 md:max-w-4xl md:px-8">
    <header class="mb-6 flex items-center justify-between">
      <div>
        <p class="text-sm text-muted">{{ greeting }}</p>
        <h1 class="text-2xl font-bold">{{ auth.user?.name }}</h1>
      </div>
      <div
        class="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-accent ring-1 ring-border"
      >
        <AppIcon name="user" class="h-6 w-6" />
      </div>
    </header>

    <div class="mb-6 grid gap-6 lg:grid-cols-2">
      <!-- Live clock + daylight-aware theme -->
      <section
        class="overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-accent to-accent2 p-5 text-white shadow-lg shadow-accent/30"
      >
        <div class="flex items-end justify-between">
          <div>
            <p class="font-mono text-5xl font-bold leading-none tabular-nums">
              {{ clock }}
            </p>
            <p class="mt-2 text-sm text-white/80">📅 {{ today }}</p>
          </div>
          <span class="text-5xl leading-none">{{ periodEmoji }}</span>
        </div>
        <div class="mt-4 flex items-center gap-2 text-sm text-white/90">
          <span class="rounded-full bg-white/20 px-3 py-1 font-medium">
            {{ periodEmoji }} {{ periodLabel }}
          </span>
          <span v-if="source === 'sun'">
            🌅 {{ fmtTime(sunrise) }} · 🌇 {{ fmtTime(sunset) }}
          </span>
          <span v-else class="text-white/70">⏱ ตามเวลาเครื่อง</span>
        </div>
      </section>

      <!-- Last night summary -->
      <section
        class="overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-surface2 to-surface p-5"
      >
        <div class="mb-4 flex items-center gap-2 text-sm text-muted">
          <AppIcon name="moon" class="h-4 w-4 text-accent" />
          😴 การนอนเมื่อคืน
        </div>
        <div class="flex items-end justify-between">
          <div>
            <p class="text-4xl font-bold leading-none">
              {{ fmtHours(lastNight.hours) }}
            </p>
            <p class="mt-2 text-sm text-muted">ตื่นกลางดึก {{ lastNight.awakenings }} ครั้ง</p>
          </div>
          <div class="text-right">
            <p class="text-3xl font-bold text-accent">{{ lastNight.score }}</p>
            <p class="text-xs text-muted">คะแนนคุณภาพ</p>
          </div>
        </div>
        <div class="mt-4 flex gap-2">
          <div class="flex-1 rounded-xl bg-bg/50 p-3">
            <p class="text-xs text-muted">หลับลึก</p>
            <p class="font-semibold">{{ lastNight.deepMin }} นาที</p>
          </div>
          <div class="flex-1 rounded-xl bg-bg/50 p-3">
            <p class="text-xs text-muted">REM</p>
            <p class="font-semibold">{{ lastNight.remMin }} นาที</p>
          </div>
        </div>
      </section>
    </div>

    <!-- Sleep cycles until sunrise -->
    <section
      v-if="sleepPlan.lastWake"
      class="mb-6 overflow-hidden rounded-3xl border border-border bg-surface p-5"
    >
      <div class="mb-3 flex items-center gap-2 text-sm text-muted">
        🌙 รอบการนอนจนถึงพระอาทิตย์ขึ้น
      </div>
      <div class="flex items-end justify-between">
        <div>
          <p class="text-4xl font-bold leading-none">
            {{ sleepPlan.count }}
            <span class="text-base font-normal text-muted">รอบ</span>
          </p>
          <p class="mt-2 text-sm text-muted">
            ถ้าหลับตอนนี้ จะได้นอนประมาณ {{ fmtHours(sleepPlan.totalHours) }}
          </p>
        </div>
        <div class="text-right">
          <p class="text-xs text-muted">ตื่นรอบสุดท้าย</p>
          <p class="text-lg font-semibold text-accent">
            {{ fmtTime(sleepPlan.lastWake) }}
          </p>
          <p class="mt-1 text-xs text-muted">🌅 {{ fmtTime(nextSunrise) }}</p>
        </div>
      </div>
      <div class="-mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1">
        <span
          v-for="(t, i) in sleepPlan.wakeTimes"
          :key="i"
          class="shrink-0 rounded-full px-3 py-1 text-xs"
          :class="
            i === sleepPlan.wakeTimes.length - 1
              ? 'border border-accent/40 bg-accent/10 text-accent'
              : 'bg-bg/50 text-muted'
          "
        >
          รอบ {{ i + 1 }} · {{ fmtTime(t) }}
        </span>
      </div>
    </section>

    <!-- Smart home devices -->
    <section>
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-lg font-semibold">อุปกรณ์ห้องนอน</h2>
        <span class="text-sm text-muted">🟢 เปิดอยู่ {{ activeCount }}</span>
      </div>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <button
          v-for="d in devices"
          :key="d.id"
          type="button"
          class="rounded-2xl border p-4 text-left transition active:scale-[0.97]"
          :class="d.on ? 'border-accent/50 bg-accent/10' : 'border-border bg-surface'"
          @click="sleep.toggleDevice(d.id)"
        >
          <div class="mb-3 flex items-center justify-between">
            <div
              class="flex h-10 w-10 items-center justify-center rounded-xl"
              :class="d.on ? 'bg-accent text-white' : 'bg-bg text-faint'"
            >
              <AppIcon :name="d.icon" class="h-5 w-5" />
            </div>
            <span
              class="h-6 w-10 rounded-full p-0.5 transition"
              :class="d.on ? 'bg-accent' : 'bg-border'"
            >
              <span
                class="block h-5 w-5 rounded-full bg-white transition-transform"
                :class="d.on ? 'translate-x-4' : ''"
              />
            </span>
          </div>
          <p class="text-sm font-medium">{{ d.name }}</p>
          <p class="text-xs text-muted">
            {{ d.on ? (d.value ?? "เปิด") : "ปิด" }}
          </p>
        </button>
      </div>
    </section>
  </div>
</template>
