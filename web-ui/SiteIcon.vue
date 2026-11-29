<script lang="ts">
// Only enumerate names at build time. Vite copies these files through publicDir.
const iconFiles = Object.keys(import.meta.glob("../public/icons/site/*.{png,ico,svg,jpg,webp}"));
const siteIcons = new Map(
  iconFiles.map((path) => {
    const file = path.slice(path.lastIndexOf("/") + 1);
    return [file.slice(0, file.lastIndexOf(".")), "/icons/site/" + encodeURIComponent(file)] as const;
  }),
);
</script>

<script setup lang="ts">
import { computed, ref } from "vue";
const props = withDefaults(defineProps<{ siteId: string; size?: number }>(), { size: 22 });
const icon = computed(() => siteIcons.get(props.siteId));
const failed = ref<string>();
</script>

<template>
  <span class="site-icon" aria-hidden="true">
    <img
      v-if="icon && failed !== icon"
      :src="icon"
      alt=""
      :width="size"
      :height="size"
      loading="lazy"
      @error="failed = icon"
    />
    <v-icon v-else icon="mdi-earth" :size="size" />
  </span>
</template>

<style scoped>
.site-icon {
  display: inline-grid;
  flex: 0 0 auto;
  place-items: center;
  vertical-align: middle;
}
.site-icon img {
  display: block;
  object-fit: contain;
}
</style>
