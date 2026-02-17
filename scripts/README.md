# GEDCOM Conversion Script

Converts a GEDCOM family tree file into JSON for the globe visualization.

## Usage

```bash
# Auto-detect .ged file in data/
npm run convert

# Or specify a path
npm run convert -- data/my-family.ged
```

## What it does

1. **Parses GEDCOM** — reads the `.ged` file
2. **Extracts structured names** — given name, patronymic, surname, maiden name
3. **Loads overrides** — merges any manual corrections from `data/overrides/`
4. **Geocodes locations** — converts place names to coordinates via OpenStreetMap Nominatim
5. **Caches results** — saves geocoded coordinates to `data/processed/geocode-cache.json`
6. **Outputs JSON** — creates `data/processed/family-data.json`

## Notes

- Geocoding respects Nominatim's 1 request/second rate limit
- First run may take several minutes; subsequent runs use the cache
- Only individuals with at least one geocoded location appear on the globe
- The root person for generation numbering is auto-selected based on connectivity
