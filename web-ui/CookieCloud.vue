<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "./api";

const address = ref("");
const uuid = ref("");
const password = ref("");
const pending = ref<"" | "save" | "sync">("");
const error = ref("");
const success = ref("");
async function save() {
  if (pending.value || !address.value.trim() || !uuid.value.trim() || !password.value) return;
  pending.value = "save";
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
  <h1>CookieCloud</h1>
  <div class="columns">
    <section class="panel">
      <h2>同步站点 Cookie</h2>
      <p>使用已保存的连接，从 CookieCloud 拉取已配置站点的 Cookie。</p>
      <v-btn color="primary" :disabled="!!pending" :loading="pending === 'sync'" @click="sync">立即同步</v-btn>
    </section>
    <section class="panel">
      <h2>设置连接</h2>
      <form @submit.prevent="save">
        <v-text-field
          v-model="address"
          label="CookieCloud 服务地址"
          type="url"
          placeholder="https://cookies.example.com"
          variant="outlined"
          density="comfortable"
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
          :disabled="!!pending"
        />
        <v-btn
          type="submit"
          variant="outlined"
          :loading="pending === 'save'"
          :disabled="!!pending || !address.trim() || !uuid.trim() || !password"
          >保存连接</v-btn
        >
      </form>
    </section>
  </div>
  <p v-if="success" role="status" class="success-message">{{ success }}</p>
  <p v-if="error" role="alert" class="error-message">{{ error }}</p>
</template>
