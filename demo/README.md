# CloudBox product demo

The ~30 s demo video in the main README (`docs/demo.gif`) and the 1920×1080 MP4 for LinkedIn.
Everything here is separate from the app: its own `package.json`, outside the pnpm workspace.

- `record/` — [Playwright](https://playwright.dev) scripts that drive the **live** app and record
  each scene as a sharp 2× clip (Chrome DevTools screencast frames, encoded with ffmpeg).
- `video/` — the [HyperFrames](https://hyperframes.heygen.com) project: `index.html` places the
  clips in a browser window and adds captions, zooms, the download callout, the AWS stack and the
  closing screen, animated with GSAP.
- `og-image/` — the social preview image shown when someone shares the app's link: an HTML page
  that Playwright screenshots into `apps/web/public/og-image.png`.

The app is never modified. The recording only hides the signed-in email in the header
(`visibility: hidden`, personal data) and draws a mouse pointer, which headless browsers lack.

## Re-recording and rendering

Needs Node 22+ and ffmpeg.

```bash
cd demo
npm install                 # Playwright, HyperFrames, GSAP (copied into video/assets/vendor)
npx playwright install chromium
python3 record/make-files.py   # demo files: assets/files/
npm run login               # a browser opens: sign in yourself; the session goes to .auth/ (gitignored)
npm run record              # resets the demo data in that account, records video/assets/clips/*.mp4
```

```bash
cd video
npx hyperframes preview     # Studio at http://localhost:3002, to review
npx hyperframes check       # lint + runtime checks
npx hyperframes render --output ../renders/cloudbox-demo.mp4 --fps 30 --quality high
```

The README GIF (960 px, 10 fps, ~4 MB):

```bash
ffmpeg -i renders/cloudbox-demo.mp4 -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle" ../docs/demo.gif
```

The social preview image (needs internet, for the Inter font; no login):

```bash
npm run og-image
```

Delete `.auth/` when you're done: it holds the account's Cognito tokens.

Set `HYPERFRAMES_NO_TELEMETRY=1` to turn off HyperFrames' usage telemetry.
