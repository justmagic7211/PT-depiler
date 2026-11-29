<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "./api";
import "./downloaders.css";

const props = defineProps<{ siteId: string; handle?: string }>();
const open = ref(false);
const clients = ref<{ id: string; name: string; enabled: boolean; excludedSites?: string[] }[]>([]);
const target = ref("");
const busy = ref(false);
const error = ref("");
const success = ref("");
async function choose() {
  if (!props.handle || busy.value) return;
  open.value = busy.value = true;
  error.value = success.value = target.value = "";
  clients.value = [];
  try {
    clients.value = (await api<typeof clients.value>("downloaders")).filter(
      (d) => d.enabled && !d.excludedSites?.includes(props.siteId),
    );
    target.value = clients.value[0]?.id ?? "";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function send() {
  if (!target.value || busy.value || !props.handle) return;
  busy.value = true;
  error.value = success.value = "";
  try {
    const result = await api<{ duplicate: boolean; historySaved?: boolean }>("downloaders/send", {
      siteId: props.siteId,
      handle: props.handle,
      downloaderId: target.value,
    });
    success.value = result.duplicate ? "该种子已在下载器中。" : "种子已发送到下载器。";
    if (result.historySaved === false) success.value += "下载历史暂未更新。";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <v-btn v-if="handle" variant="text" color="var(--accent)" size="small" @click="choose">发送到下载器</v-btn>
  <v-dialog v-model="open" :persistent="busy" max-width="410" aria-label="发送到下载器">
    <section class="panel send-torrent-dialog">
      <h2>发送到下载器</h2>
      <v-select
        v-if="clients.length"
        v-model="target"
        label="目标下载器"
        :items="clients"
        item-title="name"
        item-value="id"
        variant="outlined"
        density="comfortable"
        hide-details
        :disabled="busy || !!success"
      />
      <p v-else-if="!busy && !error" class="settings-help">
        此站点没有可用的下载器，请检查客户端是否已启用并允许该站点。
      </p>
      <p v-if="error" role="alert" class="error-message">{{ error }}</p>
      <p v-if="success" role="status" class="success-message">{{ success }}</p>
      <div class="send-actions">
        <v-btn variant="text" :disabled="busy" @click="open = false">关闭</v-btn>
        <v-btn v-if="!success" color="var(--accent)" :loading="busy" :disabled="busy || !target" @click="send"
          >发送种子</v-btn
        >
      </div>
    </section>
  </v-dialog>
</template>
