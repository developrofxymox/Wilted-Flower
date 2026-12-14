# Wilted Flower — `ascii-engine`

A browser 3D-to-ASCII action RPG and boss-rush engine built on **Three.js**, **TypeScript**, and **Vite**.

The game renders a real 3D scene through a tilted 3/4 orthographic camera and composites it via the **Engine V2.2 Multi-Tier ASCII Pipeline** — combining woodcut-styled shadowed terrain with topographic contours and weathered trail flagstones, coarse world-locked directional ASCII rivers with real-time reflections and dynamic wakes, depth-tested typographic grass and wildflowers, 6 multi-species ASCII-canopy trees, split-locked 2× high-detail articulated characters, subtle consistent ASCII rainfall with sheet-lightning sky flashes, quarter-res black silhouette halos, and Karis-weighted optical white bloom.

Players progress from an optional **Tutorial Proving Glade** through a **5-Act Midnight-to-Noon Campaign** with **run-scoped procedural randomness**, **7-room looping Gothic catacombs**, **multi-stage mechanical puzzles**, **3 distinct endings**, a **persistent `localStorage` save system**, and a **14-mood procedural Web Audio soundtrack & realistic storm/thunder engine**.

---

## Running & Building

```bash
npm install        # install dependencies
npm run dev        # start the Vite dev server (fast HMR, no type-checking)
npm run build      # tsc && vite build (strict type-check + production bundle)
npm run preview    # serve the production bundle locally
```

`npm run build` runs full strict TypeScript verification (`tsc`) before bundling with Vite.

---

## Controls

All core keybinds are customizable via the Controls tab in the Tuning Drawer (`src/core/Keybinds.ts`):

| Default Input | Action |
| --- | --- |
| `W A S D` / Arrow Keys | Move |
| `Mouse` | Aim traveler facing, melee sweeps, and `Ember Lance` |
| `Left-Click` (`LMB`) | Weapon combo (with 140 ms combat input buffering) |
| `Right-Click` (`RMB`) | Deflect / Parry (reflects cyan danmaku orbs, restores `+1.0` Ember charge & builds boss posture) |
| `Space` | **Double Dash** (2 charges with `+0.15s` dodge i-frames; upgrades to **Blight Dash** at Corruption ≥ 25) |
| `Shift` | Sprint (drains stamina) |
| `Q` | **Ember Lance** — ranged solar-cyan bolt (`3`-charge meter refilled by melee hits & parries) |
| `T` | **Handheld Torch** — toggle off-hand warm flickering amber light (auto-stows/restores 2H weapons) |
| `R` | Drink **Healing Flask** (restores 45% max HP) |
| `E` | Interact (NPCs, Boss standoff dialogue, Ember Braziers, Catacomb archways, Puzzle pedestals, Shrines, Poison Nodes) |
| `I` / `Tab` / `Esc` | Open / close the right-docked **Tuning & Loadout Drawer** (live paused preview) |
| `Scroll Wheel` | Zoom orthographic camera in / out (isolated from drawer scrolling) |
| `F2` (dev only) | Toggle the in-world Level Editor overlay |

---

## Player Arsenal, Loadout & Combat Systems

### 3 Equippable Main-Hand Weapons (`Weapon.ts`, `Player3D.ts`, `Engine.ts`)
Pre-allocated at boot for zero-allocation weapon swapping in the Loadout drawer:
- **`moonlit_blade` (1-Handed, Torch-Compatible — Default)**: Balanced swing cadence, medium reach, crisp moonlit cyan-white blade (`#9cecff`), and reliable parry rhythm.
- **`sentinel_greatsword` (2-Handed Heavy)**: Slower windup/recovery (`~1.35×` duration), **`1.35×` wider & longer** crescent slash arc, **`1.55×` HP damage**, heavy posture impact, and broad notched glacial-blue blade (`#66c2ff`) with 2-handed support-hand rig tracking.
- **`ash_twin_sickles` (Dual-Wielded Agile)**: Rapid alternating left/right swings (`~0.68×` duration, fastest dash-cancel window for weaving through Touhou bullet curtains), `0.65×` per-hit damage, and twin curved jade-silver sickles (`#88f2c4`) in both hand sockets.

