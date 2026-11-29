<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { errorText } from "./api";
import "./history.css";

const props = defineProps<{
  items: { id: string; title: string }[];
  busy: boolean;
  label: string;
  hasMore?: boolean;
  remove: (ids: string[] | null) => Promise<void>;
}>();
defineEmits<{ more: [] }>();
defineSlots<{ row(props: { id: string }): unknown; empty?(): unknown }>();

const selected = ref<string[]>([]);
const dialog = ref(false);
const saving = ref(false);
const target = ref<string[] | null>([]);
const error = ref("");
const status = ref("");
const allLoaded = computed(() => props.items.length > 0 && selected.value.length === props.items.length);
watch(
  () => props.items.map((item) => item.id),
  (ids) => {
    const current = new Set(ids);
    selected.value = selected.value.filter((id) => current.has(id));
  },
);
function confirmRemoval(ids: string[] | null) {
  target.value = ids === null ? null : [...ids];
  error.value = status.value = "";
  dialog.value = true;
}
const targetName = computed(() => {
  const ids = target.value;
  if (!ids) return "全部" + props.label;
  if (ids.length !== 1) return "选中的 " + ids.length + " 条记录";
  return "「" + (props.items.find((item) => item.id === ids[0])?.title || "这条记录") + "」";
});
async function applyRemoval() {
  if (saving.value || props.busy || !dialog.value) return;
  saving.value = true;
  error.value = "";
  try {
    await props.remove(target.value);
    status.value = target.value ? "已删除选中的记录。" : "已清空" + props.label + "。";
    dialog.value = false;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="panel history-list" :aria-label="label" :aria-busy="busy">
    <div v-if="items.length" class="history-toolbar">
      <label class="history-check">
        <input
          type="checkbox"
          :checked="allLoaded"
          :indeterminate="!!selected.length && !allLoaded"
          :disabled="busy || saving"
          @change="selected = allLoaded ? [] : items.map((item) => item.id)"
        />
        {{ hasMore ? "全选已加载" : "全选" }}
      </label>
      <span v-if="selected.length" class="history-selected">已选 {{ selected.length }} 条</span>
      <v-btn
        v-if="selected.length"
        variant="text"
        size="small"
        :disabled="busy || saving"
        @click="confirmRemoval(selected)"
        >删除所选</v-btn
      >
      <v-btn class="history-clear" variant="text" size="small" :disabled="busy || saving" @click="confirmRemoval(null)"
        >清空历史</v-btn
      >
    </div>
    <ul v-if="items.length" class="history-rows">
      <li v-for="item in items" :key="item.id">
        <input
          v-model="selected"
          type="checkbox"
          :value="item.id"
          :aria-label="'选择 ' + item.title"
          :disabled="busy || saving"
        />
        <div class="history-row-content"><slot name="row" :id="item.id" /></div>
        <button
          class="history-delete"
          type="button"
          :aria-label="'删除 ' + item.title"
          title="删除记录"
          :disabled="busy || saving"
          @click="confirmRemoval([item.id])"
        >
          <v-icon icon="mdi-delete-outline" size="19" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <p v-else-if="!busy" class="history-empty">
      <slot name="empty">暂无{{ label }}。</slot>
    </p>
    <p v-if="busy" class="history-message" role="status">正在读取{{ label }}…</p>
    <v-btn v-if="hasMore" variant="text" :disabled="busy || saving" @click="$emit('more')">加载更多</v-btn>
    <p v-if="status" class="success-message" role="status">{{ status }}</p>
    <v-dialog v-model="dialog" :persistent="saving" max-width="420" :aria-label="'确认删除' + label">
      <section class="panel history-dialog">
        <h2>{{ target === null ? "清空" + label : "删除记录" }}</h2>
        <p>确定{{ target === null ? "清空" : "删除" }}{{ targetName }}？此操作无法撤销。</p>
        <p v-if="label === '下载历史'">下载器里的任务和文件会保留。</p>
        <p v-if="error" class="error-message" role="alert">{{ error }}</p>
        <div class="history-dialog-actions">
          <v-btn variant="text" :disabled="saving" @click="dialog = false">取消</v-btn>
          <v-btn color="error" :loading="saving" :disabled="busy" @click="applyRemoval">{{
            target === null ? "确认清空" : "确认删除"
          }}</v-btn>
        </div>
      </section>
    </v-dialog>
  </section>
</template>
