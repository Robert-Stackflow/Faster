import type { MediaCandidate } from '@/lib/schema';
import { z } from '@/lib/validation';
import { MediaPresentationSchema, MediaSelectionSchema } from './contracts';

const target = {
  source: z.string().min(1).max(16_384),
  singlePlayer: z.boolean(),
};
const candidate = { ...target, candidateId: z.uuid() };

export const PlayerMediaCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ type: z.literal('MEDIA_PLAYER_OVERLAY'), action: z.literal('list'), ...target }),
  z.strictObject({
    type: z.literal('MEDIA_PLAYER_OVERLAY'),
    action: z.literal('workspace'),
    ...target,
  }),
  ...(['probe', 'poll', 'download'] as const).map((action) =>
    z.strictObject({
      type: z.literal('MEDIA_PLAYER_OVERLAY'),
      action: z.literal(action),
      ...candidate,
    }),
  ),
  z.strictObject({
    type: z.literal('MEDIA_PLAYER_OVERLAY'),
    action: z.literal('submit'),
    ...candidate,
    selection: MediaSelectionSchema,
  }),
]);

export const PlayerMediaItemsSchema = z.array(
  z.strictObject({
    id: z.uuid(),
    title: z.string(),
    kind: z.enum(['file', 'hls', 'dash', 'fragment', 'subtitle', 'collection']),
    size: z.number().nullable(),
    variant: z.string().optional(),
    state: z.enum(['idle', 'probing', 'ready', 'sent', 'failed']),
    presentation: MediaPresentationSchema.optional(),
    error: z.string().optional(),
  }),
);
export type PlayerMediaItem = z.infer<typeof PlayerMediaItemsSchema>[number];

export function playerMediaCandidates<T extends MediaCandidate>(
  candidates: readonly T[],
  frame: { tabId: number; frameId: number; documentId?: string; url?: string },
  source: string,
  singlePlayer: boolean,
): T[] {
  const sourceUrl = source.split('#', 1)[0];
  const fromBlob = singlePlayer && source.startsWith('blob:');
  return candidates.filter((item) => {
    if (
      item.tabId !== frame.tabId ||
      item.frameId !== frame.frameId ||
      (frame.documentId && item.documentId !== frame.documentId) ||
      (!frame.documentId && item.frameUrl !== frame.url) ||
      item.method !== 'GET'
    )
      return false;
    if (!['file', 'hls', 'dash', 'collection', 'subtitle', 'fragment'].includes(item.kind))
      return false;
    if (!fromBlob) {
      return (
        item.url.split('#', 1)[0] === sourceUrl ||
        item.input?.manifests.some((manifest) => manifest.url.split('#', 1)[0] === sourceUrl)
      );
    }
    if (item.kind === 'fragment') return item.ranged === true;
    if (item.kind === 'file') return /^(audio|video)\//.test(item.mime);
    return true;
  });
}
