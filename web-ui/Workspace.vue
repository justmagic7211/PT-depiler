<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api, errorText, type CatalogEntry, type Site } from "./api";
import Search from "./Search.vue";
import Sites from "./Sites.vue";
import CookieCloud from "./CookieCloud.vue";

defineProps<{ loggingOut: boolean; logoutError: string }>();
defineEmits<{ logout: [] }>();
const pages = [
  { title: "聚合搜索", icon: "mdi-magnify" },
  { title: "站点管理", icon: "mdi-earth" },
  { title: "CookieCloud", icon: "mdi-cloud-sync-outline" },
] as const;
const current = ref<(typeof pages)[number]["title"]>("聚合搜索");
const sites = ref<Site[]>([]);
const catalog = ref<CatalogEntry[]>([]);
const connected = ref(false);
const busy = ref(false);
const message = ref("");
const error = ref("");

async function refresh() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const status = await api<{ connected: boolean; message: string }>("status");
    connected.value = status.connected;
    message.value = status.message;
    if (!connected.value) return;
    [sites.value, catalog.value] = await Promise.all([api<Site[]>("sites"), api<CatalogEntry[]>("catalog")]);
  } catch (e) {
    connected.value = false;
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
onMounted(refresh);
async function refreshSites() {
  try {
    sites.value = await api<Site[]>("sites");
  } catch (e) {
    connected.value = false;
    error.value = errorText(e);
  }
}
</script>

<template>
  <div class="ptd-shell">
    <aside class="ptd-sidebar" aria-label="工作台导航">
      <div class="ptd-wordmark">
        <span class="ptd-logo"><img src="/icons/logo/64.png" width="32" height="32" alt="" /></span>PT-Depiler
      </div>
      <nav class="ptd-nav" aria-label="主导航">
        <button
          v-for="page in pages"
          :key="page.title"
          type="button"
          :aria-current="current === page.title ? 'page' : undefined"
          @click="current = page.title"
        >
          <v-icon :icon="page.icon" size="21" aria-hidden="true" /><span>{{ page.title }}</span>
        </button>
      </nav>
      <div class="ptd-connection">
        <span class="ptd-light" aria-hidden="true" :class="{ online: connected && !busy }"></span>
        <span role="status">{{ busy ? "正在连接" : connected ? "扩展已连接" : "扩展未连接" }}</span>
        <button title="刷新" aria-label="刷新" type="button" class="ptd-icon-btn" :disabled="busy" @click="refresh">
          <v-icon icon="mdi-refresh" aria-hidden="true" size="19" />
        </button>
      </div>
      <button
        type="button"
        class="ptd-logout"
        title="退出登录"
        aria-label="退出登录"
        :disabled="loggingOut"
        @click="$emit('logout')"
      >
        <v-icon icon="mdi-logout" aria-hidden="true" size="19" /><span>退出登录</span>
      </button>
    </aside>
    <main class="ptd-content">
      <p v-if="logoutError" class="error-message" role="alert">{{ logoutError }}</p>
      <section v-if="!connected && !busy" class="panel warning" role="alert">
        <h2>无法连接浏览器扩展</h2>
        <p>{{ error || message || "请确认后台浏览器和原生通信桥已启动，然后刷新。" }}</p>
      </section>
      <div v-if="busy" role="status" class="panel">正在读取站点…</div>
      <template v-else-if="connected">
        <Search v-if="current === '聚合搜索'" :sites="sites" @configure="current = '站点管理'" />
        <Sites v-else-if="current === '站点管理'" :sites="sites" :catalog="catalog" @updated="refreshSites" />
        <CookieCloud v-else />
      </template>
    </main>
  </div>
</template>
