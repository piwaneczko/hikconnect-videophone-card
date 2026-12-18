/*
 * Videophone card: live view of a Hik-Connect door station with one-tap talk.
 *
 * "Answer" calls toggleMicrophone() of Home Assistant's own <ha-web-rtc-player> (the element
 * behind the "Start talking" button of the camera dialog). The click is the user gesture the
 * browser needs for the microphone. When the microphone starts sending, the hikconnect
 * integration answers and hangs up the ringing call itself and opens the talk session.
 *
 * It relies on internal elements of the Home Assistant frontend (Labs: two-way audio,
 * HA 2026.11), so it may need a fix after a Home Assistant update.
 *
 * Config (see README.md):
 *   type: custom:videophone-card
 *   camera: camera.door_station          # required
 *   call_status: sensor.door_station_call_status   # required
 *   hangup: button.door_station_hangup_call        # required
 *   unlock: script.open_gate             # optional: script, button, switch or lock entity
 *   lock: lock.door_station_lock         # optional: confirms that the gate opened
 *   visitors: sensor.visitors            # optional: log of the last visitors (snapshots)
 *   visitors_media_dir: media-source://media_source/local/videophone/   # optional
 *   name: Door station                   # optional
 *   language: en | pl                    # optional, default: the Home Assistant language
 */

const DEFAULT_MEDIA_DIR = "media-source://media_source/local/videophone/";
const URL_TTL_S = 86400; // signed photo URLs are valid for a day...
const URL_REFRESH_MS = 3600 * 1000; // ...and re-signed every hour

const ACTIVE_CALL_STATES = ["ringing", "call in progress"];
const TEXTS = {
  en: {
    name: "Door station",
    idle: "Idle",
    ringing: "Ringing",
    "call in progress": "In call",
    unavailable: "Unavailable",
    unknown: "Unknown",
    answer: "Answer",
    talk: "Talk",
    connecting: "Connecting...",
    endTalk: "End call",
    hangup: "Hang up",
    unlock: "Open gate",
    visitors: "Last visitors",
    visitor: "Visitor",
    today: "today",
    yesterday: "yesterday",
    micDenied: "Microphone access denied (HTTPS is required)",
    previewFailed: "Could not load the live view: ",
    playerNotReady: "The WebRTC live view is not ready yet",
    micError: "Microphone: ",
    hangupFailed: "Hang up failed: ",
    opening: "Opening the gate...",
    unlockFailed: "Opening the gate failed: ",
    opened: (secs) => `Gate opened (${secs} s)`,
    notConfirmed: (secs) => `The gate did not confirm opening (${secs} s), try again`,
    sent: (secs) => `Open command sent (${secs} s)`,
  },
  pl: {
    name: "Wideofon",
    idle: "Bezczynny",
    ringing: "Dzwoni",
    "call in progress": "Rozmowa",
    unavailable: "Niedostępny",
    unknown: "Nieznany",
    answer: "Odbierz",
    talk: "Rozmawiaj",
    connecting: "Łączenie...",
    endTalk: "Zakończ rozmowę",
    hangup: "Rozłącz",
    unlock: "Otwórz furtkę",
    visitors: "Ostatni goście",
    visitor: "Gość",
    today: "dziś",
    yesterday: "wczoraj",
    micDenied: "Brak zgody na mikrofon (wymagany HTTPS)",
    previewFailed: "Nie udało się załadować podglądu: ",
    playerNotReady: "Podgląd WebRTC nie jest jeszcze gotowy",
    micError: "Mikrofon: ",
    hangupFailed: "Rozłączenie nie powiodło się: ",
    opening: "Otwieranie furtki...",
    unlockFailed: "Otwarcie furtki nie powiodło się: ",
    opened: (secs) => `Furtka otwarta (${secs} s)`,
    notConfirmed: (secs) => `Furtka nie potwierdziła otwarcia (${secs} s), spróbuj jeszcze raz`,
    sent: (secs) => `Polecenie otwarcia wysłane (${secs} s)`,
  },
};

/** Depth-first search for a custom element through nested shadow roots. */
function findDeep(root, tag) {
  if (!root) return null;
  // the element's own shadow root first (a card renders its content there)
  if (root.shadowRoot) {
    const found = findDeep(root.shadowRoot, tag);
    if (found) return found;
  }
  const direct = root.querySelector ? root.querySelector(tag) : null;
  if (direct) return direct;
  const all = root.querySelectorAll ? root.querySelectorAll("*") : [];
  for (const el of all) {
    if (el.shadowRoot) {
      const found = findDeep(el.shadowRoot, tag);
      if (found) return found;
    }
  }
  return null;
}

