<script setup lang="ts">
import type { ConnectionStatus } from '@/lib/api';
import { useI18n } from '@/shared/i18n/engine';
import BrandLogo from '@/shared/components/BrandLogo.vue';
import CurrentSite from './CurrentSite.vue';

const props = defineProps<{
  status: ConnectionStatus | 'launching' | 'checking';
  version: string | null;
}>();

const emit = defineEmits<{
  settings: [];
}>();

const { t: i18n } = useI18n();

const statusLabel = () => statusText[props.status]();
const statusText = {
  connected: () => i18n('popup_status_connected', 'Connected'),
  disconnected: () => i18n('popup_status_disconnected', 'Disconnected'),
  launching: () => i18n('popup_status_launching', 'Starting'),
  checking: () => i18n('popup_status_checking', 'Checking'),
};
</script>
<template>
  <header>
    <div class="mast">
      <BrandLogo />
      <div class="identity">
        <strong>Faster Connector</strong>
        <small role="status" :title="[statusLabel(), version].filter(Boolean).join(' · ')"
          ><i :class="{ live: status === 'connected' }" />{{ statusLabel() }}</small
        >
      </div>
      <div class="header-commands"><slot /><CurrentSite @settings="emit('settings')" /></div>
    </div>
  </header>
</template>
<style scoped>
.header-commands {
  margin-inline-start: auto;
  display: flex;
  align-items: center;
  gap: 4px;
}
header {
  padding: 14px var(--popup-inset) 12px;
}
.mast {
  display: flex;
  align-items: center;
  gap: 9px;
}
.mast img {
  width: 30px;
  height: 30px;
}
.identity {
  display: grid;
  gap: 2px;
  line-height: 1.15;
  min-width: 0;
}
.mast strong {
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.03em;
}
.mast small {
  display: flex;
  align-items: center;
  gap: 4px;

  font-size: 10px;
  color: var(--muted);
  white-space: nowrap;
}
i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--muted);
}
i.live {
  background: var(--success);
}
</style>
