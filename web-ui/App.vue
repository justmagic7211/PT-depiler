<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api, authenticated, errorText, setSession, type Session } from "./api";
import Workspace from "./Workspace.vue";
import "./shell.css";

const loading = ref(true);
const busy = ref(false);
const password = ref("");
const error = ref("");

onMounted(async () => {
  try {
    setSession(await api<Session>("session"));
  } catch (e) {
    error.value = errorText(e);
  } finally {
    loading.value = false;
  }
});

async function login() {
  if (busy.value || !password.value) return;
  busy.value = true;
  error.value = "";
  try {
    setSession(await api<Session>("login", { password: password.value }));
  } catch (e) {
    error.value = errorText(e);
  } finally {
    password.value = "";
    busy.value = false;
  }
}

async function logout() {
  busy.value = true;
  error.value = "";
  try {
    await api("logout", {});
    setSession({ authenticated: false });
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <v-app class="ptd-app">
    <main v-if="loading || !authenticated" class="ptd-login">
      <div class="ptd-login__card" :aria-busy="loading">
        <div class="ptd-wordmark">
          <span class="ptd-logo"><img src="/icons/logo/64.png" width="32" height="32" alt="" /></span>PT-Depiler
        </div>
        <p v-if="loading" role="status">正在检查登录状态…</p>
        <form v-else aria-labelledby="login-title" @submit.prevent="login">
          <h1 id="login-title">管理员登录</h1>
          <v-text-field
            v-model="password"
            type="password"
            label="管理员密码"
            autocomplete="current-password"
            variant="outlined"
            prepend-inner-icon="mdi-lock-outline"
            autofocus
            required
          />
          <p v-if="error" class="error-message" role="alert">{{ error }}</p>
          <v-btn
            type="submit"
            color="primary"
            size="large"
            append-icon="mdi-arrow-right"
            block
            :loading="busy"
            :disabled="busy || !password"
            >登录</v-btn
          >
        </form>
      </div>
    </main>
    <Workspace v-else :logout-error="error" :logging-out="busy" @logout="logout" />
  </v-app>
</template>
