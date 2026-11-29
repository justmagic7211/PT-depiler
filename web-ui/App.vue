<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import NavButton from "../src/entries/options/components/NavButton.vue";
import { api, authenticated, errorText, setSession, type Session } from "./api";
import Workspace from "./Workspace.vue";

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

watch(authenticated, (active, previous) => {
  if (!active && previous) password.value = "";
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
  <v-app>
    <header class="masthead">
      <div class="brand"><img src="/icons/logo/64.png" alt="" width="32" height="32" />PT-Depiler</div>
      <NavButton
        v-if="authenticated"
        icon="mdi-logout"
        text="退出登录"
        variant="text"
        :disabled="busy"
        @click="logout"
      />
    </header>
    <main v-if="loading" class="login-panel" aria-busy="true">正在检查登录状态…</main>
    <main v-else-if="!authenticated" class="login-panel">
      <h1>管理员登录</h1>
      <form @submit.prevent="login">
        <v-text-field
          v-model="password"
          type="password"
          label="管理员密码"
          autocomplete="current-password"
          variant="outlined"
          autofocus
          required
        />
        <p v-if="error" class="error-message" role="alert">{{ error }}</p>
        <v-btn type="submit" color="primary" block :loading="busy" :disabled="busy || !password">登录</v-btn>
      </form>
    </main>
    <template v-else>
      <p v-if="error" class="error-message" role="alert">{{ error }}</p>
      <Workspace />
    </template>
  </v-app>
</template>
