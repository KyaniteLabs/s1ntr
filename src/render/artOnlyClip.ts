import type { Page } from 'playwright';
export type ClipBox = { x: number; y: number; width: number; height: number };
const HARNESS_CONTROLS = '[data-sinter-controls], #sinter-strudel-play, #sinter-strudel-status, #sinter-tone-status';
async function hideHarnessControls(page: Page): Promise<void> {
  await page.addStyleTag({ content: `${HARNESS_CONTROLS} { visibility: hidden !important; }` });
}
async function artStageBox(page: Page): Promise<ClipBox | null> {
  let largest: ClipBox | null = null;
  for (const frame of page.frames()) {
    const declared = frame.locator('[data-composition-id]').first();
    if (await declared.count()) {
      const box = await declared.boundingBox();
      if (box) return box;
    }
    const canvases = frame.locator('canvas');
    for (let i = 0, count = await canvases.count(); i < count; i++) {
      const box = await canvases.nth(i).boundingBox();
      if (box && box.width > 0 && box.height > 0 && (!largest || box.width * box.height > largest.width * largest.height)) largest = box;
    }
  }
  return largest;
}
function visibleClip(box: ClipBox, viewport: { width: number; height: number }): ClipBox | null {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const width = Math.min(viewport.width, box.x + box.width) - x;
  const height = Math.min(viewport.height, box.y + box.height) - y;
  return width >= 1 && height >= 1 ? { x, y, width, height } : null;
}
export async function artOnlyClip(page: Page, fallbackViewport: { width: number; height: number }): Promise<ClipBox | null> {
  await hideHarnessControls(page);
  const art = await artStageBox(page);
  return art ? visibleClip(art, page.viewportSize() ?? fallbackViewport) : null;
}
