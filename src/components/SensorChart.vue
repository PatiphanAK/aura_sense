<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, useId } from "vue";
import type { MetricPoint } from "@/services/metrics";

const props = withDefaults(
  defineProps<{
    points: MetricPoint[];
    height?: number;
  }>(),
  { height: 140 },
);

// A unique gradient id per instance so multiple charts don't collide.
const gradId = `g-${useId()}`;

// Track pixel width for crisp lines/labels instead of a distorted viewBox.
const el = ref<HTMLDivElement | null>(null);
const width = ref(320);
let ro: ResizeObserver | undefined;

onMounted(() => {
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width;
    if (w) width.value = w;
  });
  if (el.value) ro.observe(el.value);
});
onUnmounted(() => ro?.disconnect());

const PAD = 10;

const geom = computed(() => {
  const pts = props.points;
  const w = width.value;
  const h = props.height;
  if (pts.length < 2) return null;

  let min = Infinity;
  let max = -Infinity;
  for (const p of pts) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
  }
  const span = max - min || 1; // avoid divide-by-zero on flat series
  const t0 = pts[0]!.t;
  const tSpan = pts[pts.length - 1]!.t - t0 || 1;

  const x = (t: number) => PAD + ((t - t0) / tSpan) * (w - 2 * PAD);
  const y = (v: number) => h - PAD - ((v - min) / span) * (h - 2 * PAD);

  const coords = pts.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`);
  const line = `M${coords.join(" L")}`;
  const area = `${line} L${(w - PAD).toFixed(1)},${h - PAD} L${PAD},${h - PAD} Z`;
  const last = pts[pts.length - 1]!;

  return { line, area, lastX: x(last.t), lastY: y(last.v), min, max };
});
</script>

<template>
  <div ref="el" class="w-full">
    <svg
      v-if="geom"
      :width="width"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      class="block"
    >
      <defs>
        <linearGradient :id="gradId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style="stop-color: var(--c-accent)" stop-opacity="0.35" />
          <stop offset="100%" style="stop-color: var(--c-accent)" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path :d="geom.area" :fill="`url(#${gradId})`" />
      <path
        :d="geom.line"
        fill="none"
        style="stroke: var(--c-accent)"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle
        :cx="geom.lastX"
        :cy="geom.lastY"
        r="3.5"
        style="fill: var(--c-accent)"
      />
    </svg>
    <div
      v-else
      class="flex items-center justify-center text-sm text-faint"
      :style="{ height: `${height}px` }"
    >
      ไม่มีข้อมูลในช่วงเวลานี้
    </div>
  </div>
</template>
