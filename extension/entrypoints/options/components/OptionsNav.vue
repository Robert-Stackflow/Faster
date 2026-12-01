<script lang="ts" setup>
/** Left-rail navigation for the Options page. */
import { createElement as el } from 'react';
import OneControl from '@/shared/components/OneControl.vue';
import { SidebarNavigation, Select } from '@robert-stackflow/oneui';
import {
  Link2 as LinkOutline,
  Settings2,
  Download,
  ListFilter as ListOutline,
  Video as VideocamOutline,
  Wrench as ConstructOutline,
} from 'lucide-react';
import { useI18n } from '@/shared/i18n/engine';

defineProps<{
  active: string;
}>();
const emit = defineEmits<{ select: [id: string] }>();

const { t } = useI18n();

const sections = [
  { id: 'general', icon: Settings2, label: () => t('options_general') },
  {
    id: 'connection',
    icon: LinkOutline,
    label: () => t('options_section_connection', 'Connection'),
  },
  {
    id: 'behavior',
    icon: Download,
    label: () => t('options_section_behavior', 'Download'),
  },
  { id: 'media', icon: VideocamOutline, label: () => t('sniffer_tab') },
  { id: 'rules', icon: ListOutline, label: () => t('options_section_rules', 'Rules') },
  {
    id: 'diagnostics',
    icon: ConstructOutline,
    label: () => t('options_section_maintenance', 'Maintenance'),
  },
];
</script>

<template>
  <div class="nav-wrap">
    <OneControl
      class="options-nav"
      :render="
        () =>
          el(SidebarNavigation, {
            mode: 'buttons',
            active,
            items: sections.map((s) => ({
              id: s.id,
              path: s.id,
              label: s.label(),
              icon: el(s.icon, { size: 16 }),
            })),
            onNavigate: (id) => emit('select', id),
          })
      "
    /><OneControl
      class="nav-picker"
      :render="
        () =>
          el(Select, {
            label: t('popup_action_settings', 'Settings'),
            value: active,
            options: sections.map((s) => ({ value: s.id, label: s.label() })),
            onChange: (id) => emit('select', id),
          })
      "
    />
  </div>
</template>
<style scoped>
.nav-picker {
  display: none;
}
@media (max-width: 550px) {
  .nav-wrap .options-nav {
    display: none;
  }
  .nav-picker {
    display: block;
  }
}
.options-nav {
  min-width: 0;
  position: sticky;
  top: 24px;
  align-self: start;
}
@media (max-width: 640px) {
  .options-nav {
    position: static;
  }
  .options-nav :deep(nav) {
    display: flex;
    overflow: auto;
  }
  .options-nav :deep(button) {
    width: auto;
    flex-shrink: 0;
  }
}
</style>
