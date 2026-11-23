# DJ Console — Player A / Player B in the browser

A DDJ-SX3-inspired two-deck DJ controller that runs entirely in the browser (Web Audio + a custom
AudioWorklet deck engine). Deploys as a static site — no server required — with an optional
self-hosted backend for YouTube search / full-control YouTube audio / CORS relay.

## Features (mapped from the Pioneer DDJ-SX3)

| DDJ-SX3 section | In the app |
| --- | --- |
| 2 decks + jog wheels | Player A / Player B, vinyl-mode scratching, pitch-bend ring, needle-search overview, scrolling 3-band waveform with beat grid |
| Transport | PLAY, CDJ-style CUE (hold to preview), SYNC (tempo + beat phase), MASTER deck, CENSOR (reverse w/ slip), REV, beat jump ±4 |
| Tempo | ±8 / ±16 / ±50 % pitch fader, KEY LOCK (master tempo), KEY SHIFT ±12 semitones, tap-to-set beat grid |
| Loops | Auto loop 1/16…8 beats, ½ / ×2, IN / OUT, loop shift, SLIP mode, quantise |
| 8 pads × 8 modes | HOT CUE, ROLL, SLICER, SAMPLER, PITCH PLAY, SAVED LOOP, BEAT JUMP, PAD FX |
| Sampler | 8 synthesised one-shots (kick, snare, clap, hat, crash, airhorn, siren, laser); drop any audio file on a pad to replace it |
| Beat FX 1 / 2 | 3 slots each: Echo, Reverb, Flanger, Phaser, Crush, LPF, HPF, Trans (gate), Roll — beat-synced 1/16…8, depth knob, deck assign |
| Mixer | Trim, 3-band EQ (full kill), Sound Color FILTER per channel, channel faders with VU meters, crossfader (smooth / scratch curve), master limiter |
| Headphone cue | CUE (PFL) per channel + SPLIT CUE (L = cue, R = master) |
| Mic | Mic channel with level, reverb, compressor and TALKOVER ducking |
| Extras | BPM + key detection (Camelot), record your mix (WEBM/Opus), AUTO MIX queue with 8-second crossfades, keyboard shortcuts, Web MIDI: built-in Pioneer DDJ-FLX4 driver with LED feedback + virtual FLX4 / MIDI monitor, DDJ-SX-family map + MIDI Learn, DropMyBeats request crate |

## Song sources

| Source | What you get | Setup |
| --- | --- | --- |
| Local files | Full control (drag & drop / “+ ADD FILES”) | none |
| Demo tracks | 4 procedurally generated tracks at 100–128 BPM | none — synthesised on load |
| Apple Music (iTunes) | Search any song, 30-second previews, full control | none |
| Audius | Full-length free tracks, full control | none |
| Jamendo | Creative-Commons full tracks | free client id → Settings |
| YouTube | Paste a link (always) / search (API key or backend). Plays in YouTube's player: volume, crossfader, seek, tempo | optional YouTube Data API key |
| YouTube (full control) | Audio via your own backend → EQ / FX / scratch / loops all work | run `server/` |
| Spotify | Search + playback via Spotify's Web Playback SDK (Premium required, Spotify rule); volume/crossfader/seek | Spotify app client id → Settings → Connect |
| Audio URL | Any direct MP3/WAV/OGG link (CORS-enabled, or relayed through the backend) | none |

Streaming services (YouTube / Spotify) encrypt or sandbox their audio, so EQ/FX/scratching are not possible for
them in any browser DJ app — that's why the app also offers decodable sources and the optional backend.

## Run locally

```bash
npm install
npm run dev          # http://localhost:5173
```

Optional backend (YouTube search, full-control YouTube audio, CORS relay):

```bash
# needs yt-dlp on PATH; ffmpeg recommended (winget install yt-dlp ffmpeg  /  brew install yt-dlp ffmpeg)
npm run server       # http://localhost:8787   (the dev server proxies /api to it automatically)
```

## Deploy to the internet

The app is a static build (`npm run build` → `dist/`). Any of these work in a minute:

* **Vercel** — `npx vercel` (vercel.json included) or import the repo at vercel.com
* **Netlify** — drag the `dist/` folder onto app.netlify.com/drop, or connect the repo (netlify.toml included)
* **GitHub Pages / Cloudflare Pages / any static host** — upload `dist/`

Serve over **HTTPS** (all the hosts above do): microphone, Web MIDI and Spotify need a secure origin.

To deploy the optional backend, use `server/Dockerfile` on Render / Railway / Fly.io and put its URL in
Settings → Backend. Only stream content you have the rights to play.

## Keyboard

`Q`/`P` play A/B · `W`/`O` cue · `E`/`I` sync · `A`/`L` 4-beat loop · `1–8` pads A (`Shift` = pads B) ·
`←`/`→` crossfader · `Space` play master deck · `R` record · `T` mix now

