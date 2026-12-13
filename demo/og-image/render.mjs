// Renders index.html to the 1200×630 social preview image served by the web app.
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const PAGE_URL = new URL('./index.html', import.meta.url).href;
const OUTPUT = fileURLToPath(new URL('../../apps/web/public/og-image.png', import.meta.url));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(PAGE_URL, { waitUntil: 'load' });

  // Without Inter, the browser would silently fall back to another font.
  const fonts = await page.evaluate(() => document.fonts.load('700 68px Inter'));
  if (fonts.length === 0) throw new Error('Could not load the Inter font (are you online?)');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  await page.screenshot({ path: OUTPUT });
  console.log(`Saved ${OUTPUT}`);
} finally {
  await browser.close();
}
