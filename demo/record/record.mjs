// Records the demo scenes from the LIVE app with the saved demo session (run `npm run login` first).
//
// - Before recording, it puts the demo account back to a known state (seed folders and files,
//   no "Q4 Reports", original names), so every take starts the same.
// - Each scene is captured with the Chrome DevTools screencast (sharp JPEG frames at 2x) instead
//   of Playwright's built-in video, which is heavily compressed. ffmpeg turns the frames into a
//   30 fps H.264 clip in video/assets/clips/.
// - The header's email is hidden (visibility: hidden), so no personal data is filmed.
// - Headless browsers draw no mouse pointer, so the page gets a small pointer overlay that follows
//   the real mouse events. It is a recording aid only; the app itself is not changed.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright';
import {
  ACCOUNT_FILE,
  APP_URL,
  CLIPS_DIR,
  EMAIL_SELECTOR,
  FILES_DIR,
  RAW_DIR,
  SCALE,
  SEED,
  STATE_FILE,
  VIEWPORT,
} from './config.mjs';

if (!existsSync(STATE_FILE)) throw new Error('No saved session: run `npm run login` first.');
const account = readFileSync(ACCOUNT_FILE, 'utf8').trim();

const browser = await chromium.launch();
const context = await browser.newContext({
  storageState: STATE_FILE,
  viewport: VIEWPORT,
  deviceScaleFactor: SCALE,
  acceptDownloads: true,
});
await context.addInitScript(pointerOverlay);
const page = await context.newPage();
page.on('dialog', (dialog) => void dialog.accept()); // the app's "Delete …?" confirm()
const cdp = await context.newCDPSession(page);

// ---------- helpers ----------

const pause = (ms) => page.waitForTimeout(ms);
const row = (name) => page.locator('li').filter({ hasText: name });
const rowNames = async () =>
  page
    .locator('ul > li')
    .evaluateAll((lis) =>
      lis.map((li) => (li.querySelector('button.flex-1, span.flex-1')?.textContent ?? '').trim()),
    );

let mouse = { x: VIEWPORT.width / 2, y: VIEWPORT.height - 60 };

/** Moves the pointer along an eased path, like a person would. */
async function moveTo(locator, { dx = 0, dy = 0, ms = 650 } = {}) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element not visible');
  const target = { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy };
  const steps = Math.max(8, Math.round(ms / 16));
  const from = { ...mouse };
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; // easeInOutCubic
    await page.mouse.move(from.x + (target.x - from.x) * e, from.y + (target.y - from.y) * e);
    await pause(16);
  }
  mouse = target;
}

async function click(locator, opts) {
  await moveTo(locator, opts);
  await pause(150);
  await page.mouse.down();
  await pause(90);
  await page.mouse.up();
}

async function goHome() {
  await page.goto(APP_URL);
  // Hide the signed-in email (personal data); visibility keeps the header layout identical.
  // Every scene starts after goHome(), and the app never reloads the page in between.
  await page.addStyleTag({ content: `${EMAIL_SELECTOR} { visibility: hidden !important; }` });
  await page.getByRole('button', { name: 'Sign out' }).waitFor();
  // Only ever touch the account chosen at login, and never film its email.
  const shown = (await page.locator(EMAIL_SELECTOR).textContent())?.trim();
  if (shown !== account) throw new Error('The session is not the account chosen at login.');
  if (await page.locator(EMAIL_SELECTOR).isVisible()) throw new Error('The email is not hidden.');
  await page.locator('ul, p:has-text("This folder is empty.")').first().waitFor();
  await page.mouse.move(mouse.x, mouse.y);
}

async function upload(fileName) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('label:has-text("Upload file")').click();
  await (await chooser).setFiles(path.join(FILES_DIR, fileName));
  await row(fileName).waitFor();
  await page.locator('label:has-text("Upload file")').waitFor(); // "Working…" is over
}

// ---------- the known starting state ----------

