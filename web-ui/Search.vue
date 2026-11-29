<script setup lang="ts">
import { computed, ref } from "vue";
import { api, errorText, type Site } from "./api";

const props = defineProps<{ sites: Site[] }>();
defineEmits<{ configure: [] }>();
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
  }[];
  sites: { siteId: string; status: string; count: number }[];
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
</script>

<template>
  <h1>聚合搜索</h1>
  <section v-if="!available.length" class="panel">
    <h2>还没有可搜索的站点</h2>
    <p>添加站点并启用搜索后，即可同时查询多个站点。</p>
    <v-btn color="primary" @click="$emit('configure')">前往站点管理</v-btn>
  </section>
  <form v-else class="panel" @submit.prevent="search">
    <v-text-field
      v-model="keyword"
      variant="outlined"
      label="搜索关键词"
      autocomplete="off"
      required
      hide-details
      :disabled="busy"
    />
    <div class="search-actions">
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
      <v-btn type="submit" color="primary" :loading="busy" :disabled="busy || !keyword.trim()">搜索</v-btn>
    </div>
  </form>
  <p v-if="error" class="error-message" role="alert">{{ error }}</p>
  <p v-if="busy" class="notice" role="status">正在搜索「{{ query }}」…</p>
  <section v-if="found" class="panel results" aria-live="polite">
    <h2>
      「{{ query }}」的搜索结果 <span class="count">{{ found.results.length }} 条</span>
    </h2>
    <ul class="site-outcomes">
      <li v-for="s in found.sites" :key="s.siteId">
        {{ siteName(s.siteId) }} · {{ labels[s.status] || s.status
        }}<span v-if="s.status === 'success'">（{{ s.count }}）</span>
      </li>
    </ul>
    <div v-if="found.results.length" class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>标题</th>
            <th>站点</th>
            <th>大小</th>
            <th>做种</th>
            <th>下载中</th>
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
            <td>{{ siteName(item.siteId) }}</td>
            <td>{{ size(item.size) }}</td>
            <td>{{ item.seeders ?? "—" }}</td>
            <td>{{ item.leechers ?? "—" }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else>本次搜索没有返回条目。</p>
  </section>
</template>
