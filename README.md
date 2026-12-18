# Hik-Connect Videophone Card

A Lovelace card for a door station used with the
[Hik-Connect integration](https://github.com/tomasbedrich/home-assistant-hikconnect): live view,
one-tap talk, hang up, a gate button and a log of the last visitors.

## Requirements

- Home Assistant 2026.11 or newer with the **Two-way audio** Labs feature enabled.
- HTTPS (the browser allows the microphone only on a secure origin).
- The Hik-Connect integration with a camera that supports talk, and its call status sensor and
  hang up button entities.
- Optional: a script/button/lock that opens the gate, and a visitors sensor (see below).

## Install

HACS: add this repository as a custom repository (category **Dashboard**), install, reload the
browser. Manual: copy `videophone-card.js` to `/config/www/` and add `/local/videophone-card.js` as
a dashboard resource (type JavaScript module).

## Configuration

```yaml
type: custom:videophone-card
camera: camera.door_station
call_status: sensor.door_station_call_status
hangup: button.door_station_hangup_call
unlock: script.open_gate                 # optional
lock: lock.door_station_lock             # optional
visitors: sensor.visitors                # optional
```

| Option | Required | Description |
| --- | --- | --- |
| `camera` | yes | Door station camera. |
| `call_status` | yes | Call status sensor of the integration (`ringing`, `call in progress`, `idle`). |
| `hangup` | yes | Hang up button entity. |
| `unlock` | no | `script`, `button`, `switch` or `lock` entity that opens the gate. Without it the gate button is hidden. |
| `lock` | no | Lock entity used to confirm that the gate opened after `unlock`. |
| `visitors` | no | Sensor with a `visitors` attribute: a list of `{ts, file}`, newest first. `ts` is a Unix time in seconds, `file` a snapshot file name. |
| `visitors_media_dir` | no | Media source folder of the snapshots. Default `media-source://media_source/local/videophone/`. |
| `name` | no | Title of the status line. |
| `language` | no | `en` or `pl`. Default: the Home Assistant language (English for other languages). |

The snapshots are loaded through signed media source URLs, so they are not public. Creating the
visitors sensor and the snapshot files (for example an automation that saves a camera snapshot on
`ringing` and updates a template sensor) is up to you.

## Limitations

The card uses internal elements of the Home Assistant frontend (`ha-web-rtc-player`,
`toggleMicrophone()`), so it can break after a Home Assistant update. Please open an issue with the
Home Assistant version and the browser console log.

## License

MIT
