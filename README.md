# PulseChime — Repeating Interval & Talking Clock Timer

A zero-dependency static web application that runs a repeating interval timer:

- **Select any interval duration** via quick presets (`10s`, `1m`, `5m`, `10m`, `15m`, `30m`, `1h`) or custom `HH:MM:SS` inputs.
- **Continuous loop until stopped**: when an interval finishes, the alarm sounds, the interval is logged, and the next countdown starts automatically until you click **Stop**.
- **Named Reminder Timers**: add one or more custom timers with a title and duration (one-shot or repeating) to sound the alarm and speak both the current time and `"Time to <title>"` aloud.
- **Loud alarm & spoken current time**: uses the Web Audio API for customizable alarm tones and `window.speechSynthesis` to speak the current local time aloud at full volume.
- **Drift-resistant timing**: tracks wall-clock target deadlines so countdowns stay accurate even if the browser throttles background tabs.

## Run Locally

Open `index.html` directly in any modern browser, or serve the folder locally:

```bash
npx serve .
```

## Run Tests

```bash
node --test tests/timer-core.test.js
```

## GitHub Pages Deployment

This repository includes `.github/workflows/pages.yml` to publish the static site automatically on every push to `main` (or `master`). Enable **Settings → Pages → Source: GitHub Actions** (or **Deploy from a branch**).
