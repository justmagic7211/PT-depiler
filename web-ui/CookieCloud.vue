<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "./api";

const address = ref("");
const uuid = ref("");
const password = ref("");
const pending = ref<"" | "save" | "sync">("");
const error = ref("");
const success = ref("");
const feedback = ref<"save" | "sync">("save");
async function save() {
  if (pending.value || !address.value.trim() || !uuid.value.trim() || !password.value) return;
  pending.value = "save";
  feedback.value = "save";
  error.value = success.value = "";
  try {
    await api("cookiecloud", { address: address.value.trim(), uuid: uuid.value.trim(), password: password.value });
    success.value = "连接设置已保存，可立即同步。";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    password.value = "";
    pending.value = "";
  }
}
async function sync() {
  if (pending.value) return;
  pending.value = "sync";
  feedback.value = "sync";
  error.value = success.value = "";
  try {
    const { count } = await api<{ count: number }>("cookiecloud/sync", {});
    success.value = "同步完成，已导入 " + count + " 个 Cookie。";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
  }
}
</script>

<template>
  <section class="settings-page" aria-labelledby="cloud-title">
    <h1 id="cloud-title">CookieCloud</h1>
    <div class="settings-layout cloud-layout">
      <section class="panel settings-panel" aria-labelledby="cloud-connection-title">
        <header class="settings-panel-header">
          <h2 id="cloud-connection-title"><v-icon icon="mdi-lan-connect" size="20" aria-hidden="true" />设置连接</h2>
        </header>
        <form class="settings-form cloud-form" @submit.prevent="save">
          <v-text-field
            v-model="address"
            label="CookieCloud 服务地址"
            type="url"
            placeholder="https://cookies.example.com"
            variant="outlined"
            density="comfortable"
            hide-details
            required
            :disabled="!!pending"
          />
          <v-text-field
            v-model="uuid"
            label="UUID"
            autocomplete="off"
            spellcheck="false"
            variant="outlined"
            density="comfortable"
            hide-details
            required
            :disabled="!!pending"
          />
          <v-text-field
            v-model="password"
            label="CookieCloud 加密密码"
            type="password"
            autocomplete="new-password"
            variant="outlined"
            density="comfortable"
            required
            hint="用于解密同步数据。保存后不显示密码。"
            persistent-hint
            :disabled="!!pending"
          />
          <div class="settings-actions">
            <v-btn
              type="submit"
              variant="flat"
              color="var(--accent)"
              prepend-icon="mdi-content-save-outline"
              :loading="pending === 'save'"
              :disabled="!!pending || !address.trim() || !uuid.trim() || !password"
              >保存连接</v-btn
            >
          </div>
          <template v-if="feedback === 'save'">
            <p v-if="success" role="status" class="success-message">{{ success }}</p>
            <p v-if="error" role="alert" class="error-message">{{ error }}</p>
          </template>
        </form>
      </section>
      <section class="panel settings-panel sync-panel" aria-labelledby="cloud-sync-title">
        <div class="sync-glyph"><v-icon icon="mdi-cloud-sync-outline" size="27" aria-hidden="true" /></div>
        <h2 id="cloud-sync-title">同步站点 Cookie</h2>
        <p class="settings-help">使用已保存的连接，从 CookieCloud 拉取已配置站点的 Cookie。</p>
        <v-btn
          variant="outlined"
          color="var(--accent)"
          prepend-icon="mdi-sync"
          :disabled="!!pending"
          :loading="pending === 'sync'"
          @click="sync"
          >立即同步</v-btn
        >
        <template v-if="feedback === 'sync'">
          <p v-if="success" role="status" class="success-message">{{ success }}</p>
          <p v-if="error" role="alert" class="error-message">{{ error }}</p>
        </template>
      </section>
    </div>
  </section>
</template>
