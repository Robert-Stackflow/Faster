export interface PageResource {
  url: string;
  name: string;
  kind: 'link' | 'image' | 'document';
}

/** Executed in the active tab's isolated world; keep the function self-contained. */
export function collectPageResources(): PageResource[] {
  const resources = new Map<string, PageResource>();
  for (const element of document.querySelectorAll<HTMLAnchorElement | HTMLImageElement>(
    'a[href], img',
  )) {
    const image = element instanceof HTMLImageElement;
    const raw = image ? element.currentSrc || element.src : element.href;
    if (!raw || (!image && element.getAttribute('href')?.trim().startsWith('#'))) continue;
    let url: URL;
    try {
      url = new URL(raw, document.baseURI);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    url.hash = '';
    const doc = /\.(pdf|docx?|xlsx?|pptx?|od[tpfs]|epub|rtf|csv|txt)$/i.test(url.pathname);
    const kind =
      image || /\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(url.pathname)
        ? 'image'
        : doc
          ? 'document'
          : 'link';
    const previous = resources.get(url.href);
    if (previous && previous.kind !== 'link') continue;
    const label = image ? element.alt : element.download || element.textContent;
    resources.set(url.href, {
      url: url.href,
      kind,
      name: label?.trim().slice(0, 180) || url.pathname.split('/').pop() || url.host,
    });
  }
  return [...resources.values()];
}