### Off-Hand Handheld Torch (`T`)
- Pre-allocated wooden/iron torch prop mounted in `leftHandSocket` paired with a warm flickering amber `PointLight` (`castShadow = false`).
- `torchLight.visible` remains permanently `true` (toggling `intensity` only) so WebGL shader programs never recompile or hitch on toggle.
- Toggling ON while holding a 2H/dual weapon automatically swaps to `moonlit_blade` and remembers the prior weapon so stowing with `T` cleanly restores it.

### Ranged Ability — *Ember Lance* (`Q`)
- Draws from a **3-charge meter** (starts full on act load and refills at Ember Braziers).
- Fires a fast solar-cyan lance (`speed = 24`) via `HazardPool`'s friendly projectile pool (0 extra draw calls, 0 allocations) with a `0.28s` cooldown and brief `0.12s` cast pose.
- **Combat Synergy**: Landing a melee hit restores `+0.35` charge; landing a clean **Parry** restores `+1.0` full charge immediately. Shatters Boss 2 Blight Clones in 1 hit, damages Boss 4/5 Sun-Banners, punishes blinking `ash_caster` mages, and triggers outdoor/dungeon puzzle nodes.

### Core Combat & Checkpoints (`Engine`, `PlayerStats`, `EmberBrazier`)
- **2-Charge Double Dash & `+0.15s` Dodge i-Frames**: Two discrete stamina-gated dash charges with dirty-checked HUD pips.
- **2-Parry Boss Stagger & 140 ms Input Buffer**: Timed parries deflect melee strikes and electric-cyan danmaku projectiles (`1.8×` return speed, heavy HP + posture damage) for a **1.6s Stagger** punish window.
- **Pre-Boss Ember Brazier Checkpoints (`EmberBrazier.ts`)**: Placed at the end of every pre-boss run-up; auto-kindles on approach to save checkpoint state, restore full HP/flasks/Ember charges, and enable instant fade-respawn directly outside the boss arena.

---

## Campaign, 7-Room Catacombs, Hard Puzzles & 3 Endings

Defined canonically in [`src/world/LevelDefinitions.ts`](src/world/LevelDefinitions.ts) and orchestrated by [`src/core/LevelManager.ts`](src/core/LevelManager.ts), [`src/world/ProceduralWorldGen.ts`](src/world/ProceduralWorldGen.ts), and [`src/world/PuzzleSystem.ts`](src/world/PuzzleSystem.ts):

| Act | Level | Biome, Run-Up & Puzzle | Boss | Catacomb Dungeon / Secret Content |
| --- | --- | --- | --- | --- |
| **0** | **Proving Glade** (`act0_tutorial`) | Serene twilight tutorial glade (`TutorialOverlay`) | Training Husk & Ash Caster | Interactive combat, dash, parry & shrine lessons |
| **I** | **I. The Hollow Crossing** (`act1_hollow`) | Moonlit valley, cross-river ford, 40u Sunken Causeway (**5 Moon-Lantern Wind-Snuff Trial**) | **The Hollow Sentinel** (2 phases) | *The Drowned Cellar* (7-room catacomb) → **Sunken Vessel** (+1 Flask) & **Seal I (*Frostbound Seed*)** |
| **II** | **II. The Ashen Orchard** (`act2_orchard`) | Wilted deadwood valley, 40u Deadwood Tunnel (**4 Ordered Blight Totems Purge**) | **The Blind Gardener** (2 phases, persistent flanking clones) | *The Rooted Reliquary* (7-room catacomb) → **Briar Reflex** (wider parry window) & **Seal II (*Waking Root*)** |
| **III** | **III. The Burning Field** (`act3_wheatfield`) | Golden sunset wheatfield, Lantern Walk | **The Ronin** (2 phases, flowing iaido + Touhou spell-cards) | *The Buried Shrine* (secret roadside lore unlocking unique Ronin dialogue) |
| **IV** | **IV. The High Colonnade** (`act4_colonnade`) | Dawn viaducts, terraced limestone promenade | **The Spire Vanguard** (3 phases: *Gilded Phalanx* → *Ascension of the Sun-Dial* → *Zenith Eclipse*) | Guided colonnade skirmishes |
| **V** | **V. The Sunlit Citadel** (`act5_citadel`) | Noon sanctuary, twin-colonnade ascent | **The Pale Sovereign** (3 phases, Sovereign Sky-Joust, 3/4-beam Sun-Clock & Noon Starfall) | Final showdown & 3-Ending Resolution |

