<script lang="ts" setup>
import { onMounted, onUnmounted, provide, ref } from 'vue';
import { browser } from 'wxt/browser';
import { NConfigProvider, NIcon } from 'naive-ui';
import { GlobeOutline, OpenOutline } from '@vicons/ionicons5';
import {
  loadDesktopMemory,
  loadSnapshot,
  rememberDesktop,
  updateConnectionConfig,
  saveDiagnosticSettings,
  saveSiteRules,
  saveSnapshot,
  updateSettings,
  updateMediaSettings,
  updateUiPrefs,
} from '@/lib/storage';
import {
  createDefaultSnapshot,
  parseConnectionConfig,
  parseDesktopMemory,
  parseDiagnosticSettings,
  parseDiagnosticEvents,
  parseDownloadSettings,
  parseSiteRules,
  parseUiPrefs,
  type DownloadSettings,
  type MediaSettings,
  type DiagnosticEvent,
  type InterceptionScope,
  type SiteRule,
  type StorageSnapshot,
  type ThemePreference,
  type UiPrefs,
} from '@/lib/schema';
import { createSettingsBackup, parseSettingsBackup } from '@/lib/backup';
import { DesktopApiClient, checkConnection, type DesktopIdentity } from '@/lib/api';
import {
  hasCookieForwardingAccess,
  hasDownloadUiAccess,
  requestDownloadUiAccess,
} from '@/lib/browser';
import { jsonClone } from '@/shared/json';
import { useAppTheme } from '@/shared/theme';
import { createI18n, I18N_KEY, useNaiveLocale } from '@/shared/i18n/engine';

import MediaSettingsSection from './components/MediaSettingsSection.vue';
import OptionsNav from './components/OptionsNav.vue';
import ConnectionSection from './components/ConnectionSection.vue';
import BehaviorSection from './components/BehaviorSection.vue';
import RulesSection from './components/RulesSection.vue';
import AppearanceSection from './components/AppearanceSection.vue';
import MaintenanceSection from './components/MaintenanceSection.vue';
import LanguageSection from './components/LanguageSection.vue';
import BrandLogo from '@/shared/components/BrandLogo.vue';
import OneControl from '@/shared/components/OneControl.vue';
import { provideExtensionToasts } from '@/shared/toasts';

// ─── Theme + i18n ───────────────────────────────────────

const theme = useAppTheme();
const i18nCtx = createI18n('auto', { localeApi: browser.i18n });
provide(I18N_KEY, i18nCtx);
const { t: i18n, effectiveLocale } = i18nCtx;
const { naiveLocale, naiveDateLocale } = useNaiveLocale(effectiveLocale);

const { toast, renderToasts } = provideExtensionToasts();

// ─── State ──────────────────────────────────────────────

/** Section ids in nav order — drives the directional switch animation. */
const SECTION_ORDER = [
  'general',
  'connection',
  'behavior',
  'media',
  'rules',
  'diagnostics',
] as const;

function sectionFromHash() {
  const id = window.location.hash.slice(1);
  return id === 'appearance' || id === 'language' ? 'general' : id;
}
const initialSection = sectionFromHash();
const activeSection = ref<string>(
  SECTION_ORDER.some((id) => id === initialSection) ? initialSection : 'general',
);
function selectSection(id: string): void {
  if (id === activeSection.value) return;
  activeSection.value = id;
  window.history.replaceState(null, '', '#' + id);
  window.scrollTo(0, 0);
}

const canControlDownloadUi = !import.meta.env.FIREFOX;
const extensionVersion = browser.runtime.getManifest().version;

