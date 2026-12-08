# AREA-T: the open-data prospect tool (part 1)

Runs by hand on the IT laptop, once a month. It turns open place data (Overture Maps, OpenStreetMap,
optionally Foursquare Open Source Places) into candidate files per depot for the HQ import (AREA-1).
Zero rupiah: no paid service, no API key. No Google, no scraping, no reviews, ever.

Part 1 (this folder) covers `doctor`, `extract` and `build`. Part 2 adds the market aggregates for the
AI web, the Excel prototype and `all`.

## What never goes in git

Candidate files hold business names and phone numbers. Everything the tool writes lives under
`.area-data/` (gitignored). `gitignore` is guarded by `pipeline.test.mjs`: the test fails if `.area-data/`
is not ignored or if any `.ndjson`, `.pbf` or `.xlsx` is tracked outside `scripts/area/fixtures/`.
The CLI refuses an `--out` inside the repository other than `.area-data/`. The depots file is the HQ
export and carries bank accounts: delete it after each run.

## Prerequisites

- Node 24, about 5 GB free disk.
- The DuckDB CLI on the PATH: `winget install DuckDB.cli`. The tool calls it as a child process.
- The regions asset: copy `services/customer-service/src/infrastructure/geo/regions.json` from
  hydromart-digital to `.area-data/cache/regions.json`.
- The HQ "Ekspor depot" file as `.area-data/in/depots.csv` (CSV; an XLSX must be saved as CSV first).
  Only `code, name, ownershipType, lat, lng, serviceRadiusKm, areaLayanan` are read. Rows whose code starts
  with `DEMO-` (the Play reviewer depot) are skipped: kept, it stretched the bbox from Jakarta to Malang.
- `data/osmconf.ini` is GDAL's default OSM configuration. The DuckDB spatial build does not embed it, so the
  PBF extract passes it to `ST_Read` as `CONFIG_FILE`. Without it, every PBF read fails with "Could not parse
  configuration file for OSM import".

## Commands

```
npm run area -- doctor
npm run area -- extract [--sources overture,osm[,fsq]] [--bbox w,s,e,n] [--release 2026-11-18.0]
                        [--osm pbf|overpass] [--fsq DIR]
npm run area -- build   [--depots FILE] [--regions FILE] [--exclude-sources osm]
                        [--min-confidence 0.5] [--min-category-confidence 0.6]
                        [--max-rows 500] [--parts 1] [--allow-regions-mismatch]
npm run area -- aggregate              (after build: market-aggregates.csv + .meta.json for the AI web)
npm run area -- excel [--no-prospects] (after build: the 10-sheet prototype workbook)
npm run area -- all                    (extract, build, aggregate, excel: the monthly refresh)
```

`--out DIR` moves the data root (default `.area-data`). The default bbox is every depot's box plus 15 km.
`--osm overpass` is for dev runs only; the Geofabrik PBF is the compliant default.
Foursquare OS Places is off by default (it is gated, and Overture already carries Foursquare records).

First run: `doctor`, then `extract`, then `build`. `run-report.json` records the measured bytes and
seconds per source. The first real run was 8 Dec 2026 (DuckDB 2.0.1, Overture 2026-11-18.0 or newer,
Geofabrik java-latest). It needed the osmconf.ini, DEMO- and file-name fixes, and the PBF read took
about 10 minutes.

## Outputs

```
.area-data/raw/       overture.ndjson osm.ndjson fsq.ndjson manifest.json
.area-data/work/      businesses.ndjson            (names and phones, local only)
.area-data/out/       candidates/{fileStem(depotCode)}-01.csv, opportunity-01.csv, agen-galon-01.csv
                      unmapped-categories.csv, run-report.json
                      market-aggregates.csv, market-aggregates.meta.json
                      prototipe-area-YYYY-MM-DD.xlsx (names and phones: local only)
                      prototipe-area-YYYY-MM-DD-tanpa-prospek.xlsx (sheet 02 headers only: safe to share)
```

The AI web receives only `market-aggregates.csv`, its `.meta.json` (attributions, release, bbox, counts) and
`run-report.json`: no names, phones, ids or coordinates finer than the 1 km cell. Sheet 10 of the workbook
holds starting assumptions (all 0, marked "ASUMSI AWAL, ganti dengan hasil survei Tahap 1"); the owner types
the B2B price and the per-category numbers into the shaded cells and every formula recalculates.

Each depot file holds at most 500 rows, sorted by category priority, then distance, then name. HD depot
codes may hold spaces: the file name turns every character other than a letter, digit, `-` or `_` into `_`
(`BGR-Bojong Kulur` writes `BGR-Bojong_Kulur-01.csv`), and each row keeps the exact code in `ownerDepotCode`. A
business goes to the one depot that serves it; with none, it goes to `opportunity`; shops that resell
gallons go to `agen-galon` for the agen program. Competitors (depot air) and unmapped businesses count
in the report but are never candidates. The columns are exactly `CANDIDATE_COLUMNS` in `candidates.mjs`
(the AREA-1 import contract); every row carries `source` and `license`.

`unmapped-categories.csv` lists the source categories that matched no rule: extend
`data/category-map.json` from it, not the code. The category ids in `data/categories.json` are the
AREA-1 enum (`B2B_CATEGORY_IDS` in `categories.mjs`).

## Licences

Only these licences are accepted per record: CDLA-Permissive-2.0, Apache-2.0, CC0-1.0, ODbL-1.0
(`ALLOWED_LICENSES`). A record with any other or unknown licence is dropped as `unlicensed`.
AllThePlaces (store-locator data) is always excluded (owner rule; it cannot be included). OpenStreetMap rows are ODbL. They are
used for HQ, owned depots and, by the owner's decision of 8 Dec 2026, waralaba depots too: the ODbL share-alike
risk is accepted and the OSM attribution must stay. If that decision changes, `build --exclude-sources osm`
rebuilds the files without them. `run-report.json` carries the attribution line for every source used.

## Ported rules

Each port cites the hydromart-digital file and commit it mirrors, and has a test with the same vectors:
phone (`phone.mjs`), grid cell (`grid.mjs`), distance and serving depot (`geo.mjs`), region lookup
(`regions.mjs`). If one changes in hydromart-digital, change it here and its test.

## Monthly refresh

1. Export depots from HQ to `.area-data/in/depots.csv`; refresh `.area-data/cache/regions.json` if HD-20a changed.
2. `doctor`, then `all` (or `extract`, `build`, `aggregate`, `excel` one by one).
3. Hand the files in `out/candidates/` to HQ for the import; delete `in/depots.csv`.