### Expanded 7-Room Gothic Catacombs & Multi-Stage Puzzles
- **7-Room Interconnected Catacombs (`80 × 75` units)**: Acts I & II off-map dungeons (`DUNGEON_CHAMBER`) feature looping Gothic architecture (Entry Antechamber, Grand Catacomb Nave, Wing A Ossuary Hall & Grand Boon Sanctum, North Reliquary Crossing, Wing B Conduit Vestibule, and a `20.6 × 22.0` Grand Octagonal Seal Chamber), 22 iron torch sconces (nearest-4 dynamic `PointLight` pooling), and 11 guards while staying `<= 5` batched draw calls.
- **4 Multi-Stage Mechanical Puzzles (`PuzzleSystem.ts`)**:
  - **L1 Run-Up — *The Five Moon-Lanterns***: Ignite all 5 lanterns (`T` torch, melee, or `Q` Ember Lance) before the `13.5s` wind-snuff timer expires (+1 flask + Wing B lore hint).
  - **L2 Run-Up — *The Four Resonance Blight Totems***: Shatter all 4 totems in the run-seeded resonance order within `10.5s`; wrong hits trigger a crimson backlash hazard.
  - **L1 Wing B — *Trial of the Frostbound Seed***: 5-pillar pentagram conduit requiring 2 charges per pillar under dual cyan (parryable) and crimson (dodge) volleys. Unlocks **Seal I**.
  - **L2 Wing B — *Trial of the Waking Root***: 5-pillar 3-round escalating memory trial (`3 → 4 → 5` run-seeded steps) under live crimson ground hazards. Unlocks **Seal II**.

### 3-Ending System (`Engine.ts`, `VictoryScreen.ts`)
Evaluated on defeating **The Pale Sovereign** (and inspectable anytime via Ending Preview buttons in the Levels & Run drawer):
1. **Ending I — *Noon Restored*** (Standard): Radiant solar-gold epilogue.
2. **Ending II — *The First Seed*** (Dungeon Puzzle Ending): Triggers when both **Seal I** and **Seal II** are claimed; luminous emerald-gold dawn epilogue.
3. **Ending III — *Bearer of the Wilt*** (Loss-Threshold Ending): Triggers when the player accumulates **`>= 2` deaths to every boss** across Acts I–V; haunting pale ash-indigo epilogue.

---

## Run-Scoped Randomness & Persistent Save System

- **Run-Scoped Seed (`runSeed`)**: Generated once per session/run and reset only on Victory / Play Again or a fresh page refresh (never on level retry). Deterministically varies valley terrain/rivers/groves, skirmish and dungeon entrance sides, boss run-up length/width & lantern/totem stagger, catacomb nave architecture (`pillared_nave` vs `cross_vault`) + Wing A/B mirror + guard positions, and L2 puzzle sequences.
- **Persistent `localStorage` Save System (`src/core/SaveSystem.ts`)**:
  - Stores `runSeed`, active act, weapon & torch loadout, claimed boons, dungeon seals, per-boss death breakdown, run timer, kindled Ember Brazier checkpoint, HP/flasks/Ember charges, and Virtue/Corruption (`ascii-engine.save.v1`).
  - Auto-saves on act load, brazier kindle, boon claim, and seal claim; clears automatically on run completion.
  - Exposes **`CONTINUE SAVED RUN`** (with seed, time, boons & seals summary) on [`StartScreen.ts`](src/ui/StartScreen.ts) and manual **Save / Clear Save** + live Seed `#XXXX` readout in [`InventoryModal.ts`](src/ui/InventoryModal.ts).

---

