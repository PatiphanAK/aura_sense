<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useAuthStore } from "@/stores/auth";
import AppIcon from "@/components/AppIcon.vue";

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

const email = ref("demo@sleepsmart.app");
const password = ref("demo1234");
const error = ref("");
const loading = ref(false);

async function onSubmit() {
  error.value = "";
  loading.value = true;
  try {
    await auth.login(email.value.trim(), password.value);
    const redirect = (route.query.redirect as string) || "/";
    router.replace(redirect);
  } catch (e) {
    error.value = e instanceof Error ? e.message : "เข้าสู่ระบบไม่สำเร็จ";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div
    class="flex min-h-screen flex-col justify-center px-6 py-12"
    style="
      background:
        radial-gradient(120% 80% at 50% 0%, var(--c-surface2) 0%, var(--c-bg) 60%);
    "
  >
    <div class="mx-auto w-full max-w-sm">
      <div class="mb-10 text-center">
        <div
          class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-accent to-accent2 shadow-lg shadow-accent/30"
        >
          <AppIcon name="moon" class="h-8 w-8 text-white" />
        </div>
        <h1 class="text-2xl font-bold tracking-tight">SleepSmart</h1>
        <p class="mt-1 text-sm text-muted">
          🌙 ติดตามการนอน · 🏠 บ้านอัจฉริยะ
        </p>
      </div>

      <form class="space-y-4" @submit.prevent="onSubmit">
        <label class="block">
          <span class="mb-1.5 block text-sm text-muted">อีเมล</span>
          <div class="relative">
            <AppIcon
              name="mail"
              class="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-faint"
            />
            <input
              v-model="email"
              type="email"
              autocomplete="username"
              class="w-full rounded-xl border border-border bg-surface py-3 pl-11 pr-4 text-text outline-none transition focus:border-accent"
              placeholder="you@email.com"
            />
          </div>
        </label>

        <label class="block">
          <span class="mb-1.5 block text-sm text-muted">รหัสผ่าน</span>
          <div class="relative">
            <AppIcon
              name="lock"
              class="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-faint"
            />
            <input
              v-model="password"
              type="password"
              autocomplete="current-password"
              class="w-full rounded-xl border border-border bg-surface py-3 pl-11 pr-4 text-text outline-none transition focus:border-accent"
              placeholder="••••••••"
            />
          </div>
        </label>

        <p
          v-if="error"
          class="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600"
        >
          {{ error }}
        </p>

        <button
          type="submit"
          :disabled="loading"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent to-accent2 py-3 font-semibold text-white shadow-lg shadow-accent/20 transition active:scale-[0.98] disabled:opacity-60"
        >
          <span
            v-if="loading"
            class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
          />
          {{ loading ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ" }}
        </button>
      </form>

      <p class="mt-6 text-center text-xs text-faint">
        เดโม่ — กรอกอีเมลและรหัสผ่านใดก็ได้ (อย่างน้อย 4 ตัวอักษร)
      </p>
    </div>
  </div>
</template>
