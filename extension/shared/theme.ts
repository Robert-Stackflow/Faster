import { computed, onScopeDispose, ref, watchEffect } from 'vue';
import { darkTheme, type GlobalThemeOverrides } from 'naive-ui';
import { parseUiPrefs, type ThemePreference } from '@/lib/schema';

let initialMode: ThemePreference = 'system';
function apply(mode: ThemePreference, prefersDark: boolean) {
  const root = document.documentElement;
  const dark = mode === 'dark' || (mode === 'system' && prefersDark);
  root.dataset.uiTheme = 'minimal';
  root.dataset.theme = dark ? 'dark' : 'light';
  root.classList.toggle('dark', dark);
  return dark;
}
export async function bootstrapStoredTheme(storage: {
  getItem: (key: 'local:uiPrefs') => Promise<unknown>;
}) {
  const prefs = parseUiPrefs(await storage.getItem('local:uiPrefs').catch(() => null));
  initialMode = prefs.theme;
  apply(initialMode, matchMedia('(prefers-color-scheme: dark)').matches);
  return prefs;
}
export function useAppTheme() {
  const mode = ref(initialMode);
  const media = matchMedia('(prefers-color-scheme: dark)');
  const systemDark = ref(media.matches);
  const update = () => {
    systemDark.value = media.matches;
  };
  media.addEventListener('change', update);
  onScopeDispose(() => media.removeEventListener('change', update));
  const dark = ref(false);
  watchEffect(() => {
    dark.value = apply(mode.value, systemDark.value);
  });
  const themeOverrides = computed<GlobalThemeOverrides>(() => {
    // Naive's colour interpolation requires resolved colours for its legacy form controls.
    const styles = getComputedStyle(document.documentElement);
    const color = (name: string) => styles.getPropertyValue('--' + name).trim();
    const accent = color('accent');
    return {
      common: {
        primaryColor: accent,
        primaryColorHover: color('fg'),
        primaryColorPressed: accent,
        primaryColorSuppl: accent,
        textColorBase: color('fg'),
        borderColor: color('line'),
        dividerColor: color('line'),
        bodyColor: color('canvas'),
        cardColor: color('surface'),
        modalColor: color('surface'),
        popoverColor: color('surface'),
        inputColor: color('field'),
        borderRadius: '8px',
        fontFamily: 'system-ui, sans-serif',
      },
      Button: {
        textColorPrimary: dark.value ? '#202020' : '#fff',
        textColorHoverPrimary: color('on-accent'),
        textColorPressedPrimary: color('on-accent'),
      },
    };
  });
  return {
    naiveTheme: computed(() => (dark.value ? darkTheme : null)),
    themeOverrides,
    setMode: (value: ThemePreference) => {
      mode.value = value;
    },
  };
}