const draft = ref<StorageSnapshot>(createDefaultSnapshot());
const diagnosticEvents = ref<DiagnosticEvent[]>([]);
const ready = ref(false);
// Ignore echoes while a newer local edit to the same storage key is in flight.
const pending = new Map<keyof StorageSnapshot, number>();
async function persist(key: keyof StorageSnapshot, write: () => Promise<void>) {
  pending.set(key, (pending.get(key) ?? 0) + 1);
  try {
    await write();
  } catch {
    toast.error(i18n('options_save_error', 'Failed to save settings'));
  } finally {
    const n = (pending.get(key) ?? 1) - 1;
    if (n) pending.set(key, n);
    else pending.delete(key);
  }
}
function changeConnection(patch: Partial<StorageSnapshot['connection']>) {
  Object.assign(draft.value.connection, patch);
  void persist('connection', async () => {
    const connection = await updateConnectionConfig(patch);
    if (pending.get('connection') === 1) draft.value.connection = connection;
  });
}
function changeSettings(patch: Partial<DownloadSettings>) {
  Object.assign(draft.value.settings, patch);
  void persist('settings', () => updateSettings(jsonClone(patch)));
}
function changeDiagnostics(maxEvents: number) {
  draft.value.diagnostics.maxEvents = maxEvents;
  const next = { ...draft.value.diagnostics };
  void persist('diagnostics', () => saveDiagnosticSettings(next));
}
function handleMediaChange(patch: Partial<MediaSettings>) {
  Object.assign(draft.value.settings.mediaDiscovery, patch);
  void persist('settings', () => updateMediaSettings(jsonClone(patch)));
}
function handleInterceptionScopeChange(value: Partial<InterceptionScope>) {
  changeSettings({ interceptionScope: { ...draft.value.settings.interceptionScope, ...value } });
}
function setSiteRules(rules: SiteRule[]) {
  draft.value.siteRules = rules;
  void persist('siteRules', () => saveSiteRules(rules));
}
function handleAddSiteRule(rule: Omit<SiteRule, 'id'>) {
  setSiteRules([...draft.value.siteRules, { id: window.crypto.randomUUID(), ...rule }]);
}
function handleRemoveSiteRule(id: string) {
  setSiteRules(draft.value.siteRules.filter((r) => r.id !== id));
}
function handleThemeChange(value: string) {
  const mode = value as ThemePreference;
  draft.value.uiPrefs.theme = mode;
  theme.setMode(mode);
  void persist('uiPrefs', () => updateUiPrefs({ theme: mode }));
}
function handleLocaleChange(value: string) {
  const locale = parseUiPrefs({ locale: value }).locale;
  draft.value.uiPrefs.locale = locale;
  i18nCtx.setLocale(locale);
  void persist('uiPrefs', () => updateUiPrefs({ locale }));
}

async function handleClearDiagnosticLog(): Promise<void> {
  try {
    const response: unknown = await browser.runtime.sendMessage({ type: 'CLEAR_DIAGNOSTICS' });
    if (
      response !== null &&
      typeof response === 'object' &&
      'ok' in response &&
      response.ok === true
    ) {
      diagnosticEvents.value = [];
      return;
    }
  } catch {
    // The shared error message below covers transport and persistence failures.
  }
  toast.error(i18n('options_diagnostics_clear_error', 'Failed to clear diagnostic events'));
}

async function getDiagnosticEvents(): Promise<DiagnosticEvent[]> {
  const response: unknown = await browser.runtime.sendMessage({ type: 'GET_DIAGNOSTICS' });
  if (response === null || typeof response !== 'object' || !('events' in response)) {
    throw new Error('Diagnostic journal unavailable');
  }
  return parseDiagnosticEvents(response.events);
}

// ─── Permission-gated Toggles ───────────────────────────

async function handleHideDownloadBarChange(value: boolean): Promise<void> {
  if (!value || !canControlDownloadUi) {
    changeSettings({ hideDownloadBar: false });
    return;
  }
  if (await requestDownloadUiAccess().catch(() => false)) {
    changeSettings({ hideDownloadBar: true });
    return;
  }
  changeSettings({ hideDownloadBar: false });
  toast.warning(
    i18n(
      'options_permission_download_ui_denied',
      'Grant download UI permission to hide the browser download bar.',
    ),
  );
}

