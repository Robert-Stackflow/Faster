import { afterEach, expect, it } from 'vitest';
import { collectPageResources } from '@/lib/page-resources';

afterEach(() => document.body.replaceChildren());

it('collects ordinary HTTP resources once and keeps distinct signed queries', () => {
  document.body.innerHTML = `
    <a href="https://example.test/report.pdf#p=2">Report</a>
    <a href="https://example.test/report.pdf#p=9">Page nine</a>
    <img src="https://example.test/image.png" alt="Photo">
    <a href="https://example.test/download?key=a" download="archive.zip">Download</a>
    <a href="https://example.test/download?key=b">Second link</a>
    <a href="#local">Local</a><a href="mailto:a@example.test">Email</a>
    <a href="https://user:pass@example.test/private">Private</a>`;
  expect(collectPageResources().map(({ name, kind }) => [name, kind])).toEqual([
    ['Report', 'document'],
    ['Photo', 'image'],
    ['archive.zip', 'link'],
    ['Second link', 'link'],
  ]);
});
