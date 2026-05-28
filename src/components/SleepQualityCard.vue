<script setup lang="ts">
withDefaults(
  defineProps<{
    /** Heading shown above the value. */
    title?: string;
    /** Number (score) or pre-formatted string (e.g. "16:06"); null while empty. */
    value: number | string | null;
    /**
     * "score"    → render as a rounded number (default)
     * "datetime" → render the string value as-is (e.g. "16:06")
     */
    format?: "score" | "datetime";
    /** Tailwind text-colour class for the value; lets the parent tint by score. */
    valueClass?: string;
    /** Window-hour buttons to show under the value. Omit/empty → no buttons. */
    windowOptions?: readonly number[];
    /** Currently selected window (controlled). */
    windowHours?: number;
  }>(),
  {
    title: "",
    format: "score",
    valueClass: "text-accent",
    windowOptions: () => [],
    windowHours: undefined,
  },
);

defineEmits<{
  (e: "update:windowHours", hours: number): void;
}>();
</script>

<template>
  <section
    class="flex flex-col items-center gap-4 rounded-3xl border border-border bg-surface p-8"
  >
    <h2 v-if="title" class="text-sm font-semibold text-muted">{{ title }}</h2>

    <template v-if="value !== null">
      <div
        v-if="format === 'datetime'"
        class="text-5xl font-extrabold tabular-nums"
        :class="valueClass"
      >
        {{ value }}
      </div>
      <div v-else class="text-6xl font-extrabold tabular-nums" :class="valueClass">
        {{ typeof value === "number" ? Math.round(value) : value }}
      </div>
    </template>
    <div v-else class="text-4xl font-bold text-faint">—</div>

    <div v-if="windowOptions.length" class="flex flex-wrap justify-center gap-2">
      <button
        v-for="w in windowOptions"
        :key="w"
        type="button"
        class="rounded-full px-3 py-1 text-xs font-medium transition active:scale-95"
        :class="
          windowHours === w
            ? 'bg-accent text-white shadow shadow-accent/30'
            : 'border border-border text-muted hover:text-text'
        "
        @click="$emit('update:windowHours', w)"
      >
        {{ w }} ชม.
      </button>
    </div>
  </section>
</template>
