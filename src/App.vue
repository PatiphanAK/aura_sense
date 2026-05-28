<script setup lang="ts">
import { computed, onMounted, onUnmounted } from "vue";
import { useRoute } from "vue-router";
import { useAuthStore } from "@/stores/auth";
import { useThemeStore } from "@/stores/theme";
import AppIcon from "@/components/AppIcon.vue";

const route = useRoute();
const auth = useAuthStore();
const theme = useThemeStore();

const showNav = computed(() => auth.isLoggedIn && route.name !== "login");

const navItems = [
  { name: "home", icon: "home", label: "หน้าหลัก" },
  { name: "dashboard", icon: "dashboard", label: "แดชบอร์ด" },
  { name: "sensors", icon: "activity", label: "เซ็นเซอร์" },
  { name: "sleep", icon: "moon", label: "นอน" },
  { name: "fengshui", icon: "compass", label: "ฮวงจุ้ย" },
  { name: "settings", icon: "settings", label: "ตั้งค่า" },
];

// Start the daylight-aware theme clock for the lifetime of the app.
onMounted(() => theme.start());
onUnmounted(() => theme.stop());
</script>

<template>
  <div class="min-h-screen bg-bg text-text">
    <!-- Desktop / tablet sidebar -->
    <aside
      v-if="showNav"
      class="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-border bg-surface/80 backdrop-blur-md md:flex"
    >
      <div class="flex items-center justify-center gap-3 px-6 py-8">
        <img src="/icon.png" alt="aura sense" class="h-16 w-auto object-contain" />
        <h1
          class="bg-gradient-to-br from-accent to-accent2 bg-clip-text text-2xl font-semibold tracking-tight text-transparent"
        >
          Aura<span class="font-light"> Sense</span>
        </h1>
      </div>
      <nav class="flex-1 space-y-1 px-3">
        <RouterLink
          v-for="item in navItems"
          :key="item.name"
          :to="{ name: item.name }"
          class="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-colors"
          :class="
            route.name === item.name
              ? 'bg-accent/10 text-accent'
              : 'text-muted hover:bg-surface2 hover:text-text'
          "
        >
          <AppIcon :name="item.icon" class="h-5 w-5" />
          {{ item.label }}
        </RouterLink>
      </nav>
      <p class="px-6 py-5 text-xs text-faint">Aura Sense · เดโม่ PWA · v1.0</p>
    </aside>

    <!-- Main content -->
    <div :class="showNav ? 'md:pl-60' : ''">
      <main :class="showNav ? 'pb-24 md:pb-10' : ''">
        <RouterView v-slot="{ Component }">
          <transition name="fade" mode="out-in">
            <component :is="Component" />
          </transition>
        </RouterView>
      </main>
    </div>

    <!-- Mobile bottom nav -->
    <nav
      v-if="showNav"
      class="fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-surface/90 px-2 py-2 backdrop-blur-md md:hidden"
      style="padding-bottom: max(0.5rem, env(safe-area-inset-bottom))"
    >
      <div class="mx-auto flex max-w-md justify-around">
        <RouterLink
          v-for="item in navItems"
          :key="item.name"
          :to="{ name: item.name }"
          class="flex flex-col items-center gap-0.5 rounded-xl px-4 py-1.5 transition-colors"
          :class="route.name === item.name ? 'text-accent' : 'text-faint hover:text-muted'"
        >
          <AppIcon :name="item.icon" class="h-6 w-6" />
          <span class="text-[10px] font-medium">{{ item.label }}</span>
        </RouterLink>
      </div>
    </nav>
  </div>
</template>

<style>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.18s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