async function resetDemoData() {
  await goHome();
  let names = await rowNames();

  // Undo the previous take.
  if (names.includes('Q4 Reports')) {
    await row('Q4 Reports').getByRole('button', { name: 'Q4 Reports' }).click();
    await page.locator('ul, p:has-text("This folder is empty.")').first().waitFor();
    while ((await page.locator('ul > li').count()) > 0) {
      await page.locator('ul > li').first().getByRole('button', { name: 'Delete' }).click();
      await pause(1200);
    }
    await goHome();
    await row('Q4 Reports').getByRole('button', { name: 'Delete' }).click();
    await row('Q4 Reports').waitFor({ state: 'detached' });
  }
  if (names.includes('budget-2026-final.csv')) {
    await row('budget-2026-final.csv').getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('New name').fill('budget-2026.csv');
    await page.getByRole('button', { name: 'Save' }).click();
    await row('budget-2026.csv').waitFor();
  }

  // Seed what is missing.
  names = await rowNames();
  for (const folder of SEED.folders.filter((f) => !names.includes(f))) {
    await page.getByLabel('New folder name').fill(folder);
    await page.getByRole('button', { name: 'Create folder' }).click();
    await row(folder).waitFor();
  }
  for (const file of SEED.files.filter((f) => !names.includes(f))) await upload(file);
}

// ---------- screencast capture ----------

let frames = [];
let framesDir = '';
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  const file = path.join(framesDir, `f${String(frames.length).padStart(5, '0')}.jpg`);
  frames.push({ file, t: metadata.timestamp });
  await writeFile(file, Buffer.from(data, 'base64'));
  await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});

async function startClip(name) {
  framesDir = path.join(RAW_DIR, name);
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });
  frames = [];
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: VIEWPORT.width * SCALE,
    maxHeight: VIEWPORT.height * SCALE,
  });
  await page.mouse.move(mouse.x + 1, mouse.y); // forces a first frame
  await pause(300);
}

