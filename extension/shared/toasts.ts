import { inject, provide, type InjectionKey } from 'vue';
import { createElement } from 'react';
import { createToaster, ToastProvider, type ToastTone } from '@robert-stackflow/oneui';
import { useI18n } from './i18n/engine';

type ExtensionToast = (message: string, tone?: ToastTone, id?: string) => void;
const toastKey: InjectionKey<ExtensionToast> = Symbol('extension-toasts');

export function provideExtensionToasts() {
  const controller = createToaster();
  const notify: ExtensionToast = (message, tone, id) => {
    controller.notify(message, { tone, id, position: 'top-center' });
  };
  provide(toastKey, notify);
  return {
    toast: {
      success: (message: string) => notify(message, 'success'),
      info: (message: string) => notify(message, 'info'),
      warning: (message: string) => notify(message, 'warning'),
      error: (message: string) => notify(message, 'error'),
    },
    renderToasts: () => createElement(ToastProvider, { controller, children: null }),
  };
}

export function useCopyFeedback() {
  const notify = inject(toastKey);
  const { t } = useI18n();
  return async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify?.(t('clipboard_copied'), 'success', 'clipboard');
    } catch {
      notify?.(t('clipboard_copy_failed'), 'error', 'clipboard');
    }
  };
}
