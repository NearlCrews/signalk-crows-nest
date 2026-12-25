# Crow's Nest

[![npm version](https://img.shields.io/npm/v/signalk-crows-nest.svg)](https://www.npmjs.com/package/signalk-crows-nest)
[![npm downloads](https://img.shields.io/npm/dm/signalk-crows-nest.svg)](https://www.npmjs.com/package/signalk-crows-nest)
[![CI](https://github.com/NearlCrews/signalk-crows-nest/actions/workflows/ci.yml/badge.svg)](https://github.com/NearlCrews/signalk-crows-nest/actions/workflows/ci.yml)
[![Plugin CI](https://github.com/NearlCrews/signalk-crows-nest/actions/workflows/plugin-ci.yml/badge.svg)](https://github.com/NearlCrews/signalk-crows-nest/actions/workflows/plugin-ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/NearlCrews/signalk-crows-nest/blob/main/LICENSE)
[![node](https://img.shields.io/badge/node-%5E20.3%20%7C%7C%20%3E%3D22-brightgreen.svg)](https://nodejs.org)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://www.buymeacoffee.com/nearlcrews)

Show marinas, anchorages, hazards, and aids to navigation on your chart.
Crow's Nest imports points of interest from eight marine sources into
[Signal K](https://signalk.org/) `notes`.

> Imported data and alarms are advisory and are not certified for safety-of-life
> navigation. Cross-check official charts and your primary instruments.
>
> Based on [signalk-activecaptain-resources](https://github.com/KvotheBloodless/signalk-activecaptain-resources)
> by Paul Willems and the Signal K community.

## What's new in 0.19.0

- **See more navigation aids.** The USCG Light List importer now reads
  every district page and handles grouped and multicolor lights.
- **Review bridge clearance.** OpenSeaMap bridge checks prefer the lowest
  reported closed clearance.
- **Find source problems.** The panel shows how recent each update is and
  takes you directly to a source that needs attention.

[Release notes for 0.19.0](https://github.com/NearlCrews/signalk-crows-nest/blob/main/CHANGELOG.md#v0190) · [Full changelog](https://github.com/NearlCrews/signalk-crows-nest/blob/main/CHANGELOG.md)

## Features

- Combine Garmin ActiveCaptain with seven optional sources in one chart layer.
- Open a note to see its source and check when a hazard was last confirmed.
- Set alerts for nearby hazards, hazards along a route, and bridge clearance.
- Keep downloaded notes across restarts for offline use.

## Screenshots

|                                                           Hazard                                                            |                                               Navigation aid                                               |                                    Sources                                    |
| :-------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------: |
| ![ActiveCaptain hazard with a warning about its age in Freeboard-SK](assets/screenshots/freeboard-activecaptain-hazard.png) | ![Buoy light and sound signals from the USCG Light List](assets/screenshots/freeboard-uscg-light-list.png) | ![Source health and settings in Signal K](assets/screenshots/admin-panel.png) |

## Requirements

- Signal K server 2.x with Node.js 20.3 through 20.x or Node.js 22+.
- The configuration panel needs Signal K admin UI 2.26.0 or newer.
  Older servers use the standard settings form.
- A chartplotter that displays Signal K `notes`, such as
  [Freeboard-SK](https://github.com/SignalK/freeboard-sk) or
  [Binnacle](https://github.com/NearlCrews/signalk-binnacle).
- A GPS fix for position-based alarms and US waters detection.

## Installation

In the Signal K admin UI, open the **App Store**, search for **Crow's Nest**,
and install the plugin. Restart Signal K if prompted.

To install with npm, run these commands and restart Signal K.

```bash
cd ~/.signalk
npm install signalk-crows-nest
```

## Quick start

1. Enable **Crow's Nest** in the Signal K plugin settings.
2. Start with ActiveCaptain or select additional feeds under **Data sources**.
3. Save, enable the `notes` layer in your chartplotter, and open a chart
   symbol to check its source.
4. To receive warnings, review **Alerts** and confirm your vessel's air
   draft before enabling bridge checks.

## Documentation

- [Sources, filters, and alerts](https://github.com/NearlCrews/signalk-crows-nest/blob/main/docs/configuration.md)
- [Troubleshooting](https://github.com/NearlCrews/signalk-crows-nest/blob/main/docs/troubleshooting.md)
- [Notes for chartplotters](https://github.com/NearlCrews/signalk-crows-nest/blob/main/docs/notes-resource-format.md)
- [Development](https://github.com/NearlCrews/signalk-crows-nest/blob/main/docs/development.md)

## License

[MIT](https://github.com/NearlCrews/signalk-crows-nest/blob/main/LICENSE) · [Third-party notices](https://github.com/NearlCrews/signalk-crows-nest/blob/main/THIRD_PARTY_NOTICES.md)

## Support

[Report a bug](https://github.com/NearlCrews/signalk-crows-nest/issues/new?template=bug_report.yml) · [Request a feature](https://github.com/NearlCrews/signalk-crows-nest/issues/new?template=feature_request.yml) · [Security policy](https://github.com/NearlCrews/signalk-crows-nest/blob/main/.github/SECURITY.md)

Data from Garmin ActiveCaptain, OpenStreetMap and OpenSeaMap (ODbL),
USCG Light List and Local Notice to Mariners, NOAA ENC Direct (CC0),
NOAA CO-OPS, NGA World Port Index, and USACE.
