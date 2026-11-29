<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api, errorText, type Site } from "./api";
import SiteIcon from "./SiteIcon.vue";
import "./user-data.css";

const props = defineProps<{ sites: Site[] }>();
defineEmits<{ configure: [] }>();
const labels = {
  ok: "有数据",
  empty: "暂无数据",
  failed: "刷新失败",
  offline: "离线",
  unsupported: "不支持统计",
  disabled: "已停用统计",
  needLogin: "需要登录",
  needInput: "缺少凭据",
  blocked: "访问受限",
  skipped: "已跳过",
} as const;
type DataState = keyof typeof labels;
interface DataRow {
  siteId: string;
  status: DataState;
  uploaded: number | null;
  downloaded: number | null;
  ratio: number | null;
  seeding: number | null;
  updatedAt: number | null;
}
const rows = ref<DataRow[]>([]);
const pending = ref<string | null>("load");
const error = ref("");
const notice = ref("");
const siteNames = computed(() => new Map(props.sites.map((site) => [site.id, site.name])));
const inactive = new Set<DataState>(["offline", "disabled", "unsupported"]);
const canRefresh = computed(() => rows.value.some((row) => !inactive.has(row.status)));
const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" });
function bytes(value: number | null) {
  if (value === null) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];
  const unit = value < 1 ? 0 : Math.min(units.length - 1, Math.floor(Math.log2(value) / 10));
  return number.format(value / 1024 ** unit) + " " + units[unit];
}
function ratio(value: number | null) {
  if (value === null) return "—";
  return value === -1 ? "∞" : number.format(value);
}

async function load() {
  pending.value = "load";
  error.value = "";
  try {
    rows.value = (await api<{ sites: DataRow[] }>("user-data")).sites;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = null;
  }
}
onMounted(load);

async function refresh(siteId?: string) {
  if (pending.value) return;
  pending.value = siteId || "all";
  notice.value = "";
  error.value = "";
  try {
    const result = await api<{ sites: DataRow[] }>("user-data/refresh", siteId ? { siteId } : {});
    if (siteId) {
      const updated = result.sites.find((row) => row.siteId === siteId);
      if (updated) rows.value = rows.value.map((row) => (row.siteId === siteId ? updated : row));
      notice.value =
        (siteNames.value.get(siteId) ?? siteId) + " · " + (updated ? labels[updated.status] : "未返回统计");
    } else {
      rows.value = result.sites;
      const attempted = rows.value.filter((row) => !inactive.has(row.status));
      notice.value =
        "刷新完成，" +
        attempted.filter((row) => row.status === "ok").length +
        " / " +
        attempted.length +
        " 个站点返回统计。";
    }
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = null;
  }
}
</script>

<template>
  <div class="user-data">
    <header class="user-data-header">
      <h1>我的数据</h1>
      <v-btn
        color="primary"
        variant="flat"
        prepend-icon="mdi-refresh"
        :disabled="!!pending || !canRefresh"
        :loading="pending === 'all'"
        @click="refresh()"
        >刷新全部</v-btn
      >
    </header>
    <p v-if="error" class="error-message" role="alert">
      {{ error }}
      <button class="user-data-retry" type="button" :disabled="!!pending" @click="load">重新读取</button>
    </p>
    <p v-if="notice" class="user-data-notice" role="status">{{ notice }}</p>
    <section class="panel user-data-panel" aria-label="站点统计" :aria-busy="!!pending">
      <p v-if="pending === 'load'" role="status">正在读取站点统计…</p>
      <template v-else-if="!rows.length && !error">
        <h2>尚未添加站点</h2>
        <v-btn color="primary" variant="tonal" @click="$emit('configure')">前往站点管理</v-btn>
      </template>
      <table v-else-if="rows.length" class="user-data-table">
        <thead>
          <tr>
            <th scope="col">站点</th>
            <th scope="col">上传</th>
            <th scope="col">下载</th>
            <th scope="col">分享率</th>
            <th scope="col">做种数</th>
            <th scope="col">数据更新时间</th>
            <th scope="col"><span class="user-data-sr">操作</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.siteId">
            <th scope="row">
              <div class="user-data-site">
                <SiteIcon :site-id="row.siteId" /><span>{{ siteNames.get(row.siteId) ?? row.siteId }}</span>
              </div>
              <span
                class="user-data-state"
                :class="{ attention: ['failed', 'needLogin', 'blocked', 'needInput'].includes(row.status) }"
                >{{ labels[row.status] }}</span
              >
            </th>
            <td data-label="上传">{{ bytes(row.uploaded) }}</td>
            <td data-label="下载">{{ bytes(row.downloaded) }}</td>
            <td data-label="分享率">{{ ratio(row.ratio) }}</td>
            <td data-label="做种数">{{ row.seeding === null ? "—" : number.format(row.seeding) }}</td>
            <td data-label="数据更新时间" class="user-data-time">
              <time v-if="row.updatedAt" :datetime="new Date(row.updatedAt).toISOString()">{{
                date.format(row.updatedAt)
              }}</time><span v-else>—</span>
            </td>
            <td class="user-data-action">
              <v-btn
                icon="mdi-refresh"
                variant="text"
                size="small"
                color="primary"
                :aria-label="'刷新 ' + (siteNames.get(row.siteId) ?? row.siteId)"
                :title="'刷新 ' + (siteNames.get(row.siteId) ?? row.siteId)"
                :disabled="!!pending || inactive.has(row.status)"
                :loading="pending === row.siteId"
                @click="refresh(row.siteId)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>
