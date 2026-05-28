<script setup lang="ts">
import { ref, computed } from "vue";
import { useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { useAuthStore } from "@/stores/auth";
import { useLocationStore } from "@/stores/location";
import { useThemeStore } from "@/stores/theme";
import AppIcon from "@/components/AppIcon.vue";

const auth = useAuthStore();
const location = useLocationStore();
const theme = useThemeStore();
const router = useRouter();

const { coords, status, error, updatedAt } = storeToRefs(location);
const { periodLabel, sunrise, sunset, source, darkMode } = storeToRefs(theme);

const prefs = ref([
  { id: "bedtime", icon: "bell", label: "แจ้งเตือนเวลานอน", on: true },
  { id: "smart", icon: "bulb", label: "ปิดไฟอัตโนมัติเมื่อหลับ", on: true },
  { id: "sound", icon: "sound", label: "เสียงช่วยการนอน", on: false },
  { id: "report", icon: "trend", label: "รายงานประจำสัปดาห์", on: true },
]);

const statusText = computed(() => {
  switch (status.value) {
    case "granted":
      return "กำลังติดตามตำแหน่ง";
    case "prompting":
      return "กำลังขอตำแหน่ง…";
    case "denied":
      return "ถูกปฏิเสธการเข้าถึงตำแหน่ง";
    case "unavailable":
      return "ไม่พบสัญญาณตำแหน่ง";
    case "unsupported":
      return "อุปกรณ์ไม่รองรับ GPS";
    default:
      return "ยังไม่ได้เปิดใช้";
  }
});

function fmtTime(d: Date | null) {
  return d ? d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "—";
}

function fmtUpdated(ts: number | null) {
  return ts ? new Date(ts).toLocaleString("th-TH") : "—";
}

function logout() {
  auth.logout();
  router.replace({ name: "login" });
}
</script>

<template>
  <div class="mx-auto w-full max-w-md px-5 pt-12 md:max-w-4xl md:px-8">
    <header class="mb-6">
      <h1 class="text-2xl font-bold">⚙️ ตั้งค่า</h1>
    </header>

    <div class="grid gap-6 lg:grid-cols-2 lg:items-start">
      <div class="space-y-6">
        <!-- Profile -->
        <section class="flex items-center gap-4 rounded-3xl border border-border bg-surface p-4">
          <div
            class="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-accent to-accent2 text-white"
          >
            <AppIcon name="user" class="h-7 w-7" />
          </div>
          <div class="min-w-0">
            <p class="truncate font-semibold">{{ auth.user?.name }}</p>
            <p class="truncate text-sm text-muted">{{ auth.user?.email }}</p>
          </div>
        </section>

        <!-- Location & daylight-aware theme -->
        <section class="rounded-3xl border border-border bg-surface p-5">
          <div class="mb-4 flex items-center gap-2">
            <AppIcon name="home" class="h-5 w-5 text-accent" />
            <h2 class="text-sm font-semibold">📍 ตำแหน่งและธีม</h2>
          </div>

          <div class="mb-4 flex items-center justify-between text-sm">
            <span class="text-muted">ธีมปัจจุบัน</span>
            <span class="font-medium">
              {{ periodLabel }}
              <span class="text-faint">
                ·
                {{
                  darkMode
                    ? "บังคับโหมดมืด"
                    : source === "sun"
                      ? "ตามแสงอาทิตย์"
                      : "ตามเวลาเครื่อง"
                }}
              </span>
            </span>
          </div>

          <button
            type="button"
            class="mb-4 flex w-full items-center gap-3 rounded-2xl border border-border px-3 py-3 text-left transition active:bg-surface2"
            @click="theme.toggleDarkMode()"
          >
            <AppIcon name="moon" class="h-5 w-5 text-accent" />
            <span class="flex-1 text-sm">โหมดมืด</span>
            <span
              class="h-6 w-10 rounded-full p-0.5 transition"
              :class="darkMode ? 'bg-accent' : 'bg-border'"
            >
              <span
                class="block h-5 w-5 rounded-full bg-white transition-transform"
                :class="darkMode ? 'translate-x-4' : ''"
              />
            </span>
          </button>

          <div class="mb-4 flex items-center justify-between text-sm">
            <span class="text-muted">สถานะ GPS</span>
            <span class="font-medium">{{ statusText }}</span>
          </div>

          <!-- Live fix details -->
          <div v-if="coords" class="mb-4 space-y-1.5 rounded-2xl bg-bg/50 p-3 text-sm">
            <div class="flex justify-between">
              <span class="text-muted">พิกัด</span>
              <span class="font-mono tabular-nums">
                {{ coords.lat.toFixed(4) }}, {{ coords.lng.toFixed(4) }}
              </span>
            </div>
            <div class="flex justify-between">
              <span class="text-muted">ความแม่นยำ</span>
              <span>± {{ Math.round(coords.accuracy) }} ม.</span>
            </div>
            <div class="flex justify-between">
              <span class="text-muted">ดวงอาทิตย์</span>
              <span>🌅 {{ fmtTime(sunrise) }} · 🌇 {{ fmtTime(sunset) }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-muted">อัปเดตล่าสุด</span>
              <span class="text-faint">{{ fmtUpdated(updatedAt) }}</span>
            </div>
          </div>

          <p
            v-if="error && status === 'denied'"
            class="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-600"
          >
            กรุณาอนุญาตการเข้าถึงตำแหน่งในการตั้งค่าเบราว์เซอร์
          </p>

          <button
            v-if="status !== 'granted' && status !== 'unsupported'"
            type="button"
            class="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent to-accent2 py-3 text-sm font-semibold text-white transition active:scale-[0.98]"
            @click="location.request()"
          >
            <AppIcon name="zap" class="h-4 w-4" />
            📍 เปิดใช้ตำแหน่ง (GPS)
          </button>
          <button
            v-else-if="status === 'granted'"
            type="button"
            class="w-full rounded-xl border border-border py-3 text-sm text-muted transition active:scale-[0.98]"
            @click="location.clear()"
          >
            ปิดการติดตามตำแหน่ง
          </button>

          <p class="mt-3 text-center text-[11px] text-faint">
            ใช้ตำแหน่งเพื่อปรับธีมตามเวลาพระอาทิตย์ขึ้น–ตกจริง
          </p>
        </section>
      </div>

      <div class="space-y-6">
        <!-- Preferences -->
        <section class="overflow-hidden rounded-3xl border border-border bg-surface">
          <button
            v-for="(p, i) in prefs"
            :key="p.id"
            type="button"
            class="flex w-full items-center gap-3 px-4 py-3.5 text-left transition active:bg-surface2"
            :class="i !== prefs.length - 1 ? 'border-b border-border' : ''"
            @click="p.on = !p.on"
          >
            <AppIcon :name="p.icon" class="h-5 w-5 text-accent" />
            <span class="flex-1 text-sm">{{ p.label }}</span>
            <span
              class="h-6 w-10 rounded-full p-0.5 transition"
              :class="p.on ? 'bg-accent' : 'bg-border'"
            >
              <span
                class="block h-5 w-5 rounded-full bg-white transition-transform"
                :class="p.on ? 'translate-x-4' : ''"
              />
            </span>
          </button>
        </section>

        <button
          type="button"
          class="flex w-full items-center justify-center gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 py-3.5 font-medium text-red-600 transition active:scale-[0.98]"
          @click="logout"
        >
          <AppIcon name="logout" class="h-5 w-5" />
          🚪 ออกจากระบบ
        </button>

        <p class="text-center text-xs text-faint">Aura Sense · เดโม่ PWA · v1.0</p>
      </div>
    </div>
  </div>
</template>
