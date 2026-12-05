# StickWIX

A no-code 2D game maker for beginners (10+) that runs in the browser on computers, tablets and phones, and works offline. No accounts, no servers. Games are made from three ideas:

1. **Stickers**: ready-made behaviours you stick onto a Kind of object (Platformer Controller, Solid, Collectible, Hurts Player, Patrol, Shooter, Breakable, Follow Mouse, Animator, Spawner… 26 in all), each tuned with a few sliders.
2. **Sentence rules**: logic written as a fill-in-the-blank sentence, e.g. _When [Hero] touches [any Coin] → [that Coin] disappears and [Score] goes up by [1]_. Every blank is picked from a menu.
3. **Show-me**: while playing, press **F2**, pick what just happened, act out what should happen in the frozen game, and StickWIX writes the rule.

Rules can also be viewed as a **Block board**: each rule as When → checks → actions blocks joined by glowing wires, with the same pickers.

For bigger logic there is **Wire code** (⚡ in the Rules panel): programs made of boxes you wire together on a canvas you can pan and zoom. A **When** box starts a flow. The flow then runs along the wires through **Check** boxes (with a yes and a no output, several checks joined by and/or), **Do** boxes (any action), and boxes that steer it or remember things:

| Box | What it does |
|---|---|
| Repeat | Sends the flow out of "each time" N times, optionally a gap apart, then out of "after" |
| Pick a way at random / Take turns | 2–8 outputs: one at random, or each in turn |
| Wait for both | Goes on once the flow has reached both input A and input B |
| Only the first time | "first time" once, "after that" every later time |
| Cooldown | Passes at most once every N seconds, the rest go out of "too soon" |
| Gate | An on/off switch: "open", "close" and "flip" inputs, flow arriving at "try" passes only while it is open |
| Every Nth time | Counts arrivals, every Nth goes out of "every Nth"; has a "reset" input |
| Repeat while | Loops while its checks are true (every frame or a gap apart), then goes out of "after" |
| Switch on a number | Compares any number to up to 8 cases (exactly, or the first it is at least) plus "other" |
| For each object of a Kind | Runs once per object; boxes after it can say "that [Kind]" for the current one |
| Pick one object | The nearest, farthest, a random, the oldest or the newest object of a Kind, or "none" |
| Function / Call | A named flow that call boxes run, keeping their "this object" and "that [Kind]"; functions can call each other |
| Wait one frame | Goes on at the next frame, for per-frame loops |
| Stop waiting flows | Cancels this program's pending waits and loops, optionally forgetting what memory boxes remember |
| Wire dot | Passes the flow on, for tidying wires |
| Sticky note | A comment |