async function stopClip(name) {
  const end = Date.now() / 1000;
  await cdp.send('Page.stopScreencast');
  await pause(200);
  // Frames arrive only when something repaints, so each one lasts until the next.
  const list = frames.map((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : end;
    return `file '${f.file}'\nduration ${Math.max(0.001, next - f.t).toFixed(4)}`;
  });
  list.push(`file '${frames.at(-1).file}'`);
  const listFile = path.join(framesDir, 'list.txt');
  await writeFile(listFile, list.join('\n') + '\n');
  await mkdir(CLIPS_DIR, { recursive: true });
  const out = path.join(CLIPS_DIR, `${name}.mp4`);
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-vf',
    `scale=${VIEWPORT.width * SCALE}:${VIEWPORT.height * SCALE}:flags=lanczos,fps=30,format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '14',
    '-g',
    '30',
    '-movflags',
    '+faststart',
    out, // keyframe every 1 s: fast seeking in the Studio
  ]);
  console.log(`  ${name}.mp4  (${frames.length} frames, ${(end - frames[0].t).toFixed(1)} s)`);
}

// ---------- the scenes ----------

const scenes = {
  // The signed-in dashboard: usage bar, folders and files.
  async dashboard() {
    await goHome();
    await startClip('dashboard');
    await moveTo(page.getByText('of 1.0 GB used'), { ms: 900 });
    await pause(700);
    await moveTo(row('Projects').getByRole('button', { name: 'Projects' }), { dx: -20, ms: 900 });
    await pause(1200);
    await stopClip('dashboard');
  },

  // Create "Q4 Reports", open it, and see the breadcrumb.
  async folders() {
    await goHome();
    await startClip('folders');
    const input = page.getByLabel('New folder name');
    await click(input, { dx: -200 });
    await input.pressSequentially('Q4 Reports', { delay: 75 });
    await pause(300);
    await click(page.getByRole('button', { name: 'Create folder' }));
    await row('Q4 Reports').waitFor();
    await pause(700);
    await click(row('Q4 Reports').getByRole('button', { name: 'Q4 Reports' }), { dx: -30 });
    await page.getByText('This folder is empty.').waitFor();
    await moveTo(page.getByRole('navigation', { name: 'Breadcrumb' }), { dx: -300, ms: 700 });
    await pause(1300);
    await stopClip('folders');
  },

  // Upload a PDF into Q4 Reports; the usage bar grows.
  async upload() {
    // Continues from the folders scene: we are inside Q4 Reports.
    await startClip('upload');
    const label = page.locator('label:has-text("Upload file")');
    await moveTo(label);
    await pause(250);
    const chooser = page.waitForEvent('filechooser');
    await page.mouse.down();
    await pause(90);
    await page.mouse.up();
    await (await chooser).setFiles(path.join(FILES_DIR, 'Q4-summary.pdf'));
    await row('Q4-summary.pdf').waitFor();
    await pause(500);
    await moveTo(page.getByText('of 1.0 GB used'), { ms: 800 });
    await pause(1500);
    await stopClip('upload');
  },

  // Back to My files: rename, download and delete.
  async manage() {
    await startClip('manage');
    await click(page.getByRole('button', { name: 'My files' }));
    await row('budget-2026.csv').waitFor();
    await pause(500);
    await click(row('budget-2026.csv').getByRole('button', { name: 'Rename' }));
    const input = page.getByLabel('New name');
    await input.press('End');
    for (let i = 0; i < 4; i++) await input.press('ArrowLeft', { delay: 40 });
    await input.pressSequentially('-final', { delay: 80 });
    await pause(250);
    await click(page.getByRole('button', { name: 'Save' }));
    await row('budget-2026-final.csv').waitFor();
    await pause(500);
    // A real download starts; we don't wait for it to finish (nothing changes on screen).
    const download = page.waitForEvent('download').then((d) => d.cancel());
    await click(row('Q3-report.pdf').getByRole('button', { name: 'Download' }));
    await pause(700);
    await click(row('old-notes.txt').getByRole('button', { name: 'Delete' }));
    await row('old-notes.txt').waitFor({ state: 'detached' });
    await pause(1200);
    await stopClip('manage');
    await download;
  },
};

console.log('Resetting the demo data…');
await resetDemoData();
console.log('Recording:');
// The scenes run in order: each one continues where the previous one left off.
for (const scene of Object.values(scenes)) await scene();
await browser.close();

// ---------- injected into the page ----------

function pointerOverlay() {
  const install = () => {
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;' +
      'transform:translate(-100px,-100px);will-change:transform';
    el.innerHTML =
      '<div data-ring style="position:absolute;left:-14px;top:-14px;width:28px;height:28px;' +
      'border-radius:50%;background:rgba(37,99,235,.25);transform:scale(0);' +
      'transition:transform .25s ease-out,opacity .35s ease-out;opacity:0"></div>' +
      '<svg width="22" height="22" viewBox="0 0 24 24" style="position:absolute;left:-3px;top:-2px;' +
      'filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))"><path d="M4 2l15 11-6.5 1.2L9.6 21z" ' +
      'fill="#0f172a" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(el);
    const ring = el.querySelector('[data-ring]');
    addEventListener(
      'mousemove',
      (e) => {
        el.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
      },
      true,
    );
    addEventListener(
      'mousedown',
      () => {
        ring.style.transition = 'none';
        ring.style.transform = 'scale(.4)';
        ring.style.opacity = '1';
        requestAnimationFrame(() => {
          ring.style.transition = 'transform .35s ease-out,opacity .45s ease-out';
          ring.style.transform = 'scale(1.4)';
          ring.style.opacity = '0';
        });
      },
      true,
    );
  };
  if (document.documentElement) install();
  else addEventListener('DOMContentLoaded', install);
}
