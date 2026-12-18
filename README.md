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

**Home Assistant Marketplace** (Home Assistant 2026.11+, it replaced HACS): open
**Settings → Marketplace**, add this repository from its link
(`https://github.com/piwaneczko/hikconnect-videophone-card`; this needs a connected GitHub account),
install the card and reload the browser. The Marketplace copies the file to
`www/community/hikconnect-videophone-card/` and adds the dashboard resource
`/local/community/hikconnect-videophone-card/videophone-card.js`. If your resources are managed in
YAML, add that resource yourself.

**HACS** (older Home Assistant): add this repository as a custom repository, category
**Dashboard**, then install and reload the browser.

**Manual:** copy `videophone-card.js` to `/config/www/` and add `/local/videophone-card.js` as a
dashboard resource (type JavaScript module).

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

## Example: ring notification to a phone

The card only shows the door station. To get a notification when somebody rings, use an
automation on the call status sensor. This one sends it to an Android phone and an iPhone,
repeats it every few seconds until the call stops ringing or someone taps "Silence", and opens
the dashboard with the card when tapped. Replace the entity ids, `notify.mobile_app_*` services and
the dashboard path with yours.

```yaml
alias: "Videophone: ring notification"
triggers:
  - trigger: state
    entity_id: sensor.door_station_call_status
    to: ringing
actions:
  # the text goes out at once, the camera picture would delay it
  - action: notify.mobile_app_android_phone
    continue_on_error: true
    data:
      title: Someone is ringing
      message: Doorbell at the gate. Tap to answer.
      data:
        tag: videophone              # the same tag replaces the previous notification
        channel: videophone          # Android: set the ringtone for this channel in the phone
        importance: high
        priority: high
        ttl: 0
        clickAction: /lovelace/videophone
        actions:
          - action: VIDEOPHONE_SILENCE
            title: Silence
  - action: notify.mobile_app_iphone
    continue_on_error: true
    data:
      title: Someone is ringing
      message: Doorbell at the gate. Tap to answer.
      data:
        tag: videophone
        url: /lovelace/videophone
        push:
          interruption-level: time-sensitive
          # a custom sound file must be imported into the Home Assistant app
          sound: default
        actions:
          - action: VIDEOPHONE_SILENCE
            title: Silence
  # repeat the ring: each round waits up to 6 s, it ends early when the call stops
  # ringing or "Silence" is tapped; at most 10 repeats (about a minute)
  - repeat:
      count: 10
      sequence:
        - wait_for_trigger:
            - trigger: state
              entity_id: sensor.door_station_call_status
              from: ringing
            - trigger: event
              event_type: mobile_app_notification_action
              event_data:
                action: VIDEOPHONE_SILENCE
          timeout: "00:00:06"
          continue_on_timeout: true
        - if:
            - condition: template
              value_template: >-
                {{ wait.trigger is not none
                   or not is_state('sensor.door_station_call_status', 'ringing') }}
          then:
            - stop: Call ended or silenced
        - action: notify.mobile_app_android_phone
          continue_on_error: true
          data:
            title: Someone is ringing
            message: Doorbell at the gate. Tap to answer.
            data:
              tag: videophone
              channel: videophone
              importance: high
              priority: high
              ttl: 0
              clickAction: /lovelace/videophone
              actions:
                - action: VIDEOPHONE_SILENCE
                  title: Silence
        - action: notify.mobile_app_iphone
          continue_on_error: true
          data:
            title: Someone is ringing
            message: Doorbell at the gate. Tap to answer.
            data:
              tag: videophone
              url: /lovelace/videophone
              push:
                interruption-level: time-sensitive
                sound: default
              actions:
                - action: VIDEOPHONE_SILENCE
                  title: Silence
mode: single
max_exceeded: silent
```

Notes:

- Use only the service of the platform you have, the example shows both.
- A talk you start yourself from Home Assistant must not ring. Older versions of the Hik-Connect
  integration report such a talk as a ring first, so this automation would fire. It is fixed in
  [tomasbedrich/home-assistant-hikconnect#92](https://github.com/tomasbedrich/home-assistant-hikconnect/pull/92).
- To attach a picture, add `image: /api/camera_proxy/camera.door_station` (Android) or
  `entity_id: camera.door_station` (iPhone) in a second, silent notification with the same `tag`,
  because the phone downloads the picture before it shows the notification and the door station
  needs a few seconds for a snapshot.

## Ending a talk

Ending a talk also sends a hang up. A door station may refuse it (`invalidOperation`) while the
talk runs, because the call ends by itself when the talk closes. The card does not show that as an
error.

## Limitations

The card uses internal elements of the Home Assistant frontend (`ha-web-rtc-player`,
`toggleMicrophone()`), so it can break after a Home Assistant update. Please open an issue with the
Home Assistant version and the browser console log.

## License

MIT
