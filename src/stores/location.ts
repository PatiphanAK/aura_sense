import { ref, computed } from "vue";
import { defineStore } from "pinia";

const STORAGE_KEY = "sleepsmart.location";

export type LocationStatus =
  | "idle" // supported, not yet requested
  | "prompting" // waiting on the browser permission dialog / first fix
  | "granted" // we have a live fix
  | "denied" // user blocked location access
  | "unavailable" // position couldn't be determined (timeout, no signal)
  | "unsupported"; // browser has no Geolocation API

export interface Coords {
  lat: number;
  lng: number;
  /** Accuracy of the fix in metres. */
  accuracy: number;
}

interface Persisted {
  coords: Coords;
  updatedAt: number;
}

/**
 * Wraps the browser Geolocation API. The last fix is cached to localStorage so
 * the daylight-aware theme can stay location-correct across reloads, and a
 * previously-granted permission re-attaches a live watch silently (no prompt).
 */
export const useLocationStore = defineStore("location", () => {
  const supported =
    typeof navigator !== "undefined" && "geolocation" in navigator;

  const persisted = load();
  const coords = ref<Coords | null>(persisted?.coords ?? null);
  const updatedAt = ref<number | null>(persisted?.updatedAt ?? null);
  const status = ref<LocationStatus>(supported ? "idle" : "unsupported");
  const error = ref("");

  let watchId: number | null = null;

  const hasFix = computed(() => coords.value !== null);

  function load(): Persisted | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Persisted) : null;
    } catch {
      return null;
    }
  }

  function persist(): void {
    if (!coords.value) return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ coords: coords.value, updatedAt: updatedAt.value }),
    );
  }

  function onSuccess(pos: GeolocationPosition): void {
    coords.value = {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
    };
    updatedAt.value = Date.now();
    status.value = "granted";
    error.value = "";
    persist();
  }

  function onError(err: GeolocationPositionError): void {
    status.value =
      err.code === err.PERMISSION_DENIED ? "denied" : "unavailable";
    error.value = err.message || "ไม่สามารถเข้าถึงตำแหน่งได้";
  }

  const options: PositionOptions = {
    enableHighAccuracy: false,
    timeout: 12_000,
    maximumAge: 5 * 60_000,
  };

  /** Request a one-shot fix (triggers the permission prompt if needed). */
  function request(): void {
    if (!supported) {
      status.value = "unsupported";
      return;
    }
    status.value = "prompting";
    navigator.geolocation.getCurrentPosition(onSuccess, onError, options);
    startWatch();
  }

  /** Keep the fix up to date as the user moves / time passes. */
  function startWatch(): void {
    if (!supported || watchId !== null) return;
    watchId = navigator.geolocation.watchPosition(onSuccess, onError, options);
  }

  function stopWatch(): void {
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  /** Forget the cached location and stop tracking. */
  function clear(): void {
    stopWatch();
    coords.value = null;
    updatedAt.value = null;
    status.value = supported ? "idle" : "unsupported";
    error.value = "";
    localStorage.removeItem(STORAGE_KEY);
  }

  /**
   * On startup, silently resume tracking if permission was already granted in a
   * previous session — no prompt is shown until the user explicitly opts in.
   */
  async function init(): Promise<void> {
    if (!supported || !navigator.permissions) return;
    try {
      const perm = await navigator.permissions.query({
        name: "geolocation" as PermissionName,
      });
      if (perm.state === "granted") startWatch();
      perm.addEventListener?.("change", () => {
        if (perm.state === "denied") clear();
      });
    } catch {
      // Permissions API unsupported — leave status as-is until user opts in.
    }
  }

  return {
    supported,
    coords,
    updatedAt,
    status,
    error,
    hasFix,
    request,
    startWatch,
    stopWatch,
    clear,
    init,
  };
});
