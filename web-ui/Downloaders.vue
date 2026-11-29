<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api, errorText } from "./api";
import "./settings.css";
import "./downloaders.css";

type ClientType = "qBittorrent" | "Transmission";
interface Client {
  id: string;
  type: ClientType;
  name: string;
  address: string;
  enabled: boolean;
  autoStart: boolean;
  hasUsername: boolean;
  hasPassword: boolean;
}
const clients = ref<Client[]>([]);
const selected = ref<Client>();
const type = ref<ClientType>("qBittorrent");
const name = ref("");
const address = ref("");
const username = ref("");
const password = ref("");
const enabled = ref(true);
const autoStart = ref(true);
const clear = ref(false);
const busy = ref(false);
const error = ref("");
const success = ref("");

function edit(client?: Client) {
  selected.value = client;
  type.value = client?.type ?? "qBittorrent";
  name.value = client?.name ?? "";
  address.value = client?.address ?? "";
  enabled.value = client?.enabled ?? true;
  autoStart.value = client?.autoStart ?? true;
  username.value = password.value = error.value = success.value = "";
  clear.value = false;
}
async function refresh() {
  clients.value = await api<Client[]>("downloaders");
}
onMounted(async () => {
  busy.value = true;
  try {
    await refresh();
    edit(clients.value[0]);
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
});
async function save() {
  if (busy.value) return;
  busy.value = true;
  error.value = success.value = "";
  try {
    const result = await api<{ id: string }>("downloaders", {
      ...(selected.value ? { id: selected.value.id } : {}),
      type: type.value,
      name: name.value.trim(),
      address: address.value.trim(),
      enabled: enabled.value,
      autoStart: autoStart.value,
      ...(username.value ? { username: username.value } : {}),
      ...(password.value ? { password: password.value } : {}),
      ...(clear.value ? { clearCredentials: true } : {}),
    });
    username.value = password.value = "";
    await refresh();
    edit(clients.value.find((c) => c.id === result.id));
    success.value = "下载器配置已保存。";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="settings-page" aria-label="下载器">
    <h1>下载器</h1>
    <div class="downloader-grid">
      <section class="panel settings-panel">
        <div class="downloader-heading">
          <h2>已配置下载器</h2>
          <v-btn variant="text" size="small" color="var(--accent)" :disabled="busy" @click="edit()">新增下载器</v-btn>
        </div>
        <p v-if="!clients.length" class="settings-help">尚未添加下载器。</p>
        <button
          v-for="client in clients"
          :key="client.id"
          type="button"
          class="downloader-option"
          :aria-pressed="selected?.id === client.id"
          :disabled="busy"
          @click="edit(client)"
        >
          <span
            ><strong>{{ client.name }}</strong
            ><small>{{ client.type }}</small></span
          >
          <span>{{ client.enabled ? "启用" : "停用" }}</span>
        </button>
      </section>
      <section class="panel settings-panel">
        <h2>{{ selected ? "编辑下载器" : "添加下载器" }}</h2>
        <form class="settings-form downloader-form" @submit.prevent="save">
          <v-select
            v-model="type"
            label="客户端类型"
            :items="['qBittorrent', 'Transmission']"
            variant="outlined"
            density="comfortable"
            hide-details
            :disabled="busy"
          />
          <v-text-field
            v-model="name"
            label="名称"
            maxlength="80"
            required
            variant="outlined"
            density="comfortable"
            hide-details
            :disabled="busy"
          />
          <v-text-field
            v-model="address"
            type="url"
            label="服务地址"
            required
            :placeholder="
              type === 'qBittorrent' ? 'http://192.168.1.10:8080' : 'http://192.168.1.10:9091/transmission/rpc'
            "
            hint="填写 Web 服务能访问的地址。容器内的 localhost 指向容器自身。"
            persistent-hint
            variant="outlined"
            density="comfortable"
            :disabled="busy"
          />
          <v-text-field
            v-model="username"
            label="用户名"
            type="password"
            autocomplete="new-password"
            maxlength="256"
            variant="outlined"
            density="comfortable"
            :hint="selected?.hasUsername && !clear ? '已保存，留空沿用。' : ''"
            persistent-hint
            :disabled="busy"
          />
          <v-text-field
            v-model="password"
            label="密码或 API 密钥"
            type="password"
            autocomplete="new-password"
            maxlength="1024"
            variant="outlined"
            density="comfortable"
            :hint="
              selected?.hasPassword && !clear
                ? '已保存，留空沿用。'
                : type === 'qBittorrent'
                  ? '使用 qBittorrent API 密钥时，用户名留空。'
                  : ''
            "
            persistent-hint
            :disabled="busy"
          />
          <v-checkbox
            v-if="selected?.hasPassword || selected?.hasUsername"
            v-model="clear"
            label="清除原凭据，仅使用本次填写的值"
            density="compact"
            hide-details
            :disabled="busy"
          />
          <v-checkbox v-model="enabled" label="启用此下载器" density="compact" hide-details :disabled="busy" />
          <v-checkbox
            v-model="autoStart"
            label="添加种子后自动开始下载"
            density="compact"
            hide-details
            :disabled="busy"
          />
          <div>
            <v-btn
              type="submit"
              color="var(--accent)"
              :loading="busy"
              :disabled="busy || !name.trim() || !address.trim()"
              >保存下载器</v-btn
            >
          </div>
        </form>
        <p v-if="error" class="error-message" role="alert">{{ error }}</p>
        <p v-if="success" class="success-message" role="status">{{ success }}</p>
      </section>
    </div>
  </section>
</template>