class VideophoneCard extends HTMLElement {
  constructor() {
    super();
    this._config = null;
    this._hass = null;
    this._camCard = null;
    this._message = "";
    this._messageTimer = null;
    this._micState = "off";
    this._visitorsKey = null;
    this._visitorsAt = 0;
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) {
    for (const key of ["camera", "call_status", "hangup"]) {
      if (!config[key]) throw new Error(`${key} is required`);
    }
    this._config = {
      visitors_media_dir: DEFAULT_MEDIA_DIR,
      ...config,
    };
    this._camCard = null;
    this._render();
  }

  /** Text for the configured language, else the Home Assistant one, else English. */
  _t(key) {
    const lang = (this._config?.language || this._hass?.language || "en").slice(0, 2);
    return (TEXTS[lang] || TEXTS.en)[key] ?? TEXTS.en[key];
  }

  _locale() {
    return this._config?.language || this._hass?.language || "en";
  }

  set hass(hass) {
    this._hass = hass;
    if (this._camCard) this._camCard.hass = hass;
    else this._createCamCard();
    this._update();
  }

  getCardSize() {
    return 9;
  }

  static getStubConfig() {
    return {
      type: "custom:videophone-card",
      camera: "camera.door_station",
      call_status: "sensor.door_station_call_status",
      hangup: "button.door_station_hangup_call",
    };
  }