## Procedural Soundtrack & Realistic Storm/Thunder Audio

- **Adaptive Procedural Soundtrack (`src/audio/SoundtrackSystem.ts`)**:
  - Zero-allocation Web Audio synthesizer with algorithmic stereo cathedral reverb, smooth dual-bus crossfading, pause ducking, and 14 distinct 4-bar themes (`title`, `act0_tutorial`, `act1_hollow`–`act5_citadel`, `dungeon`, `boss_p1`–`boss_p3`, `victory_noon`, `victory_seed`, `victory_wilt`) plus a boss-defeat resolution cadence.
- **Storm, Rain & Thunder Engine (`src/audio/WeatherAudioSystem.ts`)**:
  - Pre-generated looping pink/brown noise rain and gentle breeze beds, a `360 Hz` stone-muffle low-pass filter when underground in catacombs, and 3-layer distance-scaled speed-of-sound delayed thunder (`triggerThunder(distance01)`).
  - Controlled via the **Audio & Soundtrack** card (Mute All, Soundtrack Volume, Storm & Thunder Ambience sliders) in the Controls tab.

---

## Boss AI, Danmaku & Articulated Character Rigs

- **Unified Boss State Machine (`BossController.ts`, `BossRoster.ts`, `EnemyManager.ts`)**:
  - **Boss 1 (`hollow_sentinel`)**: Heavy broadsword combos, shockwave slams, and parriable windups.
  - **Boss 2 (`blind_gardener`)**: Up to 3 persistent flanking Blight Clones (`stalk | windup | lunge | recover`) and slowing blight pools.
  - **Boss 3 (`the_ronin`)**: Chained `ronin_flow` iaido swordplay with crimson crescent slash-arcs, dishonorable-strike standoff counter, and Phase 2 *Stance of Stillness* Touhou spell-cards.
  - **Boss 4 (`spire_vanguard`)**: 3-phase celestial duel (*Gilded Phalanx* → *Ascension of the Sun-Dial* → *Zenith Eclipse*) featuring Solar Prism Lattice volleys, Flanking Vault-Strike, escalating 2→3-beam Sun-Clock sweeps, Prism Bloom → Blade Flurry, Zenith Prism Tempest, Eclipse Meteor Lattice, arena-rim constriction, and a Quadruple Sky-Joust Finale.
  - **Boss 5 (`pale_sovereign`)**: 3-phase finale with Sovereign Sky-Joust, 3/4-beam Overcharged Sun-Clock, and 16-meteor Noon Starfall.
- **Fluid Character & Boss Animation (`ArticulatedRig.ts`, `Enemies.ts`, `EnemyLayer.ts`)**:
  - Adaptive state-transition cross-damping, expressive banking stride cycles, 2H greatsword support-hand tracking, dual-sickle choreography, airborne/dive posing (`airHeight`, `isAirDiving`), and 3-phase `setPhaseVisual()` escalation.
  - Upgraded modular boss silhouettes: Spire Vanguard's articulated gilded seraph wings, radiant halo & 4 orbiting prism shards; Pale Sovereign's fractured sundial halo; Hollow Sentinel's war-horns & glacial eye glints; Blind Gardener's thorny antler crown; Ronin's layered sode/kusazuri armor.
- **Zero-Allocation Hazard Pool (`HazardPool.ts`)**: 256 instanced danmaku orbs (0.68× fair core hitboxes, curving streams, delayed blooms, friendly `Ember Lance` bolts), 32 beam lanes, 4 rotating Sun-Clock beams, 40 ground zones, 32 meteor lances, and 24 expanding rings.

---

## Engine V2.2 Multi-Tier ASCII Rendering Pipeline

Orchestrated by [`src/rendering/AsciiPostProcess.ts`](src/rendering/AsciiPostProcess.ts) and configured via [`src/rendering/V2RenderConfig.ts`](src/rendering/V2RenderConfig.ts):

