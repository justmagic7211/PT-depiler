<script setup lang="ts">
import { computed, ref, watch } from "vue";
import "./settings.css";
import SiteIcon from "./SiteIcon.vue";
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
const feedback = ref<"save" | "import">("save");
const configured = computed(() => props.sites.find((site) => site.id === selected.value));
const entry = computed(() => props.catalog.find((site) => site.id === selected.value));
const fields = computed(() => entry.value?.inputFields ?? []);
const stored = computed(() => new Set(configured.value?.configuredFields ?? []));

watch(
  selected,
  () => {
    enabled.value = configured.value?.allowSearch ?? true;
    offline.value = configured.value?.offline ?? false;
    cookies.value = "";
    inputs.value.clear();
    error.value = "";
    success.value = "";
  },
  { immediate: true },
);

async function save() {
  if (!selected.value || pending.value) return;
  feedback.value = "save";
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
  feedback.value = "import";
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
  <section class="settings-page" aria-labelledby="sites-title">
    <h1 id="sites-title">站点管理</h1>
    <div class="settings-layout">
      <section class="panel settings-panel site-directory" aria-labelledby="directory-title">
        <header class="settings-panel-header">
          <h2 id="directory-title"><v-icon icon="mdi-earth" size="20" aria-hidden="true" />已配置站点</h2>
          <span class="settings-count">{{ sites.length }}</span>
        </header>
        <div v-if="!sites.length" class="settings-empty">
          <v-icon icon="mdi-earth" size="28" aria-hidden="true" />
          <p>暂无已配置站点</p>
          <small>选择一个支持的站点并保存。</small>
        </div>
        <ul v-else class="configured-list">
          <li v-for="site in sites" :key="site.id">
            <button
              type="button"
              :disabled="!!pending"
              :class="{ selected: selected === site.id }"
              :aria-pressed="selected === site.id"
              @click="selected = site.id"
            >
              <SiteIcon class="directory-icon" :site-id="site.id" />
              <strong class="directory-name">{{ site.name }}</strong>
              <span
                class="site-state"
                :class="{ searchable: !site.offline && site.allowSearch, offline: site.offline }"
              >
                {{ site.offline ? "离线" : site.allowSearch ? "可搜索" : "暂停搜索" }}
              </span>
            </button>
          </li>
        </ul>
      </section>

      <div class="site-editor">
        <section class="panel settings-panel" aria-labelledby="site-settings-title">
          <header class="settings-panel-header">
            <h2 id="site-settings-title"><v-icon icon="mdi-tune" size="20" aria-hidden="true" />站点设置</h2>
          </header>
          <form class="settings-form" @submit.prevent="save">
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
              prepend-inner-icon="mdi-magnify"
            />
            <p v-if="entry?.hosts.length" class="settings-hostnames">
              <v-icon icon="mdi-link-variant" size="15" aria-hidden="true" />{{ entry.hosts.join(" · ") }}
            </p>
            <template v-if="selected">
              <fieldset class="settings-fieldgroup">
                <legend>搜索设置</legend>
                <div class="site-toggles">
                  <v-checkbox
                    v-model="enabled"
                    label="启用聚合搜索"
                    hide-details
                    density="compact"
                    color="var(--accent)"
                    :disabled="!!pending"
                  />
                  <v-checkbox
                    v-model="offline"
                    label="标记为离线"
                    hide-details
                    density="compact"
                    color="var(--accent)"
                    :disabled="!!pending"
                  />
                </div>
              </fieldset>
              <fieldset v-if="fields.length" class="settings-fieldgroup credentials-group">
                <legend><v-icon icon="mdi-key-variant" size="17" aria-hidden="true" />站点凭据</legend>
                <p class="settings-help">已设置的字段留空即可保留原值。</p>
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
              </fieldset>
            </template>
            <p v-else class="settings-help picker-help">选择站点后可设置搜索与登录凭据。</p>
            <div class="settings-actions">
              <v-btn
                type="submit"
                variant="flat"
                color="var(--accent)"
                :prepend-icon="configured ? 'mdi-content-save-outline' : 'mdi-plus'"
                :disabled="!selected || !!pending"
                :loading="pending === 'save'"
                >{{ configured ? "保存设置" : "添加站点" }}</v-btn
              >
            </div>
            <template v-if="feedback === 'save'">
              <p v-if="success" role="status" class="success-message">{{ success }}</p>
              <p v-if="error" role="alert" class="error-message">{{ error }}</p>
            </template>
          </form>
        </section>
        <form v-if="configured" class="panel settings-panel subform" @submit.prevent="importCookies">
          <header class="settings-panel-header">
            <h2><v-icon icon="mdi-cookie-outline" size="20" aria-hidden="true" />导入 Cookie</h2>
          </header>
          <div class="settings-form">
            <p class="settings-help">粘贴 {{ configured.name }} 的 Cookie 请求头值。</p>
            <v-text-field
              v-model="cookies"
              type="password"
              autocomplete="off"
              spellcheck="false"
              label="Cookie"
              placeholder="name=value; name2=value2"
              variant="outlined"
              density="comfortable"
              hide-details
              required
              :disabled="!!pending"
            />
            <div class="settings-actions">
              <v-btn
                type="submit"
                variant="outlined"
                color="var(--accent)"
                prepend-icon="mdi-cookie-outline"
                :disabled="!cookies.trim() || !!pending"
                :loading="pending === 'import'"
                >导入至本站点</v-btn
              >
            </div>
            <template v-if="feedback === 'import'">
              <p v-if="success" role="status" class="success-message">{{ success }}</p>
              <p v-if="error" role="alert" class="error-message">{{ error }}</p>
            </template>
          </div>
        </form>
      </div>
    </div>
  </section>
</template>
