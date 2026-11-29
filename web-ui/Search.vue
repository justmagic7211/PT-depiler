<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api, errorText, type Site } from "./api";
import SiteIcon from "./SiteIcon.vue";
import SendTorrent from "./SendTorrent.vue";

const props = defineProps<{ sites: Site[]; replay?: { keyword: string; siteIds: string[] | null } | null }>();
const emit = defineEmits<{ configure: []; history: []; replayed: [] }>();
const available = computed(() => props.sites.filter((site) => site.allowSearch && !site.offline));
const keyword = ref("");
const chosen = ref<string[]>([]);
const busy = ref(false);
const error = ref("");
interface SearchResponse {
  results: {
    siteId: string;
    id: string | number;
    title: string;
    size?: number;
    seeders?: number;
    leechers?: number;
    detailUrl?: string;
    downloadHandle?: string;
  }[];
  sites: { siteId: string; status: string; count: number; truncated?: boolean }[];
}
const found = ref<SearchResponse | null>(null);
const query = ref("");
const labels: Record<string, string> = {
  success: "完成",
  noResults: "无结果",
  noUserInput: "缺少站点凭据",
  needLogin: "需要登录",
  CFBlocked: "站点请求受限",
  parseError: "解析失败",
  passParse: "已跳过",
  unknownError: "搜索失败",
  bridgeError: "扩展连接失败",
  waiting: "等待搜索",
  working: "搜索中",
};
function siteName(id: string) {
  return props.sites.find((site) => site.id === id)?.name || id;
}
function size(bytes: unknown) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const unit = bytes < 1 ? 0 : Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10));
  return (bytes / 1024 ** unit).toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + " " + units[unit];
}
function detail(url?: string) {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch {
    /* Result has no usable detail URL. */
  }
  return undefined;
}
async function search() {
  if (busy.value || !keyword.value.trim() || !available.value.length) return;
  busy.value = true;
  error.value = "";
  found.value = null;
  query.value = keyword.value.trim();
  try {
    const siteIds = chosen.value.length ? chosen.value : undefined;
    found.value = await api<SearchResponse>("search", { keyword: query.value, siteIds });
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  const prior = props.replay;
  if (!prior) return;
  emit("replayed");
  keyword.value = prior.keyword;
  const eligible = new Set(available.value.map((site) => site.id));
  chosen.value = prior.siteIds?.filter((id) => eligible.has(id)) ?? [];
  if (prior.siteIds !== null && !chosen.value.length) {
    error.value = "原来选择的站点均不可搜索，请重新选择站点。";
    return;
  }
  void search();
});
</script>

<template>
  <header class="search-page-title">
    <h1>聚合搜索</h1>
    <v-btn variant="text" size="small" prepend-icon="mdi-history" @click="$emit('history')">搜索历史</v-btn>
  </header>
  <div class="search-grid">
    <section v-if="!available.length" class="panel search-card search-empty">
      <v-icon class="search-empty-icon" aria-hidden="true">mdi-magnify</v-icon>
      <h2>还没有可搜索的站点</h2>
      <p>在站点管理中添加站点并启用聚合搜索。</p>
      <v-btn color="primary" @click="$emit('configure')">前往站点管理</v-btn>
    </section>
    <form v-else class="panel search-card" @submit.prevent="search">
      <h2>搜索种子</h2>
      <div class="keyword-row">
        <v-text-field
          v-model="keyword"
          variant="outlined"
          label="搜索关键词"
          prepend-inner-icon="mdi-magnify"
          autocomplete="off"
          required
          hide-details
          :disabled="busy"
        />
        <v-btn type="submit" color="primary" size="large" :loading="busy" :disabled="busy || !keyword.trim()"
          >搜索</v-btn
        >
      </div>
      <v-select
        v-model="chosen"
        :items="available"
        item-title="name"
        item-value="id"
        label="搜索范围"
        placeholder="全部可搜索站点"
        persistent-placeholder
        multiple
        clearable
        variant="outlined"
        density="compact"
        hide-details
        :disabled="busy"
      />
    </form>
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    <p v-if="busy" class="notice" role="status">正在搜索「{{ query }}」…</p>
    <section v-if="found" class="panel search-results" aria-live="polite">
      <h2>
        「{{ query }}」的搜索结果 <span class="count">{{ found.results.length }} 条</span>
      </h2>
      <ul class="site-outcomes">
        <li
          v-for="s in found.sites"
          :key="s.siteId"
          :class="{ ok: s.status === 'success', issue: !['success', 'noResults', 'passParse'].includes(s.status) }"
        >
          {{ siteName(s.siteId) }} · {{ labels[s.status] || s.status
          }}<span v-if="s.truncated">（显示前 {{ s.count }} 条）</span
          ><span v-else-if="s.status === 'success'">（{{ s.count }}）</span>
        </li>
      </ul>
      <div v-if="found.results.length" class="search-table-wrap">
        <table>
          <thead>
            <tr>
              <th>标题</th>
              <th>站点</th>
              <th>大小</th>
              <th>做种</th>
              <th>下载中</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, i) in found.results" :key="item.siteId + ':' + item.id + ':' + i">
              <td>
                <a
                  v-if="detail(item.detailUrl)"
                  :href="detail(item.detailUrl)"
                  target="_blank"
                  rel="noopener noreferrer"
                  >{{ item.title }}</a
                >
                <span v-else>{{ item.title }}</span>
              </td>
              <td data-label="站点">{{ siteName(item.siteId) }}</td>
              <td data-label="大小">{{ size(item.size) }}</td>
              <td data-label="做种" class="seeders">{{ item.seeders ?? "—" }}</td>
              <td data-label="下载中">{{ item.leechers ?? "—" }}</td>
              <td class="send-cell">
                <SendTorrent v-if="item.downloadHandle" :site-id="item.siteId" :handle="item.downloadHandle" />
                <span v-else aria-label="此条目无法发送">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else>本次搜索没有返回条目。</p>
    </section>
    <aside class="panel search-status" aria-label="站点状态">
      <div class="search-status-heading">
        <h2>站点状态</h2>
        <span class="site-total">{{ available.length }} / {{ sites.length }} 可搜索</span>
      </div>
      <ul v-if="sites.length" class="status-list">
        <li v-for="site in sites" :key="site.id">
          <span class="status-site-name"><SiteIcon :site-id="site.id" :size="22" />{{ site.name }}</span>
          <span class="search-state" :class="{ enabled: site.allowSearch && !site.offline }">
            {{ site.offline ? "离线" : site.allowSearch ? "可搜索" : "暂停" }}
          </span>
        </li>
      </ul>
      <p v-else>尚未配置站点</p>
    </aside>
  </div>
</template>