One output can feed many boxes: they all run, the top box first, and a wait on one wire does not hold up the others. Many wires can arrive at one box. Wires may loop back to make a forever loop as long as the loop contains a wait; a loop without one is stopped and reported after Play. Programs belong to the whole game, a scene or a Kind (then each object runs its own flow and memory boxes remember per object). Boxes with empty blanks are skipped until they are filled in. Two motion actions, "move forward" (along the object's rotation) and "launch at an angle", work in rules and wire code alike.

Presets exist at every level: three starter games (Platformer, Top-down, Clicker), 24 object presets and 16 rule presets. A finished game exports as **one HTML file** that plays offline anywhere.

## What you can build

| Area | What is there |
|---|---|
| Mouse | Left/right/middle buttons, "held down for N seconds" (mining), let go, hover onto/off, mouse wheel, custom pointer (crosshair, hand, hidden, any picture), pointer lock with relative movement, right-click menu blocked |
| Animation | Named animations per Kind (walk, jump, mine…), Animator sticker that switches them by state, "flip through frames by itself" switch, play/stop/show-frame actions, "animation finishes" trigger |
| Logic | 23 triggers (every frame, messages, "becomes true", "while true", stops touching…), 15 checks with NOT, 50 actions; every number blank takes object properties, mouse/time/camera readings, distance/angle, tile at a place, maths and random |
| World | Create at the mouse snapped to a grid, place/remove tiles while playing, glide, head towards, point towards, clone, tint, size, see-through, layers, speech bubbles |
| Screen | Text, buttons, images, value bars and panels; text changes from rules; sparks, screen flash, shake, zoom, camera follow/move, slow motion, full screen, pause key |
| Help | **How do I…?** (F1): type what you want in your own words, get step-by-step pictures. Fully offline: phrase and synonym folding, spelling correction and BM25 ranking over 48 recipes |

The editor has an activity rail (Build / Logic / Game / Check), a collapsible drawer, a resizable inspector, scene tabs, a command palette (Ctrl/⌘ K), a shortcut sheet (?), and number keys 1–9 to jump between sections.

## Phones and tablets

Open **https://subtoferalsloth11.github.io/StickWIX/** (or add it to the home screen).

- On a phone the sections sit in a bar along the bottom, and the panels and inspector slide up over the scene, one at a time. Turned sideways, they open at the sides instead.
- Tap a picture or preset to drop it in the middle of the screen, or hold it and drag it to a spot. One finger moves things and paints; on empty space it scrolls. Two fingers pinch to zoom.
- Games that use the keyboard get on-screen controls on touch screens, in Play and in exported games: a pad for the arrow/WASD keys and a button for every other key the game reads (Jump for platformers). They hide when a real keyboard is used.

## Getting started

Requires Node 22 and pnpm.

```sh
pnpm install
pnpm dev          # builds the game-player template the first time, then http://localhost:5199
```

Open the page, take the guided tour (offered on first launch, or **Help → Guided tour**), or press **New game** and pick a starter.

No server? `pnpm build:file` writes `dist-file/StickWIX.html`, the whole editor with built-in art, sound and the game player inlined. Double-click it to open it from `file://`. Projects are saved in that browser's storage for local files.

Pushing to `main` builds the editor and publishes it to GitHub Pages (`.github/workflows/pages.yml`). Exported games committed to the repo (`the-human-quiz.html`, a folder with an `index.html`) are published beside it.

## Scripts

| Script | What it does |
|---|---|
| `pnpm dev` | Editor dev server (port 5199). Builds `public/player-template.html` first if missing. |
| `pnpm build` | Player template, type check, then the editor into `dist/` (static files; host anywhere). |
| `pnpm build:file` | Same checks, then the editor as one self-contained `dist-file/StickWIX.html` that runs from `file://`. |
| `pnpm build:player` | Single-file game player → `public/player-template.html`, fails if over 700 KB. |
| `pnpm test` | Unit and integration tests (Vitest, jsdom, fake IndexedDB, headless runtime). |
| `pnpm test:e2e` | End-to-end tests (Playwright, Chromium, one worker). `perf.spec.ts` runs headed to measure the real GPU. |
| `pnpm lint` / `pnpm typecheck` | ESLint (with layer rules) and strict TypeScript. |
| `pnpm assets` | Re-downloads and slices the built-in CC0 art and sound into `public/assets/builtin/`. |

One-off: `npx playwright install chromium` before the first `pnpm test:e2e`. `pnpm tsx scripts/make-stress-fixture.ts` regenerates the 200-object performance fixture.

## How it fits together

```mermaid
flowchart LR
  subgraph Editor [Editor - React]
    UI[Panels, canvas, rules, Show-me UI] --> Store[Zustand + Immer store<br/>undo/redo patches]
  end
  Store -->|autosave| DB[(IndexedDB<br/>projects + asset blobs)]
  Store -->|snapshot on Play| Runtime
  subgraph Runtime [Runtime - no React]
    Game[Game: fixed 60 Hz loop] --> World[World: objects, AABB physics]
    Game --> Rules[Rule interpreter]
    World --> Stickers[15 sticker modules]
  end
  Runtime --> Pixi[PixiJS renderer]
  Store -->|export| Player[Single-file player<br/>player-template.html]
  Player --> Runtime
```

| Folder | Contents |
|---|---|
| `src/model/` | The project document: Zod schema (single source of truth), migrations, defaults, Kind/object override resolution, rule → English sentence, rule state (ok / incomplete / broken) and reference finding. |
| `src/runtime/` | The game engine, React-free and headless-testable: fixed-step loop, world and AABB/tile physics, sticker modules, rule interpreter (triggers, conditions, actions, scheduler, runaway guard), values, scenes, camera, screen UI layer, Web Audio, PixiJS renderer, `?fps` overlay. |
| `src/showme/` | Show-me: freeze session, intent log, generalisation (`any`/`that` Kind), intents → rule. |
| `src/lint/` | Common-mistake warnings. |
| `src/presets/` | Starter games, object presets, rule presets and copy-with-fresh-ids insertion. |
| `src/storage/` | IndexedDB, debounced autosave, single-writer tab lock, `.stickwix` project files, asset import limits. |
| `src/export/`, `src/player/` | Game export (assets inlined as data URLs) and the player that runs exported games. |
| `src/editor/` | The React editor: home, canvas, inspector, rules, values, screen layer, Show-me overlay, pixel editor, tour, help, warnings. |

ESLint forbids `runtime/`, `model/`, `showme/`, `lint/` and `player/` from importing editor code or React, so exported games stay small (the player template is about 631 KB).

Key behaviours: Play runs on a deep copy of the document, so Stop always restores the editor exactly; the simulation steps at a fixed 1/60 s regardless of display rate; rules run game → scene → Kind, each in list order; a rule chain that re-triggers itself more than 64 times in one moment is cut and flagged; at most 1,000 live objects per scene; objects more than one screen outside the scene are removed and fire "leaves the scene".

## Files

- **Projects** live in the browser's IndexedDB. Use **Export project file** (`.stickwix`, a zip of `project.json`, `meta.json` and `assets/`) to back up or move a game; **Import** on the home screen opens one as a new project. Invalid files are refused without changing anything.
- **Exported games** are a single `.html` file: no editor UI, letterboxed to the window, "Click to play" to start sound. "Remember between plays" values are kept in the player's `localStorage` by value name.
- **Your own art**: draw multi-frame sprites (8×8 to 128×128) in the pixel editor, or import PNG pictures (up to 2048×2048 and 5 MB) and WAV/MP3 sounds (up to 10 MB).

## Asset licences

Every built-in picture and sound is **CC0 1.0** (public domain), so exported games can be shared freely without attribution: Kenney's Pixel Platformer, Pixel Platformer Food Expansion, Tiny Dungeon, Tiny Town, UI Pack (Pixel Adventure), Interface Sounds, Impact Sounds, Digital Audio and Music Jingles (kenney.nl), and Juhani Junkala's "Chiptune Adventures" music (opengameart.org). A few small sprites (star, bullet, fireball, rock, cookie) were drawn for StickWIX and are also CC0. Sources, download URLs and per-file usage are listed in [`public/assets/builtin/LICENSE.txt`](public/assets/builtin/LICENSE.txt).

## Browser support

Latest Chrome, Edge, Firefox and Safari: on desktop with mouse or trackpad and keyboard, and on phones and tablets (iOS Safari, Android Chrome) with touch. See [Phones and tablets](#phones-and-tablets).