1. **`GlyphAtlas`**: Multi-row density-ordered character ramps (world row, 2× character row, directional water-glyph row) in a single `CanvasTexture`.
2. **Multi-Pass Offscreen Separation**:
   - `worldRT` + `worldMaskRT` — opaque world solids, batched ruins/rocks, root-flared tree trunks, and 1×/frame texel-snapped PCF shadow map update.
   - `groundRT` — woodcut-styled ground shader (`GroundLayer.ts`) with topographic hillside elevation contours, dappled loam/moss stipple grain, weathered trail flagstones with recessed mortar, and wet riverbank pebbles.
   - `waterBaseRT` — mirror river shader (`WaterLayer.ts`) with screen-space reflections, rock-parting flow tensors, and a 32-node CPU-advected dynamic wake buffer.
   - `charRT` + `charMaskRT` — depth-occluded 2×-fine articulated characters (`ArticulatedRig`, `Player3D`, `EnemyLayer`) with split grid locking (player-locked vs. world-locked).
   - `grassRT` & `canopyRT` — depth-tested typographic grass/wildflowers (`GrassLayer.ts`) and 6-species ASCII tree canopies (`ForestLayer.ts`: `pine`, `cypress`, `oak`, `willow`, `birch`, `wilted` using a single 12-cell ASCII leaf atlas, 3-plane woodcut value hierarchy, and moonlit crescent rims).
   - `atmoRT` & `weatherScene` — half-resolution drifting FBM mist plus subtle, consistent nearly-vertical ASCII raindrops (`|`, `:`, `'`, `;`, `,`) and 8-dot ASCII-stippled puddle ripples (`WeatherLayer.ts`) synced with sheet-lightning post-process sky flashes (`uLightningFlash`).
3. **Quarter-Res Black Halo & Karis-Weighted White Bloom**: Crisp figure-ground contrast with luminance clamping (`<= 1.15`) and filmic tone grading that preserves crimson/cyan telegraph saturation.

---

## Performance & Memory Optimizations

- **Zero Per-Frame Heap Allocations**: Hot loops across `Engine`, `EnemyManager`, `BossController`, `HazardPool`, `EnemyLayer`, `AsciiPostProcess`, `ArticulatedRig`, `PuzzleSystem`, `SoundtrackSystem`, `WeatherAudioSystem`, and `CollisionSystem` reuse pre-allocated scratch objects and fixed pools.
- **Single-Pass Matrix World Freeze**: `AsciiPostProcess.render()` updates world matrices once per frame and freezes `matrixWorldAutoUpdate` across multi-pass renders.
- **Static Geometry Batching (`RuinsAndRocks`)**: Merges static architecture, pillars, arches, 7-room catacomb walls, and rocks into `<= 5` batched draw calls.
- **Multi-Cell AABB Spatial Hash (`CollisionSystem`)**: 4-unit spatial cells with stamp-based deduplication for fast collision resolution and 256-projectile overlap queries.
- **Zero-Hitch Shader Warm-Up & Torch Stability**: `Engine.warmupShaders()` pre-compiles active scenes behind the transition curtain; `torchLight.visible = true` permanently prevents WebGL shader recompilation on torch toggles.
- **Dirty-Checked HUD & Complete GPU Disposal**: `Hud` dirty-checks every meter/pip/loadout indicator; `InputManager` caches container rects; `Player3D` throttles portrait readbacks to ~4 Hz; all layers cleanly dispose GPU buffers, textures, materials, and Web Audio nodes.

---

## Directory Map