async function handleForwardCookiesChange(value: boolean): Promise<void> {
  if (!value) {
    changeSettings({ forwardCookies: false });
    return;
  }
  try {
    if (await hasCookieForwardingAccess()) {
      changeSettings({ forwardCookies: true });
      return;
    }
  } catch (error) {
    changeSettings({ forwardCookies: false });
    toast.error(error instanceof Error ? error.message : String(error));
    return;
  }
  changeSettings({ forwardCookies: false });
  toast.warning(
    i18n(
      'options_permission_cookies_denied',
      'Grant cookie and site permissions to forward cookies to Faster.',
    ),
  );
}

async function replaceSnapshot(snapshot: StorageSnapshot) {
  await gatePermissions(snapshot.settings);
  await saveSnapshot(snapshot);
  draft.value = snapshot;
  applyUiSideEffects(snapshot.uiPrefs);
}
async function resetSettings() {
  try {
    await replaceSnapshot(createDefaultSnapshot());
  } catch {
    toast.error(i18n('options_save_error'));
  }
}
async function importSettingsBackup(file: globalThis.File) {
  try {
    await replaceSnapshot(parseSettingsBackup(await file.text()));
  } catch {
    toast.error(i18n('options_settings_backup_invalid'));
  }
}

// ─── Backup / Diagnostics Export ────────────────────────

function downloadJson(filename: string, data: unknown): void {
  // A data URI avoids waking the service worker for an extension-owned blob download.
  const json = JSON.stringify(data, null, 2);
  const a = document.createElement('a');
  a.href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
  a.download = filename;
  a.click();
}

function exportSettingsBackup(): void {
  try {
    const backup = createSettingsBackup(draft.value, {
      extensionVersion,
    });
    const date = new Date().toISOString().slice(0, 10);
    downloadJson(`faster-connector-settings-backup-${date}.json`, backup);
    toast.success(i18n('options_settings_backup_exported', 'Backup exported'));
  } catch {
    toast.error(i18n('options_settings_backup_export_error', 'Failed to export backup'));
  }
}

async function exportDiagnosticReport(): Promise<void> {
  try {
    const { connection, settings, siteRules, uiPrefs, diagnostics } = draft.value;
    const [diagnosticLog, permissions] = await Promise.all([
      getDiagnosticEvents(),
      browser.permissions.getAll(),
    ]);
    downloadJson(`faster-connector-diagnostic-${Date.now()}.json`, {
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      extension: {
        id: browser.runtime.id,
        version: extensionVersion,
        manifestVersion: browser.runtime.getManifest().manifest_version,
      },
      browser: { userAgent: navigator.userAgent, language: navigator.language },
      permissions,
      config: { connection: { port: connection.port }, settings, siteRules, uiPrefs, diagnostics },
      diagnosticLog,
    });
  } catch {
    toast.error(i18n('options_diagnostics_export_error', 'Failed to export diagnostic report'));
  }
}

// ─── Connection Test ────────────────────────────────────

const connectionVersion = ref<string | null>(null);
const connectionError = ref<string | null>(null);
/** The desktop that answered last, here or anywhere else in the extension. */
const knownDesktop = ref<DesktopIdentity | null>(null);
const testingConnection = ref(false);

/** Map API error names to translated messages. */
const ERROR_I18N: Record<string, [key: string, fallback: string]> = {
  ApiUnreachableError: ['error_api_unreachable', 'Cannot connect to Faster'],
  ApiAuthError: ['error_api_auth', 'API secret is incorrect'],
  ApiTimeoutError: ['error_api_timeout', 'Connection timed out'],
  ApiEngineStartingError: ['error_engine_starting', 'Faster engine is starting'],
  ApiEngineUnavailableError: ['error_engine_unavailable', 'Faster engine is unavailable'],
  UnknownError: ['error_unknown', 'An unknown error occurred'],
};