  // ---- rendering ---------------------------------------------------------

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        ha-card { overflow: hidden; }
        .stream { background: #000; min-height: 200px; }
        .status { display: flex; align-items: center; gap: 8px; padding: 10px 16px 0;
                  color: var(--secondary-text-color); font-size: 14px; }
        .status b { color: var(--primary-text-color); }
        .status .msg { margin-left: auto; color: var(--primary-text-color); text-align: right; }
        .row { display: flex; gap: 8px; padding: 12px 16px 16px; }
        button { flex: 1; display: flex; align-items: center; justify-content: center;
                 gap: 8px; min-height: 52px; border: 0; border-radius: 12px; cursor: pointer;
                 font: inherit; font-weight: 500; color: var(--primary-text-color);
                 background: var(--secondary-background-color); }
        button[hidden], .row[hidden] { display: none; }
        button:disabled { opacity: .5; cursor: default; }
        button.accept { background: var(--success-color, #43a047); color: #fff; }
        button.hangup { background: var(--error-color, #db4437); color: #fff; }
        button.unlock { background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .visitors { padding: 0 16px 16px; }
        .visitors[hidden] { display: none; }
        .vtitle { display: flex; align-items: center; gap: 8px; margin-bottom: 8px;
                  color: var(--secondary-text-color); font-size: 14px; }
        .vgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
        .visitor { display: flex; flex-direction: column; gap: 4px; min-height: 0; padding: 0;
                   background: none; border-radius: 8px; font-weight: normal; }
        .thumb { position: relative; width: 100%; aspect-ratio: 704 / 576; overflow: hidden;
                 border-radius: 8px; background: var(--secondary-background-color);
                 display: flex; align-items: center; justify-content: center;
                 color: var(--secondary-text-color); }
        .thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
        .when { font-size: 12px; color: var(--secondary-text-color); text-align: center; width: 100%; }
        dialog { padding: 0; border: 0; border-radius: 12px; background: #000; color: #fff;
                 max-width: 96vw; max-height: 96vh; overflow: hidden; }
        dialog::backdrop { background: rgba(0, 0, 0, .8); }
        dialog img { display: block; max-width: 96vw; max-height: calc(96vh - 40px);
                     width: auto; height: auto; cursor: zoom-out; }
        dialog .caption { padding: 10px 14px; font-size: 14px; text-align: center; }
      </style>
      <ha-card>
        <div class="stream" id="stream"></div>
        <div class="status">
          <ha-icon icon="mdi:phone-log"></ha-icon>
          <span><span id="name"></span>: <b id="state">-</b></span>
          <span class="msg" id="msg"></span>
        </div>
        <div class="row">
          <button class="accept" id="talk"><ha-icon icon="mdi:phone"></ha-icon><span id="talk-label"></span></button>
          <button class="hangup" id="hangup"><ha-icon icon="mdi:phone-hangup"></ha-icon><span id="hangup-label"></span></button>
        </div>
        <div class="row" style="padding-top:0" id="unlock-row" ${this._config.unlock ? "" : "hidden"}>
          <button class="unlock" id="unlock"><ha-icon icon="mdi:gate-open"></ha-icon><span id="unlock-label"></span></button>
        </div>
        <div class="visitors" id="visitors" hidden>
          <div class="vtitle"><ha-icon icon="mdi:account-clock"></ha-icon><span id="visitors-title"></span></div>
          <div class="vgrid" id="vgrid"></div>
        </div>
      </ha-card>
      <dialog id="photo">
        <img id="photo-img" alt="">
        <div class="caption" id="photo-caption"></div>
      </dialog>`;
    const $ = (id) => this.shadowRoot.getElementById(id);
    $("talk").addEventListener("click", () => this._onTalk());
    $("hangup").addEventListener("click", () => this._onHangup());
    $("unlock").addEventListener("click", () => this._onUnlock());
    // any click in the dialog (photo or backdrop) closes it; Esc closes it natively
    $("photo").addEventListener("click", () => $("photo").close());
    this._visitorsKey = null; // the grid was re-created, fill it again
    // microphone-changed is composed and bubbles out of the player's shadow roots
    this.shadowRoot.addEventListener("microphone-changed", (ev) => {
      this._micState = ev.detail?.state || "off";
      if (this._micState === "denied") {
        this._setMessage(this._t("micDenied"));
      }
      this._update();
    });
    if (this._hass) this._createCamCard();
  }

  async _createCamCard() {
    if (this._camCard || !this._config || !this._hass || this._creating) return;
    this._creating = true;
    try {
      const helpers = await window.loadCardHelpers();
      const card = helpers.createCardElement({
        type: "picture-entity",
        entity: this._config.camera,
        camera_view: "live",
        show_name: false,
        show_state: false,
        fit_mode: "cover",
      });
      card.hass = this._hass;
      this._camCard = card;
      const stream = this.shadowRoot.getElementById("stream");
      stream.innerHTML = "";
      stream.appendChild(card);
    } catch (err) {
      this._setMessage(this._t("previewFailed") + err.message);
    } finally {
      this._creating = false;
    }
  }

  _callState() {
    const st = this._hass?.states[this._config.call_status];
    return st ? st.state : "unknown";
  }

  _update() {
    if (!this._config || !this._hass) return;
    const $ = (id) => this.shadowRoot.getElementById(id);
    if (!$("state")) return;
    const call = this._callState();
    const ending = Date.now() < (this._endingUntil || 0);
    if (!ending) this._endingUntil = 0;
    const active = ACTIVE_CALL_STATES.includes(call) && !ending;
    $("name").textContent = this._config.name || this._t("name");
    $("hangup-label").textContent = this._t("hangup");
    $("unlock-label").textContent = this._t("unlock");
    $("visitors-title").textContent = this._t("visitors");
    $("state").textContent = this._t(call) || call;
    const mic = this._micState;
    const talk = $("talk");
    talk.disabled = mic === "connecting";
    $("talk-label").textContent =
      mic === "connecting"
        ? this._t("connecting")
        : mic === "on"
        ? this._t("endTalk")
        : call === "ringing" && !ending
        ? this._t("answer")
        : this._t("talk");
    talk.classList.toggle("hangup", mic === "on");
    talk.classList.toggle("accept", mic !== "on");
    // hang up rejects a call that nobody talks on, so show it only then
    $("hangup").hidden = !(active && mic !== "on");
    $("msg").textContent = this._message;
    this._updateVisitors();
  }

  // ---- visitor log -------------------------------------------------------

  _updateVisitors() {
    const st = this._config.visitors && this._hass.states[this._config.visitors];
    const list = (st && Array.isArray(st.attributes.visitors) && st.attributes.visitors) || [];
    const key = JSON.stringify(list);
    const stale = Date.now() - this._visitorsAt > URL_REFRESH_MS;
    if (key === this._visitorsKey && !stale) return;
    this._visitorsKey = key;
    this._visitorsAt = Date.now();
    this._loadVisitors(list, key);
  }

  async _loadVisitors(list, key) {
    const urls = await Promise.all(
      list.map((v) =>
        v.file
          ? this._hass
              .callWS({
                type: "media_source/resolve_media",
                media_content_id: this._config.visitors_media_dir + v.file,
                expires: URL_TTL_S,
              })
              .then((r) => r.url)
              .catch(() => null)
          : null
      )
    );
    if (key !== this._visitorsKey) return; // a newer list arrived meanwhile
    const box = this.shadowRoot.getElementById("visitors");
    const grid = this.shadowRoot.getElementById("vgrid");
    if (!box || !grid) return;
    box.hidden = list.length === 0;
    grid.innerHTML = "";
    list.forEach((v, i) => {
      const date = new Date(v.ts * 1000);
      const btn = document.createElement("button");
      btn.className = "visitor";
      btn.title = this._fullDate(date);
      const thumb = document.createElement("div");
      thumb.className = "thumb";
      thumb.innerHTML = '<ha-icon icon="mdi:image-off-outline"></ha-icon>';
      if (urls[i]) {
        const img = document.createElement("img");
        img.alt = this._t("visitor") + " " + this._shortDate(date);
        img.loading = "lazy";
        img.src = urls[i];
        img.addEventListener("error", () => img.remove());
        thumb.appendChild(img);
        btn.addEventListener("click", () => this._openPhoto(urls[i], date));
      } else {
        btn.disabled = true;
      }
      const when = document.createElement("span");
      when.className = "when";
      when.textContent = this._shortDate(date);
      btn.append(thumb, when);
      grid.appendChild(btn);
    });
  }

  _openPhoto(url, date) {
    const $ = (id) => this.shadowRoot.getElementById(id);
    $("photo-img").src = url;
    $("photo-caption").textContent = this._fullDate(date);
    // showModal puts the dialog in the top layer, above the dashboard and the sidebar
    if (!$("photo").open) $("photo").showModal();
  }

  _shortDate(date) {
    const time = date.toLocaleTimeString(this._locale(), { hour: "2-digit", minute: "2-digit" });
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - day) / 86400000);
    if (diff === 0) return `${this._t("today")} ${time}`;
    if (diff === 1) return `${this._t("yesterday")} ${time}`;
    return `${date.toLocaleDateString(this._locale(), { day: "numeric", month: "short" })} ${time}`;
  }

  _fullDate(date) {
    return date.toLocaleString(this._locale(), {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  _setMessage(text, autoClear = true) {
    this._message = text;
    clearTimeout(this._messageTimer);
    if (autoClear) {
      this._messageTimer = setTimeout(() => {
        this._message = "";
        this._update();
      }, 6000);
    }
    this._update();
  }

  // ---- actions -----------------------------------------------------------

  _player() {
    return findDeep(this._camCard, "ha-web-rtc-player");
  }

  /** The WebRTC player shows up a moment after the live view starts; wait for it briefly. */
  async _waitForPlayer(timeoutMs = 2500) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const player = this._player();
      if (player && typeof player.toggleMicrophone === "function") return player;
      if (Date.now() >= end) return null;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  async _onTalk() {
    const player = await this._waitForPlayer();
    if (!player) {
      this._setMessage(this._t("playerNotReady"));
      return;
    }
    const ending = (player.microphoneState || this._micState) === "on";
    try {
      player.muted = ending; // hear the door station while talking, mute it after
      this._micState = player.microphoneState || this._micState;
      await player.toggleMicrophone();
      this._micState = player.microphoneState || "off";
    } catch (err) {
      this._setMessage(this._t("micError") + (err && err.message ? err.message : err));
    }
    this._update();
    // ending the talk must also end the call, else the door station stays busy; the device may
    // refuse the hang up of a talk (it ends by itself when the talk closes), that is no error
    if (ending) await this._onHangup({ quiet: true });
  }

  async _onHangup({ quiet = false } = {}) {
    // hide the buttons at once, the call status sensor is polled every ~3 s
    this._endingUntil = Date.now() + 6000;
    this._update();
    if (!ACTIVE_CALL_STATES.includes(this._callState())) return;
    try {
      await this._hass.callService("button", "press", { entity_id: this._config.hangup });
    } catch (err) {
      if (quiet) return; // the buttons stay hidden until the call ends by itself
      this._endingUntil = 0;
      this._setMessage(this._t("hangupFailed") + err.message);
    }
  }

  async _onUnlock() {
    const entity = this._config.unlock;
    if (!entity) return;
    const domain = entity.split(".")[0];
    this._setMessage(this._t("opening"), false);
    const started = Date.now();
    try {
      // a script returns when it is done (it may retry); the other domains return at once
      if (domain === "script") await this._hass.callService("script", entity.split(".")[1], {});
      else if (domain === "button") await this._hass.callService("button", "press", { entity_id: entity });
      else if (domain === "lock") await this._hass.callService("lock", "unlock", { entity_id: entity });
      else await this._hass.callService(domain, "turn_on", { entity_id: entity });
    } catch (err) {
      this._setMessage(this._t("unlockFailed") + err.message);
      return;
    }
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    if (!this._config.lock) {
      this._setMessage(this._t("sent")(secs));
      return;
    }
    // the integration sets the lock to "unlocked" only when the device accepted the command
    const lock = this._hass.states[this._config.lock]?.state;
    this._setMessage(this._t(lock === "unlocked" ? "opened" : "notConfirmed")(secs));
  }
}

customElements.define("videophone-card", VideophoneCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "videophone-card",
  name: "Videophone card",
  description:
    "Live view of a Hik-Connect door station with one-tap talk, gate button and visitor log",
});
