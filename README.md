# NB Fitness Tracker

A mobile web app (PWA) for tracking your A1 / A2 / A3 workout rotation — built from
"Nick Bell Progress Tracker.xlsx". All 28 of your logged sessions (Aug–Dec 2026) are
pre-loaded. No account, no server, no reminders — your data lives in your phone's browser.

## Files
| File | Purpose |
|---|---|
| `index.html` | App shell |
| `app.js` | All app logic |
| `styles.css` | Styling (dark, mobile-first) |
| `seed-data.js` | Your workout history, converted from the spreadsheet |
| `manifest.webmanifest` + icons | Lets it install to your home screen |
| `sw.js` | Offline caching (works once hosted) |

## Features
- **Quick log**: pick A1/A2/A3 (the app suggests the next one in rotation), tick warmups,
  mark each exercise Completed/Skipped/DNF, enter weight + reps per set. Last-used weight
  is pre-filled. Cooldowns at the end.
- **Multiple sets** per exercise with per-set notes.
- **Rest timer** with beep + vibration (default set in Settings).
- **Dashboard**: workouts this week, current & longest streak (a streak week = 3+ workouts),
  recent weight changes, next-up routine, latest workout.
- **History**: browse/filter past workouts; tap to view, **edit, or delete any session**.
- **Progress**: weight/rep progression chart per exercise + last-3-sessions comparison table
  (like your spreadsheet's "Recent Workouts" sheets).
- **Editable templates**: add/remove/reorder exercises in A1/A2/A3 (or add new routines),
  manage warmup/cooldown option lists and the exercise library. History is never rewritten.
- **Backups**: JSON backup/restore, CSV export, Excel export. The dashboard gently suggests
  a backup weekly (can be turned off in Settings — never a notification/reminder).

## Getting it on your phone
The app must be served over `http(s)` for full functionality (offline mode, install).
Pick ONE option:

### Option A — Netlify Drop (easiest, free, no account needed for a quick try)
1. On a computer, go to https://app.netlify.com/drop
2. Drag this whole folder onto the page. You get a URL like `https://something.netlify.app`.
3. Open that URL on your phone.

### Option B — GitHub Pages (free, permanent)
1. Create a GitHub repo, upload all files in this folder.
2. Repo Settings → Pages → deploy from branch (root).
3. Open the given URL on your phone.

### Option C — Your own computer (same Wi-Fi)
1. In this folder run: `python3 -m http.server 8080`
2. On your phone (same Wi-Fi) open: `http://<your-computer-ip>:8080`

### Install to home screen
- **iPhone (Safari)**: Share button → "Add to Home Screen".
- **Android (Chrome)**: menu ⋮ → "Add to Home screen" (or the install prompt).

## Important: back up!
Data is stored in the browser on whichever device you use. Clearing browser data / site
data wipes it. Use **More → Download Backup (JSON)** regularly (the app suggests it
weekly), and **Restore (JSON)** to bring it back on any device/browser.

## Notes
- Excel export loads a small library from the internet (SheetJS CDN); CSV export works offline.
- To reset everything to the spreadsheet seed: Settings → Danger Zone → Erase all data.