async function testConnection(): Promise<void> {
  if (testingConnection.value) return;
  testingConnection.value = true;

  const client = new DesktopApiClient(draft.value.connection);
  // Minimum 600ms so the loading state doesn't flash on fast local checks.
  const [result] = await Promise.all([
    checkConnection(client),
    new Promise((r) => setTimeout(r, 600)),
  ]);

  connectionVersion.value = result.version;
  connectionError.value = result.status === 'disconnected' ? result.error : null;
  if (result.status === 'connected') {
    const { product, version, protocol } = result;
    knownDesktop.value = { product, version, protocol };
    void rememberDesktop(knownDesktop.value).catch(() => undefined);
    const label =
      product === 'motrix-next'
        ? i18n('options_connection_success_motrix', 'Connected · Motrix Next')
        : i18n('options_connection_success_prefix', 'Connected · Faster');
    toast.success(version ? label + ' · v' + version : label);
  } else if (result.error !== 'ApiCompatibilityError') {
    const message = ERROR_I18N[result.error ?? 'UnknownError'] ?? ERROR_I18N.UnknownError!;
    toast.error(i18n(message[0], message[1]));
  }
  testingConnection.value = false;
}

// ─── Load + Live Sync ───────────────────────────────────

function applyUiSideEffects(prefs: UiPrefs): void {
  theme.setMode(prefs.theme);
  i18nCtx.setLocale(prefs.locale);
}

/** Reflect actually-granted permissions in permission-gated toggles. */
async function gatePermissions(settings: DownloadSettings): Promise<void> {
  settings.hideDownloadBar =
    canControlDownloadUi &&
    settings.hideDownloadBar &&
    (await hasDownloadUiAccess().catch(() => false));
  settings.forwardCookies =
    settings.forwardCookies && (await hasCookieForwardingAccess().catch(() => false));
}

async function loadFromStorage(): Promise<void> {
  const [data, events, memory] = await Promise.all([
    loadSnapshot(),
    getDiagnosticEvents().catch(() => []),
    loadDesktopMemory(),
  ]);
  knownDesktop.value = memory.desktop;
  await gatePermissions(data.settings);
  draft.value = data;
  ready.value = true;
  diagnosticEvents.value = events;
  applyUiSideEffects(data.uiPrefs);
}

let stopStorageListener: (() => void) | null = null;

function bindStorageChanges(): void {
  const listener: Parameters<typeof browser.storage.local.onChanged.addListener>[0] = (changes) => {
    if (changes.diagnosticLog?.newValue) {
      diagnosticEvents.value = parseDiagnosticEvents(changes.diagnosticLog.newValue);
    }
    if (changes.desktop?.newValue) {
      knownDesktop.value = parseDesktopMemory(changes.desktop.newValue).desktop;
    }

    if (changes.connection?.newValue && !pending.has('connection'))
      draft.value.connection = parseConnectionConfig(changes.connection.newValue);
    if (changes.settings?.newValue && !pending.has('settings'))
      draft.value.settings = parseDownloadSettings(changes.settings.newValue);
    if (changes.diagnostics?.newValue && !pending.has('diagnostics'))
      draft.value.diagnostics = parseDiagnosticSettings(changes.diagnostics.newValue);
    if (changes.siteRules?.newValue && !pending.has('siteRules'))
      draft.value.siteRules = parseSiteRules(changes.siteRules.newValue);
    if (changes.uiPrefs?.newValue && !pending.has('uiPrefs')) {
      draft.value.uiPrefs = parseUiPrefs(changes.uiPrefs.newValue);
      applyUiSideEffects(draft.value.uiPrefs);
    }
  };

  browser.storage.local.onChanged.addListener(listener);
  stopStorageListener = () => browser.storage.local.onChanged.removeListener(listener);
}

// ─── Lifecycle ──────────────────────────────────────────

function followHash() {
  const id = sectionFromHash();
  if (SECTION_ORDER.some((section) => section === id)) selectSection(id);
}
onMounted(() => {
  window.addEventListener('hashchange', followHash);
  void loadFromStorage();
  bindStorageChanges();
});

