# Timekeeper

A small personal time tracker. Tap a category to start a timer, tap another to switch, and see where your week went.

**Open it: https://ask404.github.io/timekeeper/**

It is a web app meant to be installed on a phone's Home Screen. There is no account, no server, and nothing to pay for.

The idea comes from [solidtime](https://github.com/solidtime-io/solidtime), pared down to what one person needs: a timer, time entries, categories, and a summary. It shares no code with solidtime.

## What it does

- **Timer.** One tap on a category starts it. Tapping another category stops the first and starts the second. Add an optional note while it runs.
- **Entries.** Finished timers are listed by day. Tap one to change its category, note, or times, or to delete it (with undo). You can add an entry by hand, or restart an old one.
- **Summary.** Totals by week or month, a chart of each day, and a breakdown by category. Tap a day in the chart to see just that day.
- **Categories.** Add, rename, and recolor them in Settings. Removing a category that has entries archives it, so your history keeps its name.
- **Backups.** Save everything to a file, restore from one, or export a spreadsheet (CSV).
- Works offline, in light and dark mode.

## Your data

Everything is stored in the browser on your device and is never sent anywhere.

That also means the only copy is on your device. **Removing the app from your Home Screen deletes its data**, so use Settings → Save a backup now and then.

## Install on an iPhone

1. Open https://ask404.github.io/timekeeper/ in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Open Timekeeper from the Home Screen from then on.

Install before you start tracking. The Home Screen app keeps its own storage, separate from Safari, so entries made in a Safari tab do not carry over.

## Changing the app

There is no build step and there are no dependencies. The browser runs the files exactly as they are in this repo.

| File | What it holds |
| --- | --- |
| `index.html` | The page shell and tab bar |
| `styles.css` | All styling, with color tokens for light and dark at the top |
| `js/logic.js` | Time math, summaries, validation, backup and CSV. No browser APIs, fully tested |
| `js/store.js` | Saving and loading (IndexedDB) |
| `js/app.js` | The interface |
| `sw.js` | Offline support |
| `tools/make-icons.mjs` | Draws the app icons |

Run it on your computer, then open http://localhost:5173:

```bash
npm start
```

Run the tests:

```bash
npm test
```

Redraw the icons after editing `tools/make-icons.mjs`:

```bash
npm run icons
```

Two things to remember when adding features:

- If you add a file the app needs to run, add it to the `SHELL` list in `sw.js`, or it will not be available offline.
- This repo is public. Keep personal details, such as your own category names, out of the code. They belong in the app's data, which stays on your device.

### Publishing a change

Push to `main`. GitHub Pages serves the repo as it is, usually within a minute.

The installed app opens from its offline copy and checks for changes in the background. After a change it shows "A new version is ready" with a Reload button. If you miss it, closing and reopening the app picks up the new version.
