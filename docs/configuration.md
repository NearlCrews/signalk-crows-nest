# Configuration

In the Signal K admin UI, open **Server, then Plugin Config**, find
"Crow's Nest", and enable the plugin. The defaults work for an
ActiveCaptain-only setup; opt in to the other sources from their cards. Saving
applies immediately: the plugin rebuilds its runtime and in-memory viewport
caches while retaining the on-disk data used for offline operation.

The configuration panel requires Signal K admin UI 2.26.0 or newer. On older
servers, the plugin falls back to the standard generated settings form.

## Plugin status and health

The **Plugin status** section at the top of the panel shows a source health
table and recent errors:

| Health state        | Meaning                                          |
| ------------------- | ------------------------------------------------ |
| `Reachable`         | The latest upstream list request succeeded.      |
| `Unreachable`       | The latest real upstream request failed.         |
| `Not yet contacted` | No request has completed during this plugin run. |

A freshness note below the table reads "Checked Ns ago" while polls succeed,
and switches to a warning, "Out of date", once three status polls in a row have
gone unanswered. Recent errors appear below the table; each carries a
"Show \<source\>" button that expands the Data sources section, scrolls to the
matching card, and moves focus to its heading button. Local cache and index
reads do not count as proof that an upstream is reachable.

## Status pills

Each data-source card header carries an enable toggle, a disclosure chevron,
and a compact live-status pill:

| Pill            | Meaning                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `✓ Healthy`     | The last upstream list fetch succeeded.                                                                                                      |
| `Idle`          | Awaiting the first request or skipping intentionally. When a reason applies, the label includes it (for example, `Idle: outside US waters`). |
| `! Fetching`    | A slow request exceeded the five-second aggregate deadline and is still filling the viewport cache.                                          |
| `× Unreachable` | The last real upstream request failed.                                                                                                       |

Expanding a card reveals the longer detail line (for example, "17 POIs in last
fetch, 5 minutes ago"). Disabled cards prefix their summary with "Disabled."
so an off source never reads as live.

## Data sources

The **Data sources** accordion contains one collapsible card per source. Each
card groups its settings into bordered fieldsets: import layers, refresh and
freshness, filters (when supported), and merge with ActiveCaptain.

| Source                        | Default   | Coverage           | Key settings and defaults                                                                                                                                                                                                                   |
| ----------------------------- | --------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ActiveCaptain                 | On (base) | Worldwide          | 13 POI-type toggles, minimum-rating filter (`0`, off), detail freshness (`24` hours), viewport refresh (`30` seconds). Selecting no POI types hides the chart notes layer; enabled safety alerts still fetch the hazard types they require. |
| OpenSeaMap                    | Off       | Worldwide          | 4 seamark feature-group toggles, earliest-year filter (`0`), Overpass endpoint (`https://overpass-api.de/api/interpreter`) with optional fallback mirrors, viewport refresh (`10` minutes).                                                 |
| USCG Light List               | Off       | US-only            | Background refresh period (`24` hours), earliest-year filter (`0`).                                                                                                                                                                         |
| NOAA ENC Direct               | Off       | US-only            | Wrecks and obstructions (on), underwater rocks (off, heavy), chart scale band (`coastal`), earliest survey-year filter (`0`), viewport refresh (`30` minutes).                                                                              |
| NOAA CO-OPS                   | Off       | US and territories | Tide and current-meter station family toggles (both on), background refresh period (`24` hours).                                                                                                                                            |
| USCG Local Notice to Mariners | Off       | US-only            | Background refresh period (`900` seconds, 15 minutes).                                                                                                                                                                                      |
| NGA World Port Index          | Off       | Worldwide          | Background refresh period (`24` hours).                                                                                                                                                                                                     |
| USACE locks and dams          | Off       | US-only            | Locks (on), dams (off, heavy), viewport refresh (`30` minutes).                                                                                                                                                                             |

### Earliest-year filters

Three sources support an optional earliest-year filter: OpenSeaMap (OSM element
timestamp), USCG Light List (`MODIFIED_DATE`), and NOAA ENC Direct (`SORDAT`
survey date). Set `0` to turn the filter off. Positive values below `1900`
normalize to `1900`, and records without a recorded date always pass through.

### Merging with ActiveCaptain

Every card except ActiveCaptain includes a **Merge with ActiveCaptain** toggle
(on by default) and a per-source merge radius. The default merge radius is 150
feet (`45.72` m). Widen it if duplicates appear close together, or tighten it if
separate features are merged incorrectly.

### Overpass endpoint validation

The panel refuses to save an unusable Overpass endpoint on the OpenSeaMap card
or in its fallback list. Clear the primary endpoint field to return to the
default endpoint. Use full-planet mirrors only, because a regional extract
returns empty data outside its region instead of an error.

## Safety alerts

The **Alerts** section is collapsed by default. Expand it to opt into any of
the three position-driven alarms:

- **Proximity hazard alarm** (off by default): raises a Signal K notification
  when a Hazard point enters the configured radius (default `500` m) and clears
  once the vessel moves beyond it with hysteresis.
- **Route-corridor hazard scan** (off by default): scans the active Course API
  route for hazards, bridges, and locks within the configured corridor width
  (default `500` m) and reports along-track distance and ETA.
- **Bridge air-draft check** (off by default): compares bridge vertical
  clearance against `design.airHeight` (or a configured fallback when absent)
  plus a safety margin (default `1` m), raising both proximity and route-ahead
  warnings.

Every numeric input clears cleanly mid-edit and validates on blur or Enter.

## Panel themes

The theme toggle sits at the foot of the panel and offers five choices:

- **Match Admin** (default for a fresh profile): follows an explicit Signal K
  host theme and falls back to Light.
- **Match device**: follows the operating-system color scheme.
- **Light**: explicit light theme.
- **Dark**: explicit dark theme.
- **Night**: red-preserving theme for night vision at the helm.

Explicit theme choices persist across visits.