```text
ascii-engine/
├── index.html                        # Vite entry mounting #app -> /src/main.ts
├── package.json                      # Dependencies (three) + scripts (dev, build, preview)
├── tsconfig.json                     # Strict TS config (verbatimModuleSyntax, erasableSyntaxOnly)
├── vite.config.ts
├── public/                           # Static icons/assets
└── src/
    ├── main.ts                       # App bootstrap: Engine + LevelManager + optional dev Editor
    ├── style.css                     # HUD, Start/Death/Victory overlays, Right-Docked Tuning Drawer
    │
    ├── audio/                        # Procedural Web Audio soundtrack & weather soundscape
    │   ├── SoundtrackSystem.ts       # 14-mood adaptive procedural synth, cathedral reverb & boss cadences
    │   └── WeatherAudioSystem.ts     # Rain/breeze beds, 360Hz dungeon stone-muffle & 3-layer thunder
    │
    ├── combat/
    │   └── HazardPool.ts             # Pooled danmaku (256 orbs + Ember Lance), beams, Sun-Clock, meteors, rings
    │
    ├── core/                         # Simulation, loop, physics, stats, persistence & level orchestration
    │   ├── Engine.ts                 # Game loop, camera, arsenal, parry, checkpoints, saves & audio wiring
    │   ├── InputManager.ts           # Cached-rect mouse NDC, customizable keybinds, wheel & consume APIs
    │   ├── Keybinds.ts               # Rebindable action keymap, labels & localStorage persistence
    │   ├── SaveSystem.ts             # Versioned localStorage run persistence & runSeed derivation helpers
    │   ├── CollisionSystem.ts        # Multi-cell AABB 2D spatial hash (zero-alloc resolve & overlaps)
    │   ├── PlayerStats.ts            # HP, stamina, 2-charge double dash (+0.15s i-frames), flasks, blight slow
    │   ├── EnemyManager.ts           # Enemy & clone AI, melee/parry/stagger combat, VFX pools
    │   ├── InventorySystem.ts        # Equipped gear & bag; cached getCombatStats()
    │   ├── ProgressionSystem.ts      # Corruption/Virtue alignment, dialogue buckets & quest state
    │   ├── LevelManager.ts           # Builds/rebuilds terrain, layers, portals, braziers, puzzles & enemies
    │   ├── LevelTheme.ts             # Per-act palettes, lighting directions & weather themes
    │   ├── TerrainGrid.ts            # Single CPU+GPU terrain & elevation DataTexture source
    │   ├── world.ts                  # Shared world bounds & player collision radius
    │   └── types.ts                  # Shared interfaces (IRenderLayer, FrameContext, InputState)
    │
    ├── data/
    │   ├── AssetRegistry.ts          # Enemy archetypes, 3D model factories, colliders & custom PNGs
    │   ├── items.ts                  # Weapon & armor item definitions
    │   ├── levelTypes.ts             # Serialized LevelData, PlacedEntity & CustomPngAsset schemas
    │   ├── dialogue.json             # NPC, shrine & boss dialogue tables
    │   └── deathQuotes.json          # Contextual death-screen quotes
    │
    ├── editor/                       # Dev-only level editor (tree-shaken in prod)
    │   ├── EditorController.ts
    │   ├── EditorPanel.ts
    │   └── editorTypes.ts
    │
    ├── enemies/
    │   ├── BossController.ts         # Unified multi-phase boss AI, stance/combo branching & posture
    │   └── BossRoster.ts             # Declarative movesets & phases for all 5 campaign bosses
    │
    ├── rendering/                    # V2.2 multi-tier ASCII pipeline, shaders & 3D procedural models
    │   ├── AsciiPostProcess.ts       # Multi-pass RT pipeline, split grid-lock compositor, bloom & lightning
    │   ├── GlyphAtlas.ts             # Density-ordered multi-row character atlas CanvasTexture
    │   ├── V2RenderConfig.ts         # V2.2 lookdev config schema & curated per-act defaults
    │   ├── ProceduralNormals.ts      # Seamless procedural normal maps + V2 surface shader patching
    │   ├── GroundLayer.ts            # Woodcut ground shader (elevation contours, stipple, flagstones, pebbles)
    │   ├── WaterLayer.ts             # Mirror water shader, reflections, rock eddies & 32-node wakes
    │   ├── GrassLayer.ts             # Depth-tested typographic grass blades & wildflowers
    │   ├── ForestLayer.ts            # 6-species trees (pine/cypress/oak/willow/birch/wilted) & 12-cell leaf atlas
    │   ├── WeatherLayer.ts           # Subtle consistent ASCII rain, 8-dot ripples, lightning & FBM mist
    │   ├── RuinsAndRocks.ts          # Batched static architecture, rocks & 7-room catacomb dungeon kits
    │   ├── WorldModelsLayer.ts       # Unified 3D buildings, NPCs, shrines, nodes, props & pooled torches
    │   ├── EmberBrazier.ts           # Pre-boss checkpoint brazier prop, flame VFX & warm light
    │   ├── SunSealPortal.ts          # Boss-victory progression portal VFX
    │   ├── ArticulatedRig.ts         # Cross-damped procedural humanoid rig, 2H/dual weapons & boss accessories
    │   ├── Player3D.ts               # Traveler rig, 3 weapon meshes, slash arcs, handheld torch & 64×64 portrait
    │   ├── Weapon.ts                 # Player weapon stat table, swing timing, reach & parry flash
    │   ├── EnemyLayer.ts             # Enemy/boss rigs, Blight Clones, Sun-Banner, sparks & shockwaves
    │   ├── Characters.ts             # Traveler & NPC procedural models
    │   ├── Enemies.ts                # Regular enemy & boss model factories
    │   ├── Weapons.ts                # Procedural sword/greatsword/sickle/polearm model factories
    │   ├── Buildings.ts              # Cottage, dock, ruin & village prop builders
    │   ├── BuildingLayer.ts          # Legacy ASCII building sprite layer
    │   ├── Nature.ts                 # Tree/boulder/deadwood geometry builders
    │   ├── Progression.ts            # Poison Node & Light Shrine 3D builders
    │   ├── Lvl1.ts                   # Legacy Level 1 geometry helpers
    │   ├── Lvl2.ts                   # Legacy Level 2 geometry helpers
    │   └── modelUtils.ts             # Subtree disposal & shadow-flag utilities
    │
    ├── tools/
    │   └── pngToAscii.ts             # CLI PNG -> ASCII-prop JSON converter
    │
    ├── ui/
    │   ├── Hud.ts                    # Dirty-checked sidebar HUD, portrait, dash/Ember pips, loadout & boss bars
    │   ├── InventoryModal.ts         # Right-docked 4-tab Tuning/Loadout Drawer, Audio mixer, Saves & Ending preview
    │   ├── DialogueBox.ts            # Bottom-center interactive dialogue box
    │   ├── TutorialOverlay.ts        # Interactive Proving Glade step checklist overlay
    │   ├── StartScreen.ts            # Title screen, Continue Saved Run banner & Act selector
    │   ├── DeathScreen.ts            # Contextual death overlay with retry / main menu
    │   └── VictoryScreen.ts          # 3-Ending epilogue screen with time, boons, seals & boss deaths
    │
    └── world/
        ├── LevelDefinitions.ts       # Canonical Tutorial + Acts I–V configs, palettes, overrides, bosses & boons
        ├── ProceduralWorldGen.ts     # Run-seeded guided valleys, rivers, groves, 6-species trees & 7-room catacombs
        └── PuzzleSystem.ts           # Pre-allocated L1/L2 run-up & Wing B multi-stage mechanical puzzles
```

