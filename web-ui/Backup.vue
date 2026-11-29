<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "./api";
import "./settings.css";

interface SiteBackup {
  format: "pt-depiler-web-sites";
  version: 1;
  sites: { id: string; allowSearch: boolean; offline: boolean }[];
}
interface Summary {
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  needsCredentials: string[];
}
const emit = defineEmits<{ updated: [] }>();
const pending = ref("");
const backup = ref<SiteBackup | null>(null);
const preview = ref<Summary | null>(null);
const restored = ref(false);
const filename = ref("");
const error = ref("");
const exported = ref("");
const fileInput = ref<HTMLInputElement | null>(null);
const limit = 64 * 1024;

function hasKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function parseFile(text: string): SiteBackup {
  const data: unknown = JSON.parse(text);
  // Keep unsupported files, including older full extension backups, entirely in the browser.
  if (
    !hasKeys(data, ["format", "version", "sites"]) ||
    data.format !== "pt-depiler-web-sites" ||
    data.version !== 1 ||
    !Array.isArray(data.sites) ||
    data.sites.length > 512 ||
    !data.sites.every(
      (row) =>
        hasKeys(row, ["id", "allowSearch", "offline"]) &&
        typeof row.id === "string" &&
        /^[A-Za-z0-9_-]{1,100}$/.test(row.id) &&
        !Object.hasOwn(Object.prototype, row.id) &&
        row.id !== "prototype" &&
        typeof row.allowSearch === "boolean" &&
        typeof row.offline === "boolean",
    )
  ) {
    throw new Error("请选择 PT-Depiler Web 导出的版本 1 站点备份，文件仅可包含站点 ID 和开关。");
  }
  return { format: "pt-depiler-web-sites", version: 1, sites: data.sites };
}
async function download() {
  if (pending.value) return;
  pending.value = "download";
  error.value = exported.value = "";
  try {
    const data = await api<SiteBackup>("backup");
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement("a");
    a.href = url;
    a.download = "pt-depiler-sites-" + new Date().toISOString().slice(0, 10) + ".json";
    window.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    exported.value = "已生成 " + data.sites.length + " 个站点的备份。";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
  }
}
async function choose(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || pending.value) return;
  input.value = "";
  filename.value = file.name;
  restored.value = false;
  backup.value = preview.value = null;
  exported.value = error.value = "";
  pending.value = "preview";
  try {
    if (file.size > limit) throw new Error("备份文件最大为 64 KiB。");
    const data = parseFile(await file.text());
    preview.value = await api<Summary>("backup/preview", data);
    backup.value = data;
  } catch (e) {
    error.value = e instanceof SyntaxError ? "文件内容不是有效的 JSON。" : errorText(e);
  } finally {
    pending.value = "";
  }
}
async function restore() {
  if (!backup.value || !preview.value || pending.value) return;
  pending.value = "restore";
  error.value = "";
  try {
    preview.value = await api<Summary>("backup/restore", backup.value);
    restored.value = true;
    backup.value = null;
    emit("updated");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
  }
}
</script>

<template>
  <section class="settings-page" aria-labelledby="backup-title">
    <h1 id="backup-title">站点备份</h1>
    <div class="settings-layout">
      <section class="panel settings-panel">
        <header class="settings-panel-header"><h2>导出配置</h2></header>
        <div class="settings-form">
          <p>备份站点 ID、搜索开关和离线状态。Cookie、API 密钥、CookieCloud 密码及下载器凭据保存在原设备。</p>
          <v-btn color="primary" :loading="pending === 'download'" :disabled="!!pending" @click="download"
            >下载 JSON 备份</v-btn
          >
          <p v-if="exported" class="success-message" role="status">{{ exported }}</p>
        </div>
      </section>
      <section class="panel settings-panel">
        <header class="settings-panel-header"><h2>合并恢复</h2></header>
        <div class="settings-form">
          <p>选择备份文件预览。合并时会新增缺少的站点，更新已有站点的搜索和离线开关，保留本机其他站点和凭据。</p>
          <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="choose" />
          <v-btn variant="outlined" :disabled="!!pending" :loading="pending === 'preview'" @click="fileInput?.click()"
            >选择 JSON 备份</v-btn
          >
          <p v-if="filename" class="backup-filename">{{ filename }}</p>
          <div v-if="preview" role="status" class="backup-summary">
            <h3>{{ restored ? "恢复完成" : "恢复预览" }}</h3>
            <p>
              共 {{ preview.total }} 个站点，新增 {{ preview.added }} 个，更新 {{ preview.updated }} 个，设置相同
              {{ preview.unchanged }} 个。
            </p>
            <p v-if="preview.needsCredentials.length">
              {{ preview.needsCredentials.join("、") }} 缺少凭据。请到站点管理补填后启用搜索。
            </p>
          </div>
          <v-btn
            v-if="backup && preview && preview.total"
            color="primary"
            :loading="pending === 'restore'"
            :disabled="!!pending"
            @click="restore"
          >
            确认合并恢复
          </v-btn>
        </div>
      </section>
    </div>
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.settings-form {
  align-items: flex-start;
}
.backup-summary,
.backup-filename {
  overflow-wrap: anywhere;
}
.backup-summary h3 {
  margin: 0 0 0.4rem;
}
</style>
