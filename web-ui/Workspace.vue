<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref } from "vue";
import { api, errorText, type CatalogEntry, type Site } from "./api";
import Search from "./Search.vue";
import Sites from "./Sites.vue";
import CookieCloud from "./CookieCloud.vue";
const UserData = defineAsyncComponent(() => import("./UserData.vue"));
const Downloaders = defineAsyncComponent(() => import("./Downloaders.vue"));
const Backup = defineAsyncComponent(() => import("./Backup.vue"));
const SearchHistory = defineAsyncComponent(() => import("./SearchHistory.vue"));
const DownloadHistory = defineAsyncComponent(() => import("./DownloadHistory.vue"));

defineProps<{ loggingOut: boolean; logoutError: string }>();
defineEmits<{ logout: [] }>();
const pages = [
  { title: "聚合搜索", icon: "mdi-magnify" },
  { title: "我的数据", icon: "mdi-chart-box-outline" },
  { title: "站点管理", icon: "mdi-earth" },
  { title: "下载器", icon: "mdi-download-network-outline" },
  { title: "搜索历史", icon: "mdi-history" },
  { title: "下载历史", icon: "mdi-tray-arrow-down" },
  { title: "CookieCloud", icon: "mdi-cloud-sync-outline" },
  { title: "备份恢复", icon: "mdi-backup-restore" },
] as const;
const current = ref<(typeof pages)[number]["title"]>("聚合搜索");
const replay = ref<{ keyword: string; siteIds: string[] | null } | null>(null);
function replaySearch(request: { keyword: string; siteIds: string[] | null }) {
  replay.value = request;
  current.value = "聚合搜索";
}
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
          v-for="(page, index) in pages"
          :key="page.title"
          type="button"
          :class="{ 'ptd-nav-secondary': index >= 3 }"
          :aria-current="current === page.title ? 'page' : undefined"
          @click="current = page.title"
        >
          <v-icon :icon="page.icon" size="21" aria-hidden="true" /><span>{{ page.title }}</span>
        </button>
        <v-menu location="top end" :offset="10">
          <template #activator="{ props }">
            <button
              type="button"
              class="ptd-nav-more"
              v-bind="props"
              :class="{ 'ptd-nav-current': pages.slice(3).some((page) => page.title === current) }"
            >
              <v-icon icon="mdi-dots-horizontal" size="21" aria-hidden="true" /><span>更多</span>
            </button>
          </template>
          <v-list density="comfortable" aria-label="更多功能">
            <v-list-item
              v-for="page in pages.slice(3)"
              :key="page.title"
              :title="page.title"
              :prepend-icon="page.icon"
              :active="current === page.title"
              color="primary"
              @click="current = page.title"
            />
          </v-list>
        </v-menu>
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
        <Search
          v-if="current === '聚合搜索'"
          :sites="sites"
          :replay="replay"
          @replayed="replay = null"
          @history="current = '搜索历史'"
          @configure="current = '站点管理'"
        />
        <Sites v-else-if="current === '站点管理'" :sites="sites" :catalog="catalog" @updated="refreshSites" />
        <UserData v-else-if="current === '我的数据'" :sites="sites" @configure="current = '站点管理'" />
        <Downloaders v-else-if="current === '下载器'" />
        <SearchHistory v-else-if="current === '搜索历史'" :sites="sites" :catalog="catalog" @replay="replaySearch" />
        <DownloadHistory v-else-if="current === '下载历史'" :sites="sites" :catalog="catalog" />
        <Backup v-else-if="current === '备份恢复'" @updated="refreshSites" />
        <CookieCloud v-else />
      </template>
    </main>
  </div>
</template>
