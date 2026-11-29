<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import "./settings.css";
import "./site-management.css";
import SiteIcon from "./SiteIcon.vue";
import { api, errorText, type CatalogEntry, type Site } from "./api";

const props = defineProps<{ sites: Site[]; catalog: CatalogEntry[] }>();
const emit = defineEmits<{ updated: [] }>();
type ManagedSite = Site & { available: boolean };
const managed = ref<ManagedSite[]>([]);
const loaded = ref(false);
const loadingError = ref("");
const adding = ref(false);
const filter = ref("");
const filterStatus = ref("");
const removeDialog = ref<HTMLDialogElement | null>(null);
const removal = ref<ManagedSite | null>(null);
function status(site: ManagedSite) {
  return !site.available ? "已停用" : site.offline ? "离线" : site.allowSearch ? "可搜索" : "暂停搜索";
}
const displayed = computed(() => {
  const needle = filter.value.trim().toLocaleLowerCase();
  return managed.value.filter(
    (s) =>
      (!filterStatus.value || status(s) === filterStatus.value) &&
      (!needle || [s.name, s.id].some((v) => v.toLocaleLowerCase().includes(needle))),
  );
});
const addable = computed(() => {
  const ids = new Set(managed.value.map((site) => site.id));
  return props.catalog.filter((site) => !ids.has(site.id));
});
async function reload() {
  loadingError.value = "";
  try {
    managed.value = await api<ManagedSite[]>("sites/manage");
    loaded.value = true;
  } catch (e) {
    loadingError.value = errorText(e);
  }
}
onMounted(reload);
const selected = ref<string | null>(null);
const enabled = ref(true);
const offline = ref(false);
const cookies = ref("");
const inputs = ref(new Map<string, string>());
const pending = ref<"" | "save" | "import" | "remove" | "toggle">("");
const error = ref("");
const success = ref("");
const feedback = ref<"save" | "import" | "list">("save");
const configured = computed(() => managed.value.find((site) => site.id === selected.value));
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
      existing: !adding.value,
      ...(Object.keys(inputSetting).length ? { inputSetting } : {}),
    });
    inputs.value.clear();
    adding.value = false;
    await reload();
    success.value = "站点设置已保存。";
    emit("updated");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
  }
}
function startAdding() {
  selected.value = null;
  adding.value = true;
  success.value = error.value = "";
}
function edit(site: ManagedSite) {
  adding.value = false;
  selected.value = site.id;
}
async function toggle(site: ManagedSite) {
  if (pending.value || !site.available || site.offline) return;
  feedback.value = "list";
  success.value = error.value = "";
  const missing =
    props.catalog
      .find((e) => e.id === site.id)
      ?.inputFields.filter((field) => field.required && !site.configuredFields.includes(field.name)) ?? [];
  if (!site.allowSearch && missing.length) {
    edit(site);
    await nextTick();
    enabled.value = true;
    feedback.value = "save";
    error.value = "请填写必填项：" + missing.map((field) => field.label || field.name).join("、");
    return;
  }
  pending.value = "toggle";
  try {
    await api("sites", { siteId: site.id, existing: true, allowSearch: !site.allowSearch, offline: site.offline });
    if (selected.value === site.id) enabled.value = !site.allowSearch;
    await reload();
    success.value = site.name + (site.allowSearch ? " 已暂停搜索。" : " 已启用搜索。");
    emit("updated");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
  }
}
async function askRemove(site: ManagedSite) {
  removal.value = site;
  await nextTick();
  removeDialog.value?.showModal();
}
async function remove() {
  const site = removal.value;
  if (!site || pending.value) return;
  pending.value = "remove";
  feedback.value = "list";
  success.value = error.value = "";
  try {
    await api("sites/remove", { siteId: site.id });
    if (selected.value === site.id) selected.value = null;
    managed.value = managed.value.filter((row) => row.id !== site.id);
    await nextTick();
    success.value = "已移除 " + site.name + "。";
    emit("updated");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = "";
    removeDialog.value?.close();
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
    <div class="site-management-heading">
      <h1 id="sites-title">站点管理</h1>
      <v-btn
        v-if="!adding"
        color="primary"
        :disabled="!loaded || !!pending || !addable.length"
        prepend-icon="mdi-plus"
        @click="startAdding"
        >添加站点</v-btn
      >
      <v-btn
        v-else
        variant="outlined"
        :disabled="!!pending"
        @click="
          adding = false;
          selected = null;
        "
        >返回已添加站点</v-btn
      >
    </div>
    <p v-if="loadingError" class="error-message" role="alert">
      {{ loadingError }} <button type="button" @click="reload">重试</button>
    </p>
    <p v-if="!loaded && !loadingError" role="status">正在读取已添加站点…</p>
    <template v-if="feedback === 'list'">
      <p v-if="success" role="status" class="success-message">{{ success }}</p>
      <p v-if="error" role="alert" class="error-message">{{ error }}</p>
    </template>
    <template v-if="loaded">
      <div class="settings-layout" :class="{ 'manage-only-list': !adding && !selected }">
        <section v-if="!adding" class="panel settings-panel site-directory" aria-labelledby="directory-title">
          <header class="settings-panel-header">
            <h2 id="directory-title"><v-icon icon="mdi-earth" size="20" aria-hidden="true" />已配置站点</h2>
            <span class="settings-count">{{ displayed.length }} / {{ managed.length }}</span>
          </header>
          <div v-if="managed.length" class="site-list-filters">
            <label>筛选站点<input v-model="filter" type="search" placeholder="站点名称或 ID" /></label>
            <label
              >状态<select v-model="filterStatus">
                <option value="">全部状态</option>
                <option v-for="state in ['可搜索', '暂停搜索', '离线', '已停用']" :key="state">{{ state }}</option>
              </select></label
            >
          </div>
          <div v-if="!managed.length" class="settings-empty">
            <v-icon icon="mdi-earth" size="28" aria-hidden="true" />
            <p>暂无已配置站点</p>
            <small>点击「添加站点」配置第一个站点。</small>
          </div>
          <p v-else-if="!displayed.length" class="settings-empty">没有符合条件的站点。</p>
          <ul v-else class="configured-list managed-site-list">
            <li v-for="site in displayed" :key="site.id">
              <button
                type="button"
                :disabled="!!pending"
                :class="{ selected: selected === site.id }"
                :aria-pressed="selected === site.id"
                :title="'编辑 ' + site.name"
                @click="edit(site)"
              >
                <SiteIcon class="directory-icon" :site-id="site.id" />
                <strong class="directory-name">{{ site.name }}</strong>
                <span
                  class="site-state"
                  :class="{ searchable: !site.offline && site.allowSearch, offline: site.offline }"
                >
                  {{ status(site) }}
                </span>
              </button>
              <div class="site-row-actions">
                <button
                  v-if="site.available && !site.offline"
                  type="button"
                  :disabled="!!pending"
                  @click="toggle(site)"
                >
                  {{ site.allowSearch ? "暂停搜索" : "启用搜索" }}
                </button>
                <button
                  type="button"
                  class="site-remove-action"
                  :disabled="!!pending"
                  :aria-label="'移除 ' + site.name"
                  @click="askRemove(site)"
                >
                  移除
                </button>
              </div>
            </li>
          </ul>
        </section>

        <div v-if="adding || selected" class="site-editor" :class="{ 'add-site-editor': adding }">
          <section class="panel settings-panel" aria-labelledby="site-settings-title">
            <header class="settings-panel-header">
              <h2 id="site-settings-title">
                <v-icon icon="mdi-tune" size="20" aria-hidden="true" />{{
                  adding ? "添加站点" : (configured?.name || selected) + " · 站点设置"
                }}
              </h2>
            </header>
            <form class="settings-form" @submit.prevent="save">
              <v-autocomplete
                v-if="adding"
                v-model="selected"
                :items="addable"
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
              <template v-if="selected && (adding || configured?.available)">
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
                    @update:model-value="inputs.set(field.name, $event ?? '')"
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
              <p v-else-if="configured && !configured.available" class="settings-help picker-help">
                这个站点已不在可用目录中，可以从已添加列表移除。
              </p>
              <p v-else class="settings-help picker-help">选择站点后可设置搜索与登录凭据。</p>
              <div v-if="adding || configured?.available" class="settings-actions">
                <v-btn
                  type="submit"
                  variant="flat"
                  color="var(--accent)"
                  :prepend-icon="configured ? 'mdi-content-save-outline' : 'mdi-plus'"
                  :disabled="!selected || !!pending"
                  :loading="pending === 'save'"
                  >{{ adding ? "添加站点" : "保存设置" }}</v-btn
                >
              </div>
              <template v-if="feedback === 'save'">
                <p v-if="success" role="status" class="success-message">{{ success }}</p>
                <p v-if="error" role="alert" class="error-message">{{ error }}</p>
              </template>
            </form>
          </section>
          <form
            v-if="configured?.available && !adding"
            class="panel settings-panel subform"
            @submit.prevent="importCookies"
          >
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
    </template>
    <dialog
      ref="removeDialog"
      class="site-remove-dialog"
      aria-labelledby="remove-site-title"
      aria-describedby="remove-site-detail"
      @close="removal = null"
      @cancel="pending === 'remove' && $event.preventDefault()"
    >
      <template v-if="removal">
        <h2 id="remove-site-title">移除 {{ removal.name }}？</h2>
        <p id="remove-site-detail">将删除本站配置及其中保存的密钥。Cookie、站点统计和历史记录会保留。</p>
        <div class="settings-actions">
          <v-btn autofocus variant="outlined" :disabled="!!pending" @click="removeDialog?.close()">取消</v-btn>
          <v-btn color="error" :loading="pending === 'remove'" :disabled="!!pending" @click="remove">确认移除</v-btn>
        </div>
      </template>
    </dialog>
  </section>
</template>
