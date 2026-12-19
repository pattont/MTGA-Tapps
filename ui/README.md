# Tapps Tracker Dashboard UI

React/Vite frontend for the local MTGA tracker dashboard. The Python tracker and SQLite analytics code remain in `src/mtga_tracker`; this app only consumes the local dashboard API.

Run these commands from `ui/`. Use Node 20.19+ on the 20.x line or Node 22.12+.

## Commands

```bash
npm ci
npm run dev
npx vitest run
npx tsc -b
npm run lint
npm run build
```

During development, Vite proxies `/api` requests to `http://127.0.0.1:8765`. If the tracker is already serving that port, use its server. Otherwise start the dashboard from the repository root with a separate database copy for testing.

```bash
venv/bin/python -m mtga_tracker.dashboard --db ./copy.sqlite3
```

## Production Serving

`npm run build` writes static assets to `ui/dist`. When that directory exists, `mtga_tracker.dashboard` serves the built app and exposes `/api/snapshot` from the local SQLite database.

The API chooses representative card metadata from local tracker tables. The browser
fetches card art from Scryfall and uses its batched API for missing mana costs,
seeding its cache from the local `card_mana` payload first. Mana symbols are bundled
for offline rendering. The unified Python app checks releases. The dashboard
reads local update status. See [Data & privacy](../README.md#data--privacy).

The Overview refreshes every 20 seconds while visible. The page sends the
last snapshot ETag for that view and reuses its data on HTTP 304. A new
filter or trend range starts a fresh read. Secondary routes use React lazy
imports through `importOrReload` so the shell can load first and recover
from replaced bundles. See [performance checks](../docs/PERFORMANCE.md).

Settings, annotations, Deck Finder jobs, collection export, and database reset
have explicit POST actions; analytics reads use GET endpoints. Rebuild `ui/dist`
after frontend changes because the Python server serves these generated assets.
