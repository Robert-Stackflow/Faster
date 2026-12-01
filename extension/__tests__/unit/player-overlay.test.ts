import { describe, expect, it } from 'vitest';
import { playerMediaCandidates } from '@/lib/media/player-overlay';
import type { MediaCandidate } from '@/lib/schema';

const frame = { tabId: 42, frameId: 3, documentId: 'player-document' };
const manifest = 'https://media.example.test/main.m3u8';
const item: MediaCandidate = {
  ...frame,
  id: '00000000-0000-4000-8000-000000000001',
  frameUrl: 'https://media.example.test/player',
  pageUrl: 'https://example.test/watch',
  url: manifest,
  kind: 'hls',
  title: 'A video',
  filename: 'main.m3u8',
  mime: 'application/vnd.apple.mpegurl',
  method: 'GET',
  size: null,
  evidence: 'network',
  firstSeen: 1,
  lastSeen: 1,
};

describe('player overlay source binding', () => {
  it('matches the current manifest without exposing another player or an earlier navigation', () => {
    const otherPlayer = { ...item, url: 'https://media.example.test/another.m3u8' };
    const otherFrame = { ...item, frameId: 7 };
    const formerDocument = { ...item, documentId: 'earlier-document' };
    expect(
      playerMediaCandidates(
        [otherPlayer, otherFrame, formerDocument, item],
        frame,
        manifest,
        false,
      ),
    ).toEqual([item]);
  });

  it('accepts known tracks for a sole blob player while dropping individual segments', () => {
    const segment = { ...item, kind: 'fragment' as const, ranged: false };
    const track = { ...item, kind: 'fragment' as const, ranged: true };
    const blob = 'blob:https://media.example.test/unique';
    expect(playerMediaCandidates([item, segment, track], frame, blob, true)).toEqual([item, track]);
    expect(playerMediaCandidates([item, segment, track], frame, blob, false)).toEqual([]);
  });
});
