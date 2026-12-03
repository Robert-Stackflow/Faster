import { browser } from 'wxt/browser';

export type TransferIconState = { kind: 'active' | 'waiting' | 'paused'; percent?: number };

const colors = { active: '#9767e6', waiting: '#bd872b', paused: '#817691' };
const defaultPaths = { 16: '/icons/16.png', 32: '/icons/32.png' };
let logo: Promise<ImageBitmap> | undefined;

export async function setTransferIcon(state: TransferIconState | null) {
  if (!state) {
    await browser.action.setIcon({ path: defaultPaths });
    return;
  }
  logo ??= fetch(browser.runtime.getURL('/icon/faster.png'))
    .then((response) => response.blob())
    .then((image) => createImageBitmap(image));
  const image = await logo;
  const icons = Object.fromEntries(
    [16, 32].map((size) => {
      const canvas = new OffscreenCanvas(size, size);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Toolbar icon canvas is unavailable');
      const center = size / 2;
      const stroke = size * 0.09375;
      const radius = center - stroke / 2 - size * 0.03125;
      const inset = size * 0.175;
      const start = -Math.PI / 2;
      const fraction = (state.percent ?? 0) / 100;
      context.drawImage(image, inset, inset, size - 2 * inset, size - 2 * inset);
      context.lineWidth = stroke;
      context.lineCap = 'round';
      context.strokeStyle = colors[state.kind] + '59';
      context.beginPath();
      context.arc(center, center, radius, 0, 2 * Math.PI);
      context.stroke();
      if (fraction > 0) {
        context.strokeStyle = colors[state.kind];
        context.beginPath();
        context.arc(center, center, radius, start, start + 2 * Math.PI * fraction);
        context.stroke();
      }
      return [size, context.getImageData(0, 0, size, size)];
    }),
  );
  await browser.action.setIcon({ imageData: icons });
}
