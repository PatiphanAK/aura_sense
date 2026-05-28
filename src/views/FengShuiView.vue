<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { storeToRefs } from "pinia";
import { useLocationStore } from "@/stores/location";
import {
  DIRECTIONS,
  DIRECTION_DEGREES,
  DIRECTION_LABEL_TH,
  computeKua,
  nearestDirection,
  qualityForDirection,
  rankedDirections,
  type Direction,
  type Gender,
  type Quality,
} from "@/services/fengShui";
import AppIcon from "@/components/AppIcon.vue";

const location = useLocationStore();
const { coords, hasFix, status } = storeToRefs(location);

const birthYear = ref<number>(1995);
const gender = ref<Gender>("male");

const kua = computed(() => computeKua(birthYear.value, gender.value));
const ranked = computed(() => rankedDirections(kua.value.number));
const auspicious = computed(() => ranked.value.filter((r) => r.quality.good));
const inauspicious = computed(() => ranked.value.filter((r) => !r.quality.good));
const bedHead = computed(
  () => ranked.value.find((r) => r.quality.key === "tian_yi")!,
);

// Live device compass. iOS Safari needs an explicit permission request; the
// rest of the heading code is identical to the standard DeviceOrientation flow.
const compassSupported = ref(false);
const compassActive = ref(false);
const compassHeading = ref<number | null>(null);

interface IOSDeviceOrientationEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}
interface IOSDeviceOrientationCtor {
  requestPermission?: () => Promise<"granted" | "denied">;
}

function onOrientation(e: DeviceOrientationEvent) {
  const ev = e as IOSDeviceOrientationEvent;
  let h: number | null = null;
  if (typeof ev.webkitCompassHeading === "number") {
    h = ev.webkitCompassHeading;
  } else if (e.absolute && typeof e.alpha === "number") {
    h = 360 - e.alpha;
  }
  if (h !== null && Number.isFinite(h)) {
    compassHeading.value = ((h % 360) + 360) % 360;
  }
}

async function enableCompass() {
  if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) return;
  const Ctor = window.DeviceOrientationEvent as unknown as IOSDeviceOrientationCtor;
  if (typeof Ctor.requestPermission === "function") {
    const r = await Ctor.requestPermission();
    if (r !== "granted") return;
  }
  window.addEventListener("deviceorientationabsolute", onOrientation as EventListener);
  window.addEventListener("deviceorientation", onOrientation);
  compassActive.value = true;
}

onMounted(() => {
  compassSupported.value =
    typeof window !== "undefined" && "DeviceOrientationEvent" in window;
});

onBeforeUnmount(() => {
  window.removeEventListener("deviceorientationabsolute", onOrientation as EventListener);
  window.removeEventListener("deviceorientation", onOrientation);
});

// --- SVG compass geometry ---
const SIZE = 360;
const CENTER = SIZE / 2;
const OUTER_R = 165;
const LABEL_R = 122;
const INNER_R = 58;

function polar(angleDeg: number, r: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: CENTER + r * Math.cos(rad), y: CENTER + r * Math.sin(rad) };
}

function sectorPath(centerDeg: number): string {
  const startDeg = centerDeg - 22.5;
  const endDeg = centerDeg + 22.5;
  const p1 = polar(startDeg, OUTER_R);
  const p2 = polar(endDeg, OUTER_R);
  const p3 = polar(endDeg, INNER_R);
  const p4 = polar(startDeg, INNER_R);
  return `M ${p1.x} ${p1.y} A ${OUTER_R} ${OUTER_R} 0 0 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${INNER_R} ${INNER_R} 0 0 0 ${p4.x} ${p4.y} Z`;
}

interface Sector {
  dir: Direction;
  centerDeg: number;
  path: string;
  label: { x: number; y: number };
  cardinal: { x: number; y: number };
  quality: Quality;
}

