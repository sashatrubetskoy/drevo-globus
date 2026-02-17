# Drevo Globus

Visualize your family tree on an interactive 3D globe. Upload a GEDCOM file and see birth, death, and life event locations plotted with generation-based coloring, migration paths, and a collapsible family tree panel.

## Quick Start

```bash
# 1. Clone and install
git clone <repo-url>
cd drevo-globus
npm install

# 2. Get a free MapTiler key at https://cloud.maptiler.com/account/keys/
cp .env.example .env
# Edit .env and paste your key

# 3. Drop your GEDCOM file into the data/ folder
cp ~/path/to/my-family.ged data/

# 4. Convert GEDCOM to JSON (geocodes locations — may take a few minutes)
npm run convert

# 5. Run the app
npm run dev
```

Open http://localhost:5173 and explore your family on the globe.

## How It Works

1. **You provide** a `.ged` (GEDCOM) file — most genealogy software can export this
2. **The convert script** parses it, extracts people and places, geocodes locations via OpenStreetMap, and outputs `data/processed/family-data.json`
3. **The app** renders everything on a MapLibre GL globe with clustering, generation colors, and an interactive family tree panel

## Project Structure

```
data/
  *.ged                  ← your GEDCOM file goes here (gitignored)
  overrides/             ← optional manual corrections (gitignored, see SCHEMA.json)
  names-ru.json          ← optional Russian name translations (gitignored)
  place-names-ru.json    ← optional Russian place name translations (gitignored)
  processed/             ← generated output (gitignored)
scripts/
  convert-gedcom.js      ← GEDCOM → JSON pipeline
src/
  App.jsx                ← main application
  components/            ← family tree panel (ReactFlow)
  utils/                 ← path bundling algorithms
```

## Convert Script Options

```bash
# Auto-detects the first .ged file in data/
npm run convert

# Or specify a file explicitly
npm run convert -- path/to/my-family.ged
```

The script geocodes place names using the free OpenStreetMap Nominatim API (1 request/second). Results are cached in `data/processed/geocode-cache.json`, so subsequent runs are fast.

## Optional: Overrides

You can add manual corrections or extra data by creating JSON files in `data/overrides/`. See `data/overrides/SCHEMA.json` for the format. This is useful for:
- Adding locations not in the GEDCOM
- Correcting geocoding errors
- Adding people not in the original file
- Linking family relationships

## Optional: Russian Name Translations

If your GEDCOM uses Latin-transliterated Russian names, you can provide a `data/names-ru.json` dictionary to enable bilingual display. The app supports English/Russian language switching.

## Tech Stack

- **React** + **Vite** — frontend build
- **MapLibre GL** — 3D globe rendering
- **ReactFlow** (@xyflow/react) — family tree panel
- **MapTiler** — base map tiles (free tier available)
- **OpenStreetMap Nominatim** — geocoding (free, no key needed)
