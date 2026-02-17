# Data Directory

Place your `.ged` (GEDCOM) file here, then run:

```bash
npm run convert
```

This generates `processed/family-data.json` which the app uses at runtime.

## Optional files

- `overrides/*.json` — manual corrections/additions (see `overrides/SCHEMA.json`)
- `names-ru.json` — English→Russian name translation dictionary
- `place-names-ru.json` — English→Russian place name segments

All personal data files (`.ged`, overrides, translations) are gitignored.
