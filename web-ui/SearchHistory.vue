<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api, errorText, type Site, type CatalogEntry } from "./api";
import HistoryList from "./HistoryList.vue";
import "./search-history.css";

interface Query {
  keyword: string;
  siteIds: string[] | null;
}
interface Entry extends Query {
  id: string;
  updatedAt: number;
}
const props = defineProps<{ sites: Site[]; catalog: CatalogEntry[] }>();
const emit = defineEmits<{ replay: [query: Query] }>();
const rows = ref<Entry[]>([]);
const limit = ref(20);
const loading = ref(false);
const error = ref("");
const names = computed(() => new Map([...props.catalog, ...props.sites].map((site) => [site.id, site.name])));
const available = computed(
  () => new Set(props.sites.filter((site) => !site.offline && site.allowSearch).map((site) => site.id)),
);
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const details = computed(() =>
  Object.fromEntries(
    rows.value.map((row) => {
      const eligible = row.siteIds?.filter((id) => available.value.has(id)) ?? null;
      const missing = (row.siteIds?.length ?? 0) - (eligible?.length ?? 0);
      const scope = row.siteIds ? row.siteIds.map((id) => names.value.get(id) ?? id).join("、") : "全部可搜索站点";
      return [
        row.id,
        {
          keyword: row.keyword,
          eligible,
          scope,
          missing,
          canReplay: eligible ? eligible.length > 0 : available.value.size > 0,
          date: date.format(row.updatedAt),
          iso: new Date(row.updatedAt).toISOString(),
        },
      ] as const;
    }),
  ),
);

const visible = computed(() => rows.value.slice(0, limit.value).map((row) => ({ id: row.id, title: row.keyword })));
async function load() {
  loading.value = true;
  error.value = "";
  try {
    rows.value = (await api<{ items: Entry[] }>("history/search")).items;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
function replay(id: string) {
  const row = details.value[id];
  if (row?.canReplay) emit("replay", { keyword: row.keyword, siteIds: row.eligible });
}
async function remove(ids: string[] | null) {
  await api("history/search/remove", ids === null ? { clear: true } : { ids });
  const removed = new Set(ids ?? []);
  rows.value = ids === null ? [] : rows.value.filter((row) => !removed.has(row.id));
}
</script>

<template>
  <div>
    <h1>搜索历史</h1>
    <p v-if="error" role="alert" class="error-message search-history-error">
      {{ error }}
      <v-btn variant="text" color="primary" size="small" :disabled="loading" @click="load">重新读取</v-btn>
    </p>
    <HistoryList
      :items="visible"
      :busy="loading"
      label="搜索历史"
      :remove="remove"
      :has-more="limit < rows.length"
      @more="limit += 20"
    >
      <template #row="{ id }">
        <div v-if="details[id]" class="search-history-row">
          <div class="search-history-copy">
            <button
              type="button"
              class="search-history-keyword"
              :disabled="!details[id].canReplay"
              :aria-label="'重新搜索 ' + details[id].keyword"
              @click="replay(id)"
            >
              {{ details[id].keyword }}<v-icon icon="mdi-magnify" size="16" aria-hidden="true" />
            </button>
            <p class="search-history-scope" :title="details[id].scope">{{ details[id].scope }}</p>
            <p v-if="details[id].missing" class="search-history-warning">
              {{ details[id].missing }} 个站点已不可搜索<span v-if="details[id].canReplay">，将在其余站点重搜</span>
            </p>
          </div>
          <time :datetime="details[id].iso">{{ details[id].date }}</time>
        </div>
      </template>
      <template #empty>
        <span v-if="!error">暂无搜索记录。</span>
      </template>
    </HistoryList>
  </div>
</template>