---

## Key Engineering Conventions & Gotchas

- **Strict TypeScript (`tsconfig.json`)**:
  - `verbatimModuleSyntax: true` — type-only imports **must** use `import type { ... }`.
  - `erasableSyntaxOnly: true` — **no** `enum`, `namespace`, or constructor parameter properties (`private x` in constructor signatures). Declare class fields explicitly.
  - `noUnusedLocals` & `noUnusedParameters` — unused variables/parameters fail `tsc`.
- **Coordinate System**: Gameplay 2D `(x, y)` maps to Three.js 3D `(x, groundY, -y)` with north along `-Z`.
- **Multi-Pass Clear Order (`AsciiPostProcess`)**: `renderer.autoClear` is disabled and every clear is explicit. `worldScene.background` is temporarily set to `null` during offscreen passes so Three.js's `forceClear` does not wipe color buffers during depth prepasses.
- **Light Count Stability**: Keep dynamic `PointLight` counts fixed (e.g., `torchLight.visible = true` permanently, modulating `intensity` only) to avoid synchronous WebGL shader recompilation freezes.
- **Luminance Clamping**: Combat VFX, blades, torch embers, and emissives stay clamped at `<= 1.1` linear luminance so Karis-weighted white bloom remains crisp without blowing out ASCII glyphs.
