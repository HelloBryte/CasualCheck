# The reference data

Everything CasualCheck knows about pay lives in `data/`. This document is for whoever opens it next July.

## Adding a financial year

When the Fair Work Commission publishes the Annual Wage Review determination for MA000003:

1. **Close the current rate set.** Open the newest file in `data/awards/MA000003/` and set `version.effectiveTo` to the day before the new rates start — `"2027-06-30"`.
2. **Copy it to the new effective date.** `cp 2026-07-01.json 2027-07-01.json`.
3. **Edit the new file:**
   - `version.effectiveFrom` — `"2027-07-01"`, matching the filename
   - `version.effectiveTo` — `null`, because it is now the current one
   - `version.label` — `"2027-28"`
   - `version.source` — the determination's citation, URL and today's date
   - `version.confidence` — `"published-determination"` if the figures come from the determination itself, `"derived-cross-checked"` if not
   - `classifications[].weeklyRate` and `.hourlyRate` — from clause 15.1 of the determination
4. **Run the tests.** `npm test`

Nothing under `src/` changes, and `tests/rate-versions.test.ts` fails if that ever stops being true.

Penalty multipliers, junior percentages and the minimum engagement only change when the Commission varies the award itself, which the Annual Wage Review does not do — it varies rates only.

### What the schema will catch

The load fails, naming the file and the field, if:

- `hourlyRate` is not `weeklyRate ÷ 38` rounded to the nearest cent
- a classification is missing a multiplier for any band, or quotes a band that does not exist
- a rate has more than two decimal places, or is written as a JSON number instead of a quoted string
- two rate sets overlap, or a gap is left between them
- the previous rate set is still open-ended when a later one starts
- junior brackets are out of order, or reach the adult age
- a band's `to` is at or before its `from`

`tests/data-integrity.test.ts` exercises each of these against a deliberately broken copy.

## Why rates are quoted strings

```json
"weeklyRate": "1068.40"
```

not

```json
"weeklyRate": 1068.40
```

`1068.40` is not exactly representable in binary floating point. Quoting it and parsing to integer cents means the value that comes out is the value that was typed. The schema rejects the unquoted form.

## The rate set format

```jsonc
{
  "award":   { "code": "MA000003", "title": "Fast Food Industry Award 2020" },

  "version": {
    "effectiveFrom": "2026-07-01",   // matches the filename
    "effectiveTo":   null,           // null means "current"
    "label":         "2026-27",
    "confidence":    "derived-cross-checked",
    "source":        { /* instrument, url, retrieved, derivation, crossCheckedAgainst */ },
    "notes":         "…"
  },

  "ordinaryHoursPerWeek": "38",
  "casualLoadingPercent": "25",

  // When a band applies. Highest priority among the matching bands wins, which
  // is how a public holiday overrides Saturday on a Saturday holiday.
  "bands": [
    { "id": "evening", "label": "…", "priority": 20,
      "rule": { "type": "day-time", "days": ["mon","tue","wed","thu","fri"],
                "from": "22:00", "to": "24:00" } },
    { "id": "public-holiday", "label": "Public holiday", "priority": 100,
      "rule": { "type": "public-holiday" } }
  ],

  // What each band costs, per classification. Sunday differs by level in this
  // award, so the multiplier lives here rather than on the band.
  "classifications": [
    { "id": "level-1", "name": "Fast food employee level 1",
      "weeklyRate": "1056.80", "hourlyRate": "27.81",
      "multipliers": {
        "ordinary":       { "permanent": "100", "casual": "125" },
        "sunday":         { "permanent": "125", "casual": "150" },
        "public-holiday": { "permanent": "225", "casual": "250" }
      } }
  ],

  "juniorRates":         { "adultFromAge": 21, "brackets": [ /* by maxAge */ ] },
  "minimumEngagement":   [ { "employmentTypes": ["casual"], "hours": "3", "clause": "11.3" } ],
  "ordinaryHoursLimits": { "maxHoursPerDay": "11", "maxHoursPerWeek": "38" },
  "overtime":            { "enginePricing": "flag-only", /* rates, for reference */ }
}
```

### Bands must tile the week

Every minute of every day has to match exactly one highest-priority `day-time` band. The Monday-to-Friday bands cover 00:00–06:00, 06:00–22:00 and 22:00–24:00; Saturday and Sunday each cover the whole day. A band that wraps midnight must be split in two — the schema rejects a `to` at or before its `from`.

`tests/data-integrity.test.ts` walks all 10,080 minutes of the week and asserts exactly one match for each.

### Casual multipliers are additive, not compounded

The award's casual column already includes the 25% loading, added in percentage points rather than multiplied: Saturday is 125% + 25% = **150%**, not 125% × 1.25 = 156.25%. The figures in `multipliers[].casual` are the award's own, so this is a transcription rather than a calculation. `casualLoadingPercent` is recorded for reference and is not used to derive anything.

## Public holiday calendars

`data/holidays/AU-VIC-2026.json`, one file per jurisdiction per year:

```jsonc
{
  "jurisdiction": "AU-VIC",
  "year": 2026,
  "source": { "authority": "…", "url": "…", "retrieved": "2026-08-15" },
  "holidays": [
    { "date": "2026-04-25", "name": "Anzac Day" },
    { "date": "2026-12-24", "name": "Christmas Eve (part-day)",
      "from": "19:00", "to": "24:00" },
    { "date": "2026-12-28", "name": "Boxing Day holiday",
      "note": "26 December 2026 falls on a Saturday" }
  ]
}
```

A holiday with no `from`/`to` covers the whole day. Holidays must be listed in date order and fall inside `year`.

Three Victorian details worth knowing before editing:

- **Anzac Day is not substituted.** When it falls on a weekend, Victoria does not move it — unlike Boxing Day, which does get a substitute weekday.
- **Christmas Eve and New Year's Eve are part-day holidays**, 7:00 pm to midnight. This is why `from`/`to` exist at all.
- **The AFL Grand Final Friday moves with the fixture** and is declared each year. It cannot be computed and must be confirmed annually.

A year with no calendar is an error rather than a silent "no holidays", so pricing a 2027 shift fails until `AU-VIC-2027.json` exists.

## Adding a jurisdiction

Drop in `AU-NSW-2026.json` and pass `--jurisdiction AU-NSW`. Nothing else changes — the engine only ever asks the registry which holiday windows cover a date.

Note that the award's *rates* are national; only the holiday calendar is state-specific.

## Adding another award

The schema is not specific to MA000003. A sibling directory — `data/awards/MA000004/` for the General Retail Industry Award — loads through the same code path, and `loadRegistry("MA000004")` will use it. Rate sets for different awards cannot be loaded together; the registry rejects that rather than mixing them.

What would need care is anything the retail award does that fast food does not, such as bands that vary by employment type rather than only by classification.
