import { ref, computed } from "vue";
import { defineStore } from "pinia";

const STORAGE_KEY = "sleepsmart.user";

export interface User {
  name: string;
  email: string;
}

/**
 * Mock authentication. No real backend — any email + password (>= 4 chars)
 * "logs in" and the session is persisted to localStorage so a PWA reload
 * keeps the user signed in.
 */
export const useAuthStore = defineStore("auth", () => {
  const user = ref<User | null>(loadUser());

  const isLoggedIn = computed(() => user.value !== null);

  function loadUser(): User | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  }

  async function login(email: string, password: string): Promise<void> {
    // Simulate network latency.
    await new Promise((r) => setTimeout(r, 600));
    if (!email.includes("@") || password.length < 4) {
      throw new Error("อีเมลหรือรหัสผ่านไม่ถูกต้อง");
    }
    const name = (email.split("@")[0] ?? "user").replace(/[._]/g, " ");
    user.value = {
      name: name.charAt(0).toUpperCase() + name.slice(1),
      email,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(user.value));
  }

  function logout(): void {
    user.value = null;
    localStorage.removeItem(STORAGE_KEY);
  }

  return { user, isLoggedIn, login, logout };
});
