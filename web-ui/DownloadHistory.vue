<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api, errorText, type CatalogEntry, type Site } from "./api";
import HistoryList from "./HistoryList.vue";
import "./download-history.css";

interface Entry {
  id: string;
  time: number;
  title: string;
  siteId: string;
  downloaderId: string;
  downloaderName: string;
  status: "pending" | "downloading" | "completed" | "failed" | "sent" | "duplicate" | "unknown";
}
interface Page {
  items: Entry[];
  enabled: boolean;
  next: { id: string; time: number } | null;
}
const props = defineProps<{ sites?: Site[]; catalog?: CatalogEntry[] }>();
const names = computed(
  () => new Map([...(props.catalog ?? []), ...(props.sites ?? [])].map(({ id, name }) => [id, name])),
);
const rows = ref<Entry[]>([]);
const details = computed(() =>
  Object.fromEntries(
    rows.value.map((row) => [
      row.id,
      {
        ...row,
        when: date.format(row.time),
        iso: new Date(row.time).toISOString(),
        siteName: names.value.get(row.siteId) ?? (row.siteId || "未知站点"),
        client: row.downloaderName || (row.downloaderId === "local" ? "本地下载" : row.downloaderId || "未知下载器"),
      },
    ]),
  ),
);
const next = ref<Page["next"]>(null);
const enabled = ref(true);
const loaded = ref(false);
const busy = ref(false);
const error = ref("");
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" });
const labels = {
  pending: "等待中",
  downloading: "下载中",
  completed: "已完成",
  sent: "已发送",
  duplicate: "客户端已存在",
  failed: "失败",
  unknown: "结果未确认",
};

async function load(more = false) {
  if (busy.value || (more && !next.value)) return;
  busy.value = true;
  error.value = "";
  try {
    const page = more
      ? await api<Page>("history/download/page", { cursor: next.value! })
      : await api<Page>("history/download");
    rows.value = more ? [...rows.value, ...page.items] : page.items;
    next.value = page.next;
    enabled.value = page.enabled;
    loaded.value = true;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function setting(value: boolean | null) {
  if (busy.value || typeof value !== "boolean") return;
  busy.value = true;
  error.value = "";
  try {
    enabled.value = (await api<{ enabled: boolean }>("history/download/setting", { enabled: value })).enabled;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function remove(ids: string[] | null) {
  busy.value = true;
  try {
    if (ids === null) {
      await api("history/download/remove", { all: true });
      rows.value = [];
      next.value = null;
      return;
    }
    // Apply successful batches immediately if a later request fails.
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      await api("history/download/remove", { ids: batch });
      const removed = new Set(batch);
      rows.value = rows.value.filter((row) => !removed.has(row.id));
    }
  } finally {
    busy.value = false;
  }
}
onMounted(() => load());
</script>

<template>
  <section class="download-history-page" aria-labelledby="download-history-heading">
    <div class="download-history-heading">
      <h1 id="download-history-heading">下载历史</h1>
      <v-btn variant="text" size="small" :disabled="busy" @click="load()">刷新</v-btn>
    </div>
    <v-switch
      :model-value="enabled"
      label="保存下载历史"
      color="primary"
      hide-details
      density="compact"
      :disabled="!loaded || busy"
      @update:model-value="setting"
    />
    <p v-if="error" role="alert" class="error-message">{{ error }}</p>
    <HistoryList :items="rows" :busy="busy" label="下载历史" :has-more="!!next" :remove="remove" @more="load(true)">
      <template #row="{ id }">
        <div v-if="details[id]" class="download-history-row">
          <div>
            <strong>{{ details[id].title }}</strong>
            <div class="download-history-details">
              <time :datetime="details[id].iso">{{ details[id].when }}</time>
              <span>{{ details[id].siteName }}</span>
              <span>{{ details[id].client }}</span>
            </div>
          </div>
          <span class="download-history-result" :data-state="details[id].status">{{ labels[details[id].status] }}</span>
        </div>
      </template>
      <template #empty>{{ loaded ? "暂无下载记录。" : "尚未读取下载记录。" }}</template>
    </HistoryList>
  </section>
</template>
