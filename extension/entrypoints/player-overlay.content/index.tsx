import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Accordion, Button, Select, Spinner, UIProvider } from '@robert-stackflow/oneui';
import { ChevronDown, Download } from 'lucide-react';
import { browser } from 'wxt/browser';
import { z } from '@/lib/validation';
import { parseDownloadSettings } from '@/lib/schema';
import { parseDesktopActionResponse } from '@/lib/desktop';
import { mediaSiteAllowed } from '@/lib/media/rules';
import { mediaFailureKey, mediaSize, mediaTrackLabel } from '@/lib/media/presentation';
import { selectionError, type MediaSelection } from '@/lib/media/contracts';
import {
  PlayerMediaCommandSchema,
  PlayerMediaItemsSchema,
  type PlayerMediaItem,
} from '@/lib/media/player-overlay';
import base from '@robert-stackflow/oneui/styles/base.css?inline';
import minimal from '@robert-stackflow/oneui/styles/minimal.css?inline';
import './overlay.css';

type Command = z.infer<typeof PlayerMediaCommandSchema>;
type Action = Command extends infer T
  ? T extends Command
    ? Omit<T, 'type' | 'source' | 'singlePlayer'>
    : never
  : never;
const responseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: PlayerMediaItemsSchema }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
// The dynamic keys are produced by mediaFailureKey, which only returns catalog entries.
const t = (key: string) =>
  browser.i18n.getMessage(key as Parameters<typeof browser.i18n.getMessage>[0]);
const locale = browser.i18n.getUILanguage();
const isStream = (item: PlayerMediaItem) => ['hls', 'dash', 'collection'].includes(item.kind);