onUnmounted(() => {
  window.removeEventListener('hashchange', followHash);
  stopStorageListener?.();
});
</script>

<template>
  <NConfigProvider
    :theme="theme.naiveTheme.value"
    :theme-overrides="theme.themeOverrides.value"
    :locale="naiveLocale"
    :date-locale="naiveDateLocale"
    inline-theme-disabled
  >
    <OneControl :render="renderToasts" />
    <div class="options-root" v-if="ready">
      <!-- ── Header ──────────────────────────────────────────── -->
      <aside class="preferences-rail">
        <div class="rail-brand">
          <BrandLogo />
          <div>
            <strong>Faster Connector</strong><small>v{{ extensionVersion }}</small>
          </div>
        </div>
        <OptionsNav :active="activeSection" @select="selectSection" />
        <a
          class="rail-link"
          href="https://rayburst.pages.dev/#connect"
          target="_blank"
          rel="noopener noreferrer"
          ><NIcon><GlobeOutline /></NIcon>{{ i18n('options_website', 'Website')
          }}<NIcon><OpenOutline /></NIcon
        ></a>
      </aside>
      <main class="options-content">
        <!-- Connection -->
        <div v-if="activeSection === 'general'" key="general" class="section-wrapper">
          <h2 class="section-title">{{ i18n('options_general') }}</h2>
          <div class="preference-group">
            <AppearanceSection
              :theme="draft.uiPrefs.theme"
              @update:theme="handleThemeChange"
            /><LanguageSection :locale="draft.uiPrefs.locale" @update:locale="handleLocaleChange" />
          </div>
        </div>
        <div v-else-if="activeSection === 'connection'" key="connection" class="section-wrapper">
          <h2 class="section-title">{{ i18n('options_section_connection', 'Connection') }}</h2>
          <div class="card">
            <ConnectionSection
              :host="draft.connection.host"
              :port="draft.connection.port"
              :secret="draft.connection.secret"
              :version="connectionVersion"
              :desktop="knownDesktop"
              :error="connectionError"
              :testing="testingConnection"
              @update:host="changeConnection({ host: $event })"
              @update:port="changeConnection({ port: $event })"
              @update:secret="changeConnection({ secret: $event })"
              @test="testConnection"
            />
          </div>
        </div>

        <!-- Behavior -->
        <div v-else-if="activeSection === 'behavior'" key="behavior" class="section-wrapper">
          <h2 class="section-title">
            {{ i18n('options_section_behavior', 'Download') }}
          </h2>
          <div class="card">
            <BehaviorSection
              :enabled="draft.settings.enabled"
              :interception-scope="draft.settings.interceptionScope"
              :hide-download-bar="draft.settings.hideDownloadBar"
              :show-popup-after-handoff="draft.settings.showPopupAfterHandoff"
              :can-control-download-ui="canControlDownloadUi"
              :desktop-unavailable="draft.settings.desktopUnavailable"
              :forward-request-headers="draft.settings.forwardRequestHeaders"
              :forward-cookies="draft.settings.forwardCookies"
              :alt-click-bypass="draft.settings.altClickBypass"
              @update:enabled="changeSettings({ enabled: $event })"
              @update:scope="handleInterceptionScopeChange"
              @update:hide-download-bar="handleHideDownloadBarChange"
              @update:desktop-unavailable="
                changeSettings({
                  desktopUnavailable: { ...draft.settings.desktopUnavailable, ...$event },
                })
              "
              @update:forward-request-headers="changeSettings({ forwardRequestHeaders: $event })"
              @update:forward-cookies="handleForwardCookiesChange"
              @update:alt-click-bypass="changeSettings({ altClickBypass: $event })"
              @update:show-popup-after-handoff="changeSettings({ showPopupAfterHandoff: $event })"
            />
          </div>
        </div>

        <!-- Rules -->
        <div v-else-if="activeSection === 'rules'" key="rules" class="section-wrapper">
          <h2 class="section-title">{{ i18n('options_section_rules', 'Rules') }}</h2>
          <div class="card">
            <RulesSection
              :duplicate-guard="draft.settings.duplicateGuard"
              :minimum-file-size="draft.settings.minimumFileSize"
              :file-extension-rule="draft.settings.fileExtensionRule"
              :site-rules="draft.siteRules"
              @update:duplicate-guard="
                changeSettings({
                  duplicateGuard: { ...draft.settings.duplicateGuard, ...$event },
                })
              "
              @update:minimum-file-size="
                changeSettings({
                  minimumFileSize: { ...draft.settings.minimumFileSize, ...$event },
                })
              "
              @update:file-extension-rule="
                changeSettings({
                  fileExtensionRule: { ...draft.settings.fileExtensionRule, ...$event },
                })
              "
              @add-site-rule="handleAddSiteRule"
              @remove-site-rule="handleRemoveSiteRule"
            />
          </div>
        </div>

        <div v-else-if="activeSection === 'media'" key="media" class="section-wrapper">
          <h2 class="section-title">{{ i18n('sniffer_tab') }}</h2>
          <div class="card">
            <MediaSettingsSection
              :value="draft.settings.mediaDiscovery"
              @change="handleMediaChange"
            />
          </div>
        </div>

        <div v-else-if="activeSection === 'diagnostics'" key="maintenance" class="section-wrapper">
          <h2 class="section-title">
            {{ i18n('options_section_maintenance', 'Maintenance') }}
          </h2>
          <div class="card">
            <MaintenanceSection
              :events="diagnosticEvents"
              :max-diagnostic-events="draft.diagnostics.maxEvents"
              @update:max-diagnostic-events="changeDiagnostics($event)"
              @export-settings="exportSettingsBackup"
              @import-settings="importSettingsBackup"
              @reset-settings="resetSettings"
              @clear-diagnostics="handleClearDiagnosticLog"
              @export-diagnostics="exportDiagnosticReport"
            />
          </div>
        </div>
      </main>

      <!-- ── Footer ──────────────────────────────────────────── -->
    </div>
  </NConfigProvider>