## MIDI

Chrome or Edge only (Safari has no Web MIDI). The console asks for MIDI access when you power it on;
Settings → CONNECT MIDI does it again after you plug something in.

### Pioneer DDJ-FLX4 (built in)

Plug it in over USB: no driver needed. The console spots "DDJ-FLX4" and switches to its mapping automatically
(Settings → MIDI → profile, if you ever need to force it). MIDI numbers come from the community-tested Mixxx mapping.

| Section | What it does here |
|---|---|
| Browser | BROWSE turns through the visible list (SHIFT + turn = page), press = next source tab (SHIFT = previous). LOAD 1 / LOAD 2 load the highlighted track. On the **Requests** crate, LOAD loads the song from your library, or opens a search if you don't have it. |
| Transport | PLAY/PAUSE, CUE (CDJ style: preview while held on the cue point; hold CUE + press PLAY to keep playing), SHIFT+CUE = back to start, SHIFT+PLAY = censor. BEAT SYNC on/off, long press = master, SHIFT = tempo range ±8/16/50 %. |
| Jog | Touch + turn the platter = scratch (vinyl mode), side / untouched platter = pitch bend, SHIFT + platter = fast search. 720 ticks per turn, 33⅓ rpm feel. |
| Tempo | 14-bit; fader up = slower (Pioneer). Soft takeover after SYNC or a new track: move the fader through the current value to pick it up. Invert in Settings. |
| Loops | LOOP IN / OUT / RELOOP-EXIT, SHIFT+IN = halve, SHIFT+OUT = double. CUE/LOOP CALL ◀ ▶ halve/double a running loop, otherwise jump between hot cues; SHIFT = jump 32 beats. |
| Pads | HOT CUE · PAD FX 1 · BEAT JUMP · SAMPLER, and with SHIFT: KEYBOARD · PAD FX 2 (roll) · BEAT LOOP · KEY SHIFT. SHIFT + pad = delete cue / stop sample / 4× jump / reset key. Pad LEDs follow the console. |
| Mixer | TRIM, 3-band EQ, CFX filter, channel faders, crossfader (all 14-bit), CH CUE = headphone cue (SHIFT = quantize), HEADPHONES MIX blends cue ↔ master. |
| Beat FX | SELECT cycles the effect (SHIFT = back), BEAT ◀ ▶ the beat length, CH SELECT 1 / 2 / MASTER picks the deck(s), LEVEL/DEPTH, ON/OFF (SHIFT = all FX off). |
| LEDs | Play/cue blink states, sync, loop, channel cue, pads, Beat FX and the channel level meters are driven by the console. With SysEx allowed, the console sends the FLX4's keep-alive so it stays out of demo mode and reports its knob positions. |

**Audio:** the FLX4 is a 4-channel sound card. Settings → Audio output → pick the DDJ-FLX4, then switch on
**4-CH: MASTER 1-2 · PHONES 3-4**. Speakers then play the master out, and your headphones get the cue mix.

**No controller yet?** The **FLX4** button in the top bar opens a virtual DDJ-FLX4 that sends exactly the bytes
the real one does (SHIFT latches with a click or follows the Shift key), with LEDs lit by the console's replies,
and a MIDI monitor that names every message. When the hardware is connected the monitor shows its traffic too.

**Streaming services:** Spotify and Apple Music don't license their catalogues to third-party DJ apps, so a
Spotify or YouTube (iframe) track plays in a *playback-only* deck: play/pause, seek, volume and tempo (YouTube)
work from the controller, but EQ, FX, loops and scratch don't. Apple Music search gives 30-second previews with
full control. "YouTube (full control)" through the optional backend gives full control.

### DropMyBeats requests

Settings → DropMyBeats: server address and event code (and optionally the admin key or manager PIN). The **Requests**
crate shows the live queue, with each request's "In library" / "Not in library" match. With the key, a request is
marked *playing* on DropMyBeats as soon as its deck starts.

### Other controllers

Profile "Custom map" follows the DDJ-SX family (decks on channels 1–2, mixer on 7, pads on 8–9). If a control
does nothing, press LEARN next to its function and move it.

## Project layout

```
public/worklets/deck-processor.js   sample-accurate deck engine (scratch, reverse, loops, slip)
src/audio/     engine, deck, fx, pitch shifter, analysis (BPM/key/waveform), sampler, demo synth
src/sources/   iTunes, Audius, Jamendo, YouTube, Spotify (PKCE), backend, URL
src/ui/        decks, jog wheel, waveforms, pads, FX, mixer, browser, settings
src/midi/      Web MIDI: DDJ-FLX4 driver (flx4.ts), browse/load bus, generic map + learn
server/        optional Node backend (no dependencies) + Dockerfile
```