function VideoDownload({ host, container }: { host: HTMLElement; container: HTMLElement }) {
  const [video, setVideo] = useState<HTMLVideoElement>();
  const [source, setSource] = useState('');
  const [point, setPoint] = useState<{
    top: number;
    right: number;
    maxWidth: number;
    above: boolean;
  }>();
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PlayerMediaItem[]>([]);
  const [selected, setSelected] = useState('');
  const [selection, setSelection] = useState<MediaSelection>();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const active =
    items.find((item) => item.id === selected) ??
    items.find((item) => item.kind !== 'fragment' && item.kind !== 'subtitle') ??
    items[0];
  const presentation = active?.presentation;
  const menu = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const configure = (value: unknown) => {
      const prefs = parseDownloadSettings(value).mediaDiscovery;
      setEnabled(mediaSiteAllowed(prefs, location.href));
    };
    const changed: Parameters<typeof browser.storage.local.onChanged.addListener>[0] = (
      changes,
    ) => {
      if (changes.settings) configure(changes.settings.newValue);
    };
    browser.storage.local.onChanged.addListener(changed);
    void browser.storage.local
      .get('settings')
      .then((data) => configure(data.settings))
      .catch(() => undefined);
    return () => browser.storage.local.onChanged.removeListener(changed);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setVideo(undefined);
      setOpen(false);
      return;
    }
    function pointAt(event: PointerEvent) {
      if (open || event.composedPath().includes(host)) return;
      const hovered = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((node): node is HTMLVideoElement => node instanceof HTMLVideoElement);
      setVideo(hovered);
    }
    function focus(event: FocusEvent) {
      if (event.target instanceof HTMLVideoElement) setVideo(event.target);
    }
    function outside(event: PointerEvent) {
      if (!event.composedPath().includes(host)) setOpen(false);
    }
    document.addEventListener('pointerover', pointAt, true);
    document.addEventListener('focusin', focus, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('pointerover', pointAt, true);
      document.removeEventListener('focusin', focus, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [enabled, host, open]);

  useEffect(() => {
    if (!video) {
      setPoint(undefined);
      return;
    }
    function place() {
      if (!video?.isConnected) {
        setVideo(undefined);
        return;
      }
      const rect = video.getBoundingClientRect();
      if (
        document.fullscreenElement ||
        rect.width < 180 ||
        rect.height < 80 ||
        rect.bottom < 44 ||
        rect.top > innerHeight - 44 ||
        rect.right < 160 ||
        rect.left > innerWidth
      ) {
        setPoint(undefined);
        return;
      }
      const right = Math.max(8, innerWidth - rect.right + 8);
      const top = Math.max(8, rect.top + 8);
      const next = { top, right, maxWidth: innerWidth - right - 8, above: top > innerHeight * 0.5 };
      setPoint((old) =>
        old?.top === next.top &&
        old.right === right &&
        old.maxWidth === next.maxWidth &&
        old.above === next.above
          ? old
          : next,
      );
      setSource(video.currentSrc || video.src);
    }
    const observer = new ResizeObserver(place);
    observer.observe(video);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { capture: true, passive: true });
    video.addEventListener('loadedmetadata', place);
    document.addEventListener('fullscreenchange', place);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      video.removeEventListener('loadedmetadata', place);
      document.removeEventListener('fullscreenchange', place);
    };
  }, [video]);

  async function request(action: Action, expected = generation.current) {
    setBusy(true);
    setError('');
    try {
      const raw: unknown = await browser.runtime.sendMessage({
        type: 'MEDIA_PLAYER_OVERLAY',
        source,
        singlePlayer: document.querySelectorAll('video').length === 1,
        ...action,
      });
      const response = responseSchema.parse(raw);
      if (!response.ok) throw new Error(response.error);
      if (expected === generation.current) {
        if (action.action === 'workspace') setOpen(false);
        else setItems(response.data);
      }
    } catch (failure) {
      if (expected === generation.current)
        setError(mediaFailureKey(failure instanceof Error ? failure.message : 'operation_failed'));
    } finally {
      if (expected === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (!open || !source) return;
    const expected = ++generation.current;
    setItems([]);
    setSelected('');
    setSelection(undefined);
    setOptionsOpen(false);
    void request({ action: 'list' }, expected);
    return () => {
      generation.current++;
    };
  }, [open, source]);
  useEffect(() => {
    setSelection(presentation?.defaults);
  }, [active?.id, presentation?.defaults]);
  useEffect(() => {
    if (!open || busy || error || !active || !isStream(active)) return;
    if (active.state === 'idle') {
      void request({ action: 'probe', candidateId: active.id });
    } else if (active.state === 'probing') {
      const timer = window.setTimeout(
        () => void request({ action: 'poll', candidateId: active.id }),
        800,
      );
      return () => clearTimeout(timer);
    }
  }, [active, open, busy, error, source]);
  useEffect(() => {
    if (open) menu.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    control.current?.querySelector('button')?.focus();
  }

  function submit(event: MouseEvent<HTMLButtonElement>) {
    if (!event.nativeEvent.isTrusted || !active) return;
    if (!isStream(active)) void request({ action: 'download', candidateId: active.id });
    else if (selection && presentation)
      void request({ action: 'submit', candidateId: active.id, selection });
    else void request({ action: 'probe', candidateId: active.id });
  }

  async function openDesktop(event: MouseEvent<HTMLButtonElement>, start: boolean) {
    if (!event.nativeEvent.isTrusted) return;
    const expected = generation.current;
    setBusy(true);
    try {
      const response = parseDesktopActionResponse(
        await browser.runtime.sendMessage({ type: start ? 'START_DESKTOP' : 'OPEN_DESKTOP' }),
      );
      if (!response.ok) throw new Error(response.error);
      if (expected !== generation.current) return;
      if (start && active && isStream(active)) {
        await request({ action: 'probe', candidateId: active.id }, expected);
      } else {
        setError('');
      }
    } catch {
      if (expected === generation.current) setError('media_connection');
    } finally {
      if (expected === generation.current) setBusy(false);
    }
  }

  if (!enabled || !point || !source) return null;
  const selectedVideo = presentation?.tracks.find((track) => track.id === selection?.videoId);
  const selectionSummary =
    selection && presentation
      ? [
          ...[selection.videoId, selection.audioId]
            .map((id) => presentation.tracks.find((track) => track.id === id))
            .filter((track) => track !== undefined)
            .map((track) => mediaTrackLabel(track, locale, t('media_includes_audio'))),
          selection.format.toUpperCase(),
        ].join(' · ')
      : '';
  const failure = error || (active?.state === 'failed' ? mediaFailureKey(active.error ?? '') : '');
  const choices = [
    {
      key: 'videoId',
      label: 'media_video',
      empty: 'media_no_video',
      tracks:
        presentation?.tracks.filter((track) => track.type === 'video' || track.type === 'muxed') ??
        [],
    },
    {
      key: 'audioId',
      label: 'media_audio',
      empty: 'media_no_audio',
      tracks:
        presentation?.tracks.filter(
          (track) => track.type === 'audio' || (!selectedVideo && track.type === 'muxed'),
        ) ?? [],
    },
    {
      key: 'subtitleId',
      label: 'media_subtitles',
      empty: 'media_no_subtitles',
      tracks: presentation?.tracks.filter((track) => track.type === 'subtitle') ?? [],
    },
  ] as const;
  return (
    <div
      className="media-floating"
      style={{ top: point.top, right: point.right, maxWidth: point.maxWidth }}
      data-side={point.above ? 'above' : 'below'}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !event.defaultPrevented) close();
      }}
    >
      <div ref={control} className="media-floating__trigger">
        <Button
          size="small"
          variant="primary"
          aria-expanded={open}
          onClick={(event) => {
            if (event.nativeEvent.isTrusted) setOpen(!open);
          }}
        >
          <Download size={14} /> {t('media_download')} <ChevronDown size={12} />
        </Button>
      </div>
      {open && (
        <div
          className="media-floating__panel"
          style={{ maxInlineSize: point.maxWidth }}
          ref={menu}
          tabIndex={-1}
          role="region"
          aria-label={t('media_sources')}
        >
          {items.length > 1 && (
            <Select
              label={t('media_sources')}
              value={active?.id ?? ''}
              portalContainer={container}
              options={items.map((item) => ({
                value: item.id,
                label: [
                  item.variant || item.title || item.kind.toUpperCase(),
                  item.size === null ? '' : mediaSize(item.size, locale, ''),
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))}
              onChange={setSelected}
            />
          )}
          {active && items.length === 1 && (
            <strong className="media-floating__title">
              {active.title || active.kind.toUpperCase()}
            </strong>
          )}
          {selectionSummary && <p>{selectionSummary}</p>}
          {presentation && selection && (
            <Accordion title={t('media_options')} open={optionsOpen} onChange={setOptionsOpen}>
              <div className="media-floating__choices">
                {choices
                  .filter(
                    ({ tracks, key }) =>
                      tracks.length && !(key === 'audioId' && selectedVideo?.type === 'muxed'),
                  )
                  .map(({ key, label, empty, tracks }) => (
                    <label key={key}>
                      <span>{t(label)}</span>
                      <Select
                        label={t(label)}
                        value={selection[key] ?? ''}
                        portalContainer={container}
                        options={[
                          { value: '', label: t(empty) },
                          ...tracks.map((track) => ({
                            value: track.id,
                            label: mediaTrackLabel(track, locale, t('media_includes_audio')),
                          })),
                        ]}
                        onChange={(value) =>
                          setSelection((current) => {
                            if (!current) return current;
                            const next = { ...current, [key]: value || null };
                            if (
                              key === 'videoId' &&
                              (tracks.find((track) => track.id === value)?.type === 'muxed' ||
                                presentation.tracks.find((track) => track.id === next.audioId)
                                  ?.type === 'muxed')
                            )
                              next.audioId = null;
                            return next;
                          })
                        }
                      />
                    </label>
                  ))}
                {presentation.formats.length > 1 && (
                  <label>
                    <span>{t('media_format')}</span>
                    <Select
                      label={t('media_format')}
                      value={selection.format}
                      portalContainer={container}
                      options={presentation.formats.map((value) => ({
                        value,
                        label: value.toUpperCase(),
                      }))}
                      onChange={(value) => {
                        const format = presentation.formats.find((item) => item === value);
                        if (format === 'vtt')
                          setSelection({
                            ...selection,
                            format,
                            videoId: null,
                            audioId: null,
                            subtitleId:
                              selection.subtitleId ??
                              presentation.tracks.find((track) => track.type === 'subtitle')?.id ??
                              null,
                          });
                        else if (format) setSelection({ ...selection, format });
                      }}
                    />
                  </label>
                )}
              </div>
            </Accordion>
          )}
          {(busy || active?.state === 'probing') && (
            <div className="media-floating__status" role="status">
              <Spinner size={16} label={t('media_loading')} />
            </div>
          )}
          {failure && <p role="alert">{t(failure)}</p>}
          {!busy && !error && !items.length && <p role="status">{t('media_none')}</p>}
          {!busy &&
            (!items.length || failure === 'media_ambiguous' || failure === 'media_expired') && (
              <Button
                size="small"
                variant="secondary"
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) void request({ action: 'workspace' });
                }}
              >
                {t('resources_expand')}
              </Button>
            )}
          {active && active.state !== 'probing' && (
            <div className="media-floating__actions">
              {active.state === 'sent' && <p role="status">{t('media_submitted')}</p>}
              <Button
                size="small"
                disabled={
                  busy ||
                  Boolean(presentation && selection && selectionError(presentation, selection))
                }
                onClick={(event) => {
                  if (failure === 'media_connection' || active.state === 'sent') {
                    void openDesktop(event, failure === 'media_connection');
                  } else submit(event);
                }}
              >
                {t(
                  failure === 'media_connection' || active.state === 'sent'
                    ? 'popup_action_open'
                    : isStream(active) && !presentation
                      ? 'media_inspect'
                      : presentation?.live
                        ? 'media_record'
                        : 'media_download',
                )}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  matchOriginAsFallback: true,
  runAt: 'document_idle',
  cssInjectionMode: 'ui',
  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: 'faster-media-download',
      mode: 'closed',
      position: 'overlay',
      zIndex: 2147483000,
      anchor: 'body',
      css: `${base}\n${minimal}`.replaceAll(':root', '[data-faster-theme]'),
      isolateEvents: ['keydown', 'keyup', 'click', 'pointerdown'],
      onMount(container, _, host) {
        container.dataset.fasterTheme = '';
        container.dataset.uiTheme = 'minimal';
        const system = matchMedia('(prefers-color-scheme: dark)');
        const update = () => {
          container.dataset.theme = system.matches ? 'dark' : 'light';
        };
        update();
        system.addEventListener('change', update);
        const root = createRoot(container);
        root.render(
          <UIProvider locale={locale.startsWith('zh') ? locale : 'en'}>
            <VideoDownload host={host} container={container} />
          </UIProvider>,
        );
        return () => {
          system.removeEventListener('change', update);
          root.unmount();
        };
      },
      onRemove(dispose) {
        dispose?.();
      },
    });
    ui.mount();
  },
});