</template>

<style scoped>
.options-root {
  display: grid;
  grid-template-columns: 208px minmax(0, 720px);
  gap: clamp(28px, 5vw, 72px);
  justify-content: center;
  min-height: 100vh;
  background: var(--canvas);
  color: var(--fg);
  padding: 0 24px;
}
.preferences-rail {
  position: sticky;
  top: 0;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 30px 12px 20px 0;
  border-inline-end: 1px solid var(--line);
}
.rail-brand,
.rail-link {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rail-brand strong,
.rail-brand small {
  display: block;
}
.rail-brand strong {
  font-size: 15px;
  letter-spacing: -0.025em;
}
.rail-brand small,
.rail-link {
  color: var(--muted);
  font-size: 12px;
}
.rail-link {
  margin-top: auto;
  padding-inline: 12px;
  text-decoration: none;
}
.options-content {
  min-width: 0;
  padding: 36px 0 50px;
}
.section-wrapper > .card {
  border: none;
  border-radius: 0;
  padding: 0;
  background: transparent;
  box-shadow: none;
}
.options-content :deep(.section-title) {
  font-size: 25px;
  font-weight: 660;
  line-height: 1.2;
  letter-spacing: -0.03em;
  color: var(--fg);
  margin: 0 0 23px;
}
@media (max-width: 740px) {
  .options-root {
    grid-template-columns: 155px minmax(0, 1fr);
    gap: 18px;
    padding: 0 12px;
  }
}
@media (max-width: 550px) {
  .options-root {
    display: block;
    padding: 0 14px;
  }
  .preferences-rail {
    height: auto;
    position: static;
    border: 0;
    padding: 14px 0;
    gap: 12px;
  }
  .rail-link {
    display: none;
  }
  .options-content {
    padding: 10px 0 32px;
  }
}
</style>
