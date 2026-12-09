// Opens a visible browser on the live app so YOU can sign in.
// When the signed-in view appears, the session (Amplify keeps the Cognito tokens in
// localStorage) is saved to demo/.auth/state.json, gitignored, so the recording can run
// without typing any password. Delete that file when the demo is done.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { ACCOUNT_FILE, APP_URL, EMAIL_SELECTOR, STATE_FILE } from './config.mjs';

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
await page.goto(APP_URL);

console.log('Sign in in the browser window (waiting up to 5 minutes)…');
await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 5 * 60_000 });
const email = (await page.locator(EMAIL_SELECTOR).textContent())?.trim();
if (!email) throw new Error('Could not read the signed-in account from the header.');

await mkdir(new URL('../.auth/', import.meta.url), { recursive: true });
await context.storageState({ path: STATE_FILE });
await writeFile(ACCOUNT_FILE, email);
console.log(`Signed in as ${email}. Session saved to demo/.auth/ (gitignored).`);
await browser.close();
