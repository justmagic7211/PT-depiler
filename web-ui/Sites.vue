<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { api, errorText, type CatalogEntry, type Site } from "./api";

const props = defineProps<{ sites: Site[]; catalog: CatalogEntry[] }>();
const emit = defineEmits<{ updated: [] }>();
const selected = ref<string | null>(null);
const enabled = ref(true);
const offline = ref(false);
const cookies = ref("");
const inputs = ref(new Map<string, string>());
const pending = ref<"" | "save" | "import">("");
const error = ref("");
const success = ref("");
const configured = computed(() => props.sites.find((site) => site.id === selected.value));
const entry = computed(() => props.catalog.find((site) => site.id === selected.value));
const fields = computed(() => entry.value?.inputFields ?? []);
const stored = computed(() => new Set(configured.value?.configuredFields ?? []));

watch(selected, () => {
  enabled.value = configured.value?.allowSearch ?? true;
  offline.value = configured.value?.offline ?? false;
  cookies.value = "";
  inputs.value.clear();
  error.value = "";
  success.value = "";
});

async function save() {
  if (!selected.value || pending.value) return;
  const missing = fields.value.filter(
    (field) => field.required && !stored.value.has(field.name) && !inputs.value.get(field.name)?.trim(),
  );
  if (enabled.value && !offline.value && missing.length) {
    success.value = "";
    error.value = "请填写必填项：" + missing.map((field) => field.label || field.name).join("、");
    return;
  }
  pending.value = "save";
  error.value = success.value = "";
  try {
    const inputSetting = Object.fromEntries([...inputs.value].filter(([, value]) => value.trim()));
    await api("sites", {
      siteId: selected.value,
      allowSearch: enabled.value,
      offline: offline.value,
      ...(Object.keys(inputSetting).length ? { inputSetting } : {}),
    });
    inputs.value.clear();
    success.value = "站点设置已保存。";
    emit("updated");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
  }
}
async function importCookies() {
  if (!configured.value || !cookies.value.trim() || pending.value) return;
  pending.value = "import";
  error.value = success.value = "";
  try {
    const { count } = await api<{ count: number }>("cookies", {
      siteId: selected.value,
      cookies: cookies.value.trim(),
    });
    success.value = "已导入 " + count + " 个 Cookie。";
  } catch (e) {
    error.value = errorText(e);
  } finally {
    cookies.value = "";
    pending.value = "";
  }
}
</script>

<template>
  <h1>站点管理</h1>
  <div class="columns">
    <section class="panel">
      <h2>
        已配置站点 <span class="count">{{ sites.length }}</span>
      </h2>
      <p v-if="!sites.length">从支持的站点中选择一项并保存设置。</p>
      <ul class="configured-list">
        <li v-for="site in sites" :key="site.id">
          <button
            :disabled="!!pending"
            type="button"
            :class="{ selected: selected === site.id }"
            @click="selected = site.id"
          >
            <strong>{{ site.name }}</strong><span>{{
              site.offline ? "离线" : site.allowSearch ? "可搜索" : "暂停搜索"
            }}</span>
          </button>
        </li>
      </ul>
    </section>
    <section class="panel">
      <h2>站点设置</h2>
      <form @submit.prevent="save">
        <v-autocomplete
          v-model="selected"
          :items="catalog"
          item-value="id"
          item-title="name"
          label="选择支持的站点"
          :disabled="!!pending"
          clearable
          variant="outlined"
          density="comfortable"
          hide-details
        />
        <p v-if="entry?.hosts.length" class="hostnames">{{ entry.hosts.join(" · ") }}</p>
        <div v-if="fields.length">
          <p>已设置的字段留空即可保留原值。</p>
          <v-text-field
            v-for="field in fields"
            :key="selected + ':' + field.name"
            :model-value="inputs.get(field.name) ?? ''"
            @update:model-value="(value) => inputs.set(field.name, value ?? '')"
            :name="field.name"
            :label="(field.label || field.name) + (field.required ? '（必填）' : '（选填）')"
            :hint="field.hint"
            persistent-hint
            :placeholder="stored.has(field.name) ? '已设置' : undefined"
            persistent-placeholder
            type="password"
            autocomplete="new-password"
            spellcheck="false"
            variant="outlined"
            density="comfortable"
            :disabled="!!pending"
          />
        </div>
        <v-checkbox
          v-model="enabled"
          label="启用聚合搜索"
          hide-details
          density="compact"
          :disabled="!selected || !!pending"
        />
        <v-checkbox
          v-model="offline"
          label="标记为离线"
          hide-details
          density="compact"
          :disabled="!selected || !!pending"
        />
        <v-btn type="submit" color="primary" :disabled="!selected || !!pending" :loading="pending === 'save'">
          {{ configured ? "保存设置" : "添加站点" }}
        </v-btn>
      </form>
      <form v-if="configured" class="subform" @submit.prevent="importCookies">
        <h2>导入 Cookie</h2>
        <p>将 {{ configured.name }} 的 Cookie 请求头值粘贴到下方。</p>
        <v-text-field
          v-model="cookies"
          type="password"
          autocomplete="off"
          spellcheck="false"
          label="Cookie"
          placeholder="name=value; name2=value2"
          variant="outlined"
          density="comfortable"
          required
          :disabled="!!pending"
        />
        <v-btn type="submit" variant="outlined" :disabled="!cookies.trim() || !!pending" :loading="pending === 'import'"
          >导入至本站点</v-btn
        >
      </form>
      <p v-if="success" role="status" class="success-message">{{ success }}</p>
      <p v-if="error" role="alert" class="error-message">{{ error }}</p>
    </section>
  </div>
</template>
