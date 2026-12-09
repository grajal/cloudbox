import { fileURLToPath } from 'node:url';

export const APP_URL = 'https://cloudbox.jorgegrajal.dev';
export const STATE_FILE = fileURLToPath(new URL('../.auth/state.json', import.meta.url));
// The email of the account signed in at login (gitignored, never committed).
export const ACCOUNT_FILE = fileURLToPath(new URL('../.auth/account.txt', import.meta.url));
// The header shows the signed-in email. The recording hides it (personal data).
export const EMAIL_SELECTOR = 'header span.text-slate-600';
export const FILES_DIR = fileURLToPath(new URL('../assets/files/', import.meta.url));
export const RAW_DIR = fileURLToPath(new URL('../assets/raw/', import.meta.url));
export const CLIPS_DIR = fileURLToPath(new URL('../video/assets/clips/', import.meta.url));

// The browser window we record: the app's content is 768 px wide, so 1280×800 frames it
// well. deviceScaleFactor 2 captures 2560×1600 frames, sharp even when the video zooms in.
export const VIEWPORT = { width: 1280, height: 800 };
export const SCALE = 2;

// The demo account's starting point. record.mjs restores it before every take.
export const SEED = {
  folders: ['Projects', 'Photos', 'Invoices'],
  files: ['Q3-report.pdf', 'budget-2026.csv', 'old-notes.txt'],
};