const sectors = computed<Sector[]>(() =>
  DIRECTIONS.map((dir) => {
    const centerDeg = DIRECTION_DEGREES[dir];
    return {
      dir,
      centerDeg,
      path: sectorPath(centerDeg),
      label: polar(centerDeg, LABEL_R),
      cardinal: polar(centerDeg, OUTER_R + 18),
      quality: qualityForDirection(kua.value.number, dir),
    };
  }),
);

const headingDirection = computed<Direction | null>(() =>
  compassHeading.value !== null ? nearestDirection(compassHeading.value) : null,
);
const headingQuality = computed<Quality | null>(() =>
  headingDirection.value
    ? qualityForDirection(kua.value.number, headingDirection.value)
    : null,
);

function fmtCoord(n: number) {
  return n.toFixed(4);
}
</script>

<template>
  <div class="mx-auto w-full max-w-md px-5 pt-12 md:max-w-4xl md:px-8">
    <header class="mb-6 flex items-center gap-3">
      <AppIcon name="compass" class="h-7 w-7 text-accent" />
      <div>
        <h1 class="text-2xl font-bold">เข็มทิศฮวงจุ้ยเตียงนอน</h1>
        <p class="text-sm text-muted">
          หาทิศหันหัวเตียงให้พลังชี่ไหลเวียนดี · คำนวณตาม Eight Mansions
        </p>
      </div>
    </header>

    <!-- Profile inputs -->
    <section class="mb-5 rounded-3xl border border-border bg-surface p-5">
      <h2 class="mb-4 text-sm font-semibold text-muted">
        ข้อมูลส่วนตัว (ใช้คำนวณเลข Kua)
      </h2>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label class="block">
          <span class="text-xs text-muted">ปีเกิด (ค.ศ.)</span>
          <input
            v-model.number="birthYear"
            type="number"
            min="1900"
            max="2099"
            class="mt-1 w-full rounded-xl border border-border bg-bg px-3 py-2 text-sm focus:border-accent focus:outline-none"
          />
        </label>
        <div>
          <span class="text-xs text-muted">เพศ</span>
          <div class="mt-1 grid grid-cols-2 gap-2">
            <button
              type="button"
              class="rounded-xl border px-3 py-2 text-sm font-medium transition"
              :class="
                gender === 'male'
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border text-muted'
              "
              @click="gender = 'male'"
            >
              ♂ ชาย
            </button>
            <button
              type="button"
              class="rounded-xl border px-3 py-2 text-sm font-medium transition"
              :class="
                gender === 'female'
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border text-muted'
              "
              @click="gender = 'female'"
            >
              ♀ หญิง
            </button>
          </div>
        </div>
      </div>

      <div
        class="mt-4 flex items-center gap-4 rounded-2xl bg-gradient-to-br from-accent/15 to-accent2/15 p-4"
      >
        <div
          class="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-accent to-accent2 text-2xl font-bold text-white"
        >
          {{ kua.number }}
        </div>
        <div class="text-sm">
          <p class="font-semibold">เลข Kua ของคุณคือ {{ kua.number }}</p>
          <p class="text-xs text-muted">
            กลุ่ม{{ kua.groupTh }} · ตรีลักษณ์ {{ kua.trigram }} · ธาตุ{{ kua.element }}
          </p>
        </div>
      </div>
    </section>

    <!-- Compass chart -->
    <section class="mb-5 rounded-3xl border border-border bg-surface p-5">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-sm font-semibold text-muted">เข็มทิศ Eight Mansions</h2>
        <span
          v-if="compassHeading !== null"
          class="rounded-full bg-bg/60 px-3 py-1 font-mono text-xs"
        >
          🧭 {{ Math.round(compassHeading) }}°
        </span>
      </div>

      <div class="relative mx-auto" :style="{ maxWidth: SIZE + 'px' }">
        <svg :viewBox="`0 0 ${SIZE} ${SIZE}`" class="w-full">
          <!-- Coloured palace sectors -->
          <g
            v-for="s in sectors"
            :key="s.dir"
          >
            <path
              :d="s.path"
              :fill="s.quality.color"
              :fill-opacity="s.quality.good ? 0.9 : 0.7"
              stroke="#ffffff"
              stroke-width="2"
            />
            <text
              :x="s.label.x"
              :y="s.label.y - 6"
              text-anchor="middle"
              fill="#ffffff"
              font-size="14"
              font-weight="700"
            >
              {{ s.dir }}
            </text>
            <text
              :x="s.label.x"
              :y="s.label.y + 12"
              text-anchor="middle"
              fill="#ffffff"
              font-size="14"
            >
              {{ s.quality.chinese }}
            </text>
            <text
              :x="s.label.x"
              :y="s.label.y + 26"
              text-anchor="middle"
              fill="#ffffff"
              font-size="9"
              opacity="0.9"
            >
              #{{ s.quality.rank }}
            </text>
          </g>

          <!-- Outer cardinal labels (theme-aware) -->
          <g v-for="s in sectors" :key="s.dir + '-card'">
            <text
              :x="s.cardinal.x"
              :y="s.cardinal.y + 4"
              text-anchor="middle"
              class="fill-current text-muted"
              font-size="13"
              font-weight="600"
            >
              {{ s.dir }}
            </text>
          </g>

          <!-- Centre Kua badge -->
          <circle
            :cx="CENTER"
            :cy="CENTER"
            :r="INNER_R - 2"
            fill="#ffffff"
            stroke="#cbd5e1"
            stroke-width="2"
          />
          <text
            :x="CENTER"
            :y="CENTER - 8"
            text-anchor="middle"
            fill="#475569"
            font-size="10"
            letter-spacing="2"
          >
            KUA
          </text>
          <text
            :x="CENTER"
            :y="CENTER + 20"
            text-anchor="middle"
            fill="#0f172a"
            font-size="32"
            font-weight="700"
          >
            {{ kua.number }}
          </text>

          <!-- Live compass needle -->
          <g
            v-if="compassHeading !== null"
            :transform="`rotate(${compassHeading}, ${CENTER}, ${CENTER})`"
          >
            <polygon
              :points="`${CENTER - 7},${CENTER} ${CENTER + 7},${CENTER} ${CENTER},${CENTER - OUTER_R - 12}`"
              fill="#dc2626"
            />
            <polygon
              :points="`${CENTER - 5},${CENTER} ${CENTER + 5},${CENTER} ${CENTER},${CENTER + INNER_R - 4}`"
              fill="#475569"
              opacity="0.6"
            />
            <circle :cx="CENTER" :cy="CENTER" r="5" fill="#0f172a" />
          </g>
        </svg>
      </div>

      <div class="mt-3 flex items-center justify-between gap-2 text-xs">
        <button
          v-if="!compassActive"
          type="button"
          class="rounded-lg bg-surface2 px-3 py-1.5 font-medium disabled:opacity-50"
          :disabled="!compassSupported"
          @click="enableCompass"
        >
          🧭 เปิดเข็มทิศของอุปกรณ์
        </button>
        <span v-else class="text-muted">
          หันโทรศัพท์ไปทางหัวเตียงเพื่อเช็คทิศทาง
        </span>
        <span
          v-if="headingDirection && headingQuality"
          class="rounded-full px-3 py-1 text-xs font-medium"
          :style="{
            background: headingQuality.color + '22',
            color: headingQuality.color,
          }"
        >
          {{ DIRECTION_LABEL_TH[headingDirection] }} · {{ headingQuality.chinese }}
        </span>
      </div>
    </section>

    <!-- Top recommendation + auspicious list -->
    <section class="mb-5 grid gap-4 md:grid-cols-2">
      <div
        class="rounded-3xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 to-emerald-500/5 p-5"
      >
        <div class="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
          🛏️ ทิศที่แนะนำสำหรับหันหัวเตียง
        </div>
        <p class="text-3xl font-bold">{{ DIRECTION_LABEL_TH[bedHead.dir] }}</p>
        <p class="mt-1 text-sm text-muted">
          {{ bedHead.quality.chinese }} · {{ bedHead.quality.th }}
        </p>
        <p class="mt-3 text-xs text-muted">✨ {{ bedHead.quality.hint }}</p>
      </div>

      <div class="rounded-3xl border border-border bg-surface p-5">
        <h3 class="mb-3 text-sm font-semibold text-muted">✅ ทิศมงคล 4 ทิศ</h3>
        <ul class="space-y-2 text-sm">
          <li
            v-for="r in auspicious"
            :key="r.dir"
            class="flex items-center justify-between gap-2"
          >
            <span class="flex items-center gap-2">
              <span
                class="flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold text-white"
                :style="{ background: r.quality.color }"
              >
                {{ r.dir }}
              </span>
              <span>{{ DIRECTION_LABEL_TH[r.dir] }}</span>
            </span>
            <span class="text-xs text-muted">{{ r.quality.chinese }}</span>
          </li>
        </ul>
      </div>
    </section>

    <!-- Inauspicious list -->
    <section class="mb-5 rounded-3xl border border-border bg-surface p-5">
      <h3 class="mb-3 text-sm font-semibold text-muted">⛔ ทิศที่ควรหลีกเลี่ยง</h3>
      <ul class="space-y-2 text-sm">
        <li
          v-for="r in inauspicious"
          :key="r.dir"
          class="flex items-center justify-between gap-3"
        >
          <span class="flex items-center gap-2">
            <span
              class="flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold text-white"
              :style="{ background: r.quality.color }"
            >
              {{ r.dir }}
            </span>
            <span>
              <span class="font-medium">{{ DIRECTION_LABEL_TH[r.dir] }}</span>
              <span class="ml-1 text-xs text-muted">· {{ r.quality.chinese }}</span>
            </span>
          </span>
          <span class="max-w-[55%] text-right text-xs text-muted">
            {{ r.quality.hint }}
          </span>
        </li>
      </ul>
    </section>

    <!-- Tips -->
    <section class="mb-8 rounded-3xl border border-border bg-surface p-5">
      <h3 class="mb-3 text-sm font-semibold text-muted">💡 เคล็ดลับเสริมพลังชี่</h3>
      <ul class="space-y-2 text-sm text-muted">
        <li>• หัวเตียงควรชนผนังทึบ ไม่ใต้หน้าต่างหรือคาน</li>
        <li>• ไม่หันเท้าตรงประตูห้อง</li>
        <li>• เห็นประตูห้องได้จากเตียง แต่ไม่อยู่ตรงแนวประตูพอดี</li>
        <li>• ไม่วางกระจกตรงข้ามเตียงหรือสะท้อนตัวเรา</li>
        <li>• เก็บใต้เตียงให้โล่ง เพื่อให้พลังชี่ไหลเวียน</li>
      </ul>
    </section>

    <!-- Location footer (context) -->
    <section
      v-if="hasFix && coords"
      class="mb-8 flex items-center justify-between rounded-2xl border border-border bg-bg/40 px-4 py-3 text-xs text-muted"
    >
      <span>📍 ตำแหน่ง: {{ fmtCoord(coords.lat) }}°, {{ fmtCoord(coords.lng) }}°</span>
      <span>±{{ Math.round(coords.accuracy) }} ม.</span>
    </section>
    <section
      v-else
      class="mb-8 flex items-center justify-between gap-3 rounded-2xl border border-border bg-bg/40 px-4 py-3 text-xs"
    >
      <span class="text-muted">
        {{ status === "denied" ? "ถูกปฏิเสธสิทธิ์ตำแหน่ง" : "เปิดตำแหน่งเพื่อแสดงพิกัด GPS" }}
      </span>
      <button
        type="button"
        class="rounded-lg bg-accent px-3 py-1 font-medium text-white"
        @click="location.request()"
      >
        เปิดใช้ตำแหน่ง
      </button>
    </section>
  </div>
</template>
