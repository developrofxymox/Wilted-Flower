# Wilted Flower — `ascii-engine`

A browser 3D-to-ASCII action RPG and boss-rush engine built on **Three.js**, **TypeScript**, and **Vite**.

The game renders a real 3D scene through a tilted 3/4 orthographic camera and composites it via the **Engine V2.2 Multi-Tier ASCII Pipeline** — combining smooth dark shadowed floors, coarse world-locked directional ASCII rivers with real-time reflections and dynamic wakes, depth-tested typographic grass and wildflowers, split-locked 2× high-detail articulated characters, quarter-res black silhouette halos, and Karis-weighted optical white bloom.

Players traverse a **5-Act Midnight-to-Noon Campaign**, progressing from moonlit ruins through blighted orchards, a golden wheatfield, and sunlit aqueducts to the Sunlit Citadel, fighting five multi-phase bosses with Souls/Sekiro parry-posture combat and Touhou-inspired bullet-hell danmaku.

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

| Input | Action |
| --- | --- |
| `W A S D` / Arrow Keys | Move |
| `Mouse` | Aim traveler facing and sword sweep |
| `Left-Click` (`LMB`) | 3-hit sword combo (with 140 ms input buffering) |
| `Right-Click` (`RMB`) | Deflect / Parry (reflects cyan danmaku orbs & builds boss posture) |
| `Space` | **Double Dash** (2 charges with i-frames; upgrades to **Blight Dash** at Corruption ≥ 25) |
| `Shift` | Sprint (drains stamina) |
| `Q` | **Radiant Burst** — heal + radial stun/damage (unlocks at Virtue ≥ 25) |
| `R` | Drink **Healing Flask** (restores 45% max HP) |
| `E` | Interact (NPCs, Boss standoff dialogue, Mini-Dungeon archways, Shrines, Poison Nodes, Sun Seal Portal) |
| `I` / `Tab` / `Esc` | Open / close the right-docked **Tuning Drawer** (live paused preview) |
| `Scroll Wheel` | Zoom orthographic camera in / out (isolated from drawer scrolling) |
| `F2` (dev only) | Toggle the in-world Level Editor overlay |

---

## 5-Act Campaign, Procedural Worlds & Mini-Dungeons

Defined canonically in [`src/world/LevelDefinitions.ts`](src/world/LevelDefinitions.ts) and built by [`src/core/LevelManager.ts`](src/core/LevelManager.ts) + [`src/world/ProceduralWorldGen.ts`](src/world/ProceduralWorldGen.ts):

| Act | Level | Biome & Run-Up | Boss | Optional Side Content / Boon |
| --- | --- | --- | --- | --- |
| **I** | **I. The Hollow Crossing** (`act1_hollow`) | Moonlit valley, cross-river ford, sunken causeway | **The Hollow Sentinel** (2 phases) | *The Drowned Cellar* → **Sunken Vessel** (+1 Flask charge) |
| **II** | **II. The Ashen Orchard** (`act2_orchard`) | Wilted deadwood valley, blighted grove | **The Blind Gardener** (2 phases, persistent flanking clones) | *The Rooted Reliquary* → **Briar Reflex** (wider parry window) |
| **III** | **III. The Burning Field** (`act3_wheatfield`) | Golden sunset wheatfield, Lantern Walk | **The Ronin** (2 phases, flowing iaido + Touhou spell-cards) | *The Buried Shrine* (secret roadside lore unlocking unique Ronin dialogue) |
| **IV** | **IV. The High Colonnade** (`act4_colonnade`) | Dawn viaducts, terraced limestone promenade | **The Spire Vanguard** (2 phases, Sky-Joust & Sun-Banner Clock) | Guided colonnade skirmishes |
| **V** | **V. The Sunlit Citadel** (`act5_citadel`) | Noon sanctuary, twin-colonnade ascent | **The Pale Sovereign** (3 phases, Sovereign Sky-Joust, 3/4-beam Sun-Clock & Noon Starfall) | Final showdown & End-of-Run Victory summary |

- **Terrain Single Source of Truth (`TerrainGrid`)**: Encodes water SDF, blight intensity, dirt footpaths, and grass overrides into an RGBA `DataTexture` plus a normalized elevation `DataTexture` (`heightTex`) shared by CPU queries and all ground/grass/water shaders.
- **Off-Map Mini-Dungeons**: Acts I & II feature recessed gothic archway entrances that fade-teleport (`0.30s` curtain) into seeded procedural multi-room off-map crypts (`DUNGEON_CHAMBER`) lit by golden wall torches, containing lore echoes, puzzles, guardians, and persistent run boons.
- **Sun Seal Portal (`SunSealPortal`)**: Awakens upon boss defeat to transition smoothly to the next Act.

---

## Combat, Boss AI & Danmaku Systems

### Player Combat (`Engine`, `PlayerStats`, `Weapon`, `InventorySystem`)
- **2-Charge Double Dash**: Two discrete stamina-gated dash charges with i-frames and dirty-checked HUD pips.
- **Deflect / Parry & 2-Parry Stagger**: Timed right-click parries deflect melee strikes and electric-cyan danmaku projectiles back at the shooter (`1.8×` speed, heavy HP + posture damage). Breaking a boss's posture triggers a **1.6s Stagger** punish window.
- **140 ms Combat Input Buffer**: Single-slot action buffer prevents dropped slash, dash, or parry inputs during recovery or hitstop.
- **Gear, Alignment & Progression (`InventorySystem`, `ProgressionSystem`)**: Live weapon/armor swapping (`Iron Sword`, `Lantern Blade`, `Traveler Cloak`, `River Leather`, `Blight Weave`) and dual **Corruption / Virtue** meters driven by Poison Nodes and Light Shrines.

### Boss AI & Roster (`BossController`, `BossRoster`, `EnemyManager`)
All 5 bosses run on a unified, zero-allocation state machine (`BossController`) driven by declarative tables in `BossRoster.ts`:
- **Pre-Fight Standoff & Dishonorable Strike**: Bosses greet the player with non-blocking standoff dialogue; striking The Ronin during his standoff triggers his signature dishonorable-strike counter.
- **Boss 2 (`blind_gardener`)**: Spawns up to 3 persistent (`11s`) actively flanking clones (`stalk | windup | lunge | recover`) that circle the player, execute telegraphed scissor-lunges, or fire blight bolts. Shattering a clone drops a slowing Blight Pool; hitting or parrying the real jade-sheared Gardener instantly shatters all clones cleanly.
- **Boss 3 (`ronin`)**: Enforces melee spacing (`preventPassThrough: true`) with directional knockback swordplay, seamless chained `ronin_flow` articulated animations (hip/torso lead + alternating `swingDir` + dedicated crimson crescent slash-arc mesh), razor-thin overlapping `blade_flurry` iaido lines, and a Phase 2 (*Stance of Stillness*) escalation with a `1.48×` extended odachi and Touhou spell-card curtains (*Crimson Lotus Tempest*, *Dawn Ribbon Vortex*, *Frozen Amber Bloom*).
- **Boss 4 (`spire_vanguard`) & Boss 5 (`pale_sovereign`)**: Multi-pass aerial **Sky-Joust** dive-bombing (with anti-air cyan parry instant stagger), destructible center **Sun-Banner / Crown-Banner**, rotating 3-beam and Phase 3 4-beam **Overcharged Sun-Clock** lasers, 16-meteor **Noon Starfall**, and constricting outer sanctum rings.

### Touhou Danmaku & Hazard Pool (`HazardPool`)
Pre-allocated, instanced hazard engine handling dense bullet-hell and arena mechanics in minimal draw calls with zero per-frame allocations:
- **256-Orb Danmaku Pool** (1 `InstancedMesh` draw call) with Touhou-fair core hitboxes (`0.68×` visual radius), per-bullet curvature (`angularVel`), acceleration (`accel`), and suspended delayed blooms (`spawnLotusRing`, `spawnCurvingStream`, `spawnDelayedBloom`).
- **32 Beam Lanes & 4 Rotating Sun-Clock Beams** (telegraph corridor + glowing core).
- **40 Circular Ground Zones / Blight Pools / Meteor Targets** & **32 Falling Meteor Lances**.
- **24 Expanding Shockwave / Perimeter Rings** (damaging waves, non-damaging AOE pushbacks, and persistent arena rings).

---

## Engine V2.2 Multi-Tier ASCII Rendering Pipeline

Orchestrated by [`src/rendering/AsciiPostProcess.ts`](src/rendering/AsciiPostProcess.ts) and configured via [`src/rendering/V2RenderConfig.ts`](src/rendering/V2RenderConfig.ts):

1. **`GlyphAtlas`**: Bakes density-ordered character ramps (world row, 2× character row, directional water-glyph row) into a single `CanvasTexture`.
2. **Multi-Pass Offscreen Separation**:
   - `worldRT` + `worldMaskRT` — opaque world solids, batched ruins/rocks, trees, and directional PCF shadow map update (1×/frame).
   - `groundRT` — smooth unquantized terrain floor receiving texel-snapped PCF shadows.
   - `waterBaseRT` — mirror river shader (`WaterLayer`) with screen-space player/world reflections, rock-parting flow tensors, and a 32-node CPU-advected dynamic wake buffer.
   - `charRT` + `charMaskRT` — depth-occluded 2×-fine articulated characters (`ArticulatedRig`, `Player3D`, `EnemyLayer`) with split grid locking (player-locked vs. world-locked) to prevent glyph swimming.
   - `grassRT` & `canopyRT` — depth-tested typographic grass blades, wildflowers (`GrassLayer`), and overhead spire tree canopies (`ForestLayer`).
   - `atmoRT` — half-resolution (`0.5×`) smooth drifting FBM mist (`WeatherLayer`).
3. **Quarter-Res Black Halo & Optical White Bloom**:
   - `blackBloomA/B` darkens ground/grass behind solid silhouettes for crisp figure-ground contrast.
   - `whiteBloomA/B` uses a Karis-weighted 4-tap bright-pass clamped at `1.15` luma to prevent single-pixel bloom flashing during movement.
4. **Procedural Surface Normals (`ProceduralNormals`)**: Generates cached seamless stone, rock, bark, and armor normal maps and patches `MeshStandardMaterial` / `MeshPhongMaterial` shaders with outer-edge darkening, sky-bounce shadow lift, and decoupled player proximity aura.

---

## Performance & Memory Optimizations

The engine is engineered for locked 60 FPS with minimal GC pauses and clean VRAM management:
- **Zero Per-Frame Heap Allocations**: Hot loops in `Engine`, `EnemyManager`, `BossController`, `HazardPool`, `EnemyLayer`, `AsciiPostProcess`, `ArticulatedRig`, and `CollisionSystem` reuse pre-allocated scratch vectors, matrices, quaternions, and fixed-size pools.
- **Single-Pass Matrix World Freeze**: `AsciiPostProcess.render()` calls `worldScene.updateMatrixWorld()` once and temporarily disables `worldScene.matrixWorldAutoUpdate` across all multi-pass renders, eliminating 12 redundant full-scene graph traversals per frame.
- **Static Geometry Batching (`RuinsAndRocks`)**: Merges static architecture, pillars, arches, dungeon walls, and rock meshes by material into `<= 5` batched draw calls.
- **Multi-Cell AABB Spatial Hash (`CollisionSystem`)**: Inserts colliders into all overlapped 4-unit grid cells with stamp-based deduplication, shrinking `resolve()` and 256-projectile `overlaps()` queries to tight 1×1–2×2 cell lookups.
- **Material & Shader Deduplication**: `WorldModelsLayer` guards tonal-compression shader injection per material (`v2TonalPatched`) to avoid WebGLProgram explosion; `EnemyLayer` and `Weapon` deduplicate shared rig materials and dirty-check emissive restores; normal-map upload flags only fire on actual property changes.
- **GPU Pass & Shader Culling**: Skips bloom blur passes when strength is `0`, skips empty grass/weather/overlay/NPC passes, skips outdoor layers & grass shadow sync while inside mini-dungeons, short-circuits the 32-node water wake fragment loop when 0 wakes are active, and uses squared-distance early-break exclusion in grass/flower vertex shaders.
- **Zero-Hitch Shader Warm-Up (`Engine.warmupShaders`)**: Pre-compiles active scenes and pooled hazard/character shader variants behind the black transition curtain on boot and level load.
- **Dirty-Checked HUD & Zero-Reflow Input**: `Hud` caches every meter, pip, prompt, and boss bar state before touching the DOM; `InputManager` caches container bounding rects (refreshed only on `resize`/`scroll`) instead of calling `getBoundingClientRect()` on `mousemove`; `Player3D` throttles HUD portrait animation & readback to ~4 Hz.
- **Complete GPU Disposal**: `TerrainGrid.dispose()`, `WeatherLayer.dispose()`, `ForestLayer.dispose()`, `RuinsAndRocks.dispose()`, `untrackV2Material()`, and `Engine.dispose()` cleanly release `DataTexture`s, `InstancedMesh` buffers, tracked materials, and Web Audio contexts across level reloads and retries.

---

## Tuning Drawer & Authoring Tools

Press `I`, `Tab`, or `Esc` to open the **right-docked scrollable Tuning Drawer** (`src/ui/InventoryModal.ts`), keeping the live 3D ASCII world visible on the left with real-time paused preview:
- **Colors Tab**: Live `<input type="color">` swatches paired with editable `#rrggbb` hex inputs grouped into *Atmosphere & Ground*, *Flora & Terrain*, and *Structures & Stone*.
- **Renderer Tab**: `fogMode` / `waterMode` selectors and all **Renderer V2.2** lighting, shadow, fog, proximity decay, flora, ASCII smoothing, and bloom sliders (double-click any slider to reset to level defaults).
- **Levels Tab**: Instant 1–5 Level Jump buttons, custom levels, Run Gear & Stats (click-to-equip bag), Quest & Alignment tracker, **PNG-to-Asset Importer** (billboard card / crossed planes persisted to `localStorage`), **Level JSON Export / Load**, and Return to Title.
- **Controls Tab**: Camera Lean toggle, Playtest Stat Tuning sliders (`Max HP`, `Max Stamina`, `HP/Stamina Regen`), and keybind reference.
- **Sticky Footer**: 1-click **Copy Preset** (copies formatted `{ levelId, palette, renderOverrides }` JSON for `LevelDefinitions.ts`), **Reset Level**, and **Resume**.

### Dev Level Editor & CLI Tools
- **In-World Editor (`src/editor/`)**: Dev-only (`F2`) terrain painter, entity placement, and collider visualizer (tree-shaken out of production builds).
- **PNG-to-ASCII CLI (`src/tools/pngToAscii.ts`)**: Run `npx tsx src/tools/pngToAscii.ts <input.png> <out.json> [targetWidth]` (powered by `sharp`) to convert images into ASCII-prop JSON.

---

## Directory Map

```text
ascii-engine/
├── index.html                    # Vite entry mounting #app -> /src/main.ts
├── package.json                  # Dependencies (three) + scripts (dev, build, preview)
├── tsconfig.json                 # Strict TS config (verbatimModuleSyntax, erasableSyntaxOnly)
├── vite.config.ts
├── public/                       # Static icons/assets
└── src/
    ├── main.ts                   # App bootstrap: Engine + LevelManager + optional dev Editor
    ├── style.css                 # HUD, Start/Death/Victory overlays, Right-Docked Tuning Drawer
    │
    ├── core/                     # Simulation, loop, physics, stats, terrain & level orchestration
    │   ├── Engine.ts             # Game loop, camera, player combat, shadows, reflections, warm-up
    │   ├── InputManager.ts       # Cached-rect mouse NDC, keyboard, wheel, one-shot consume APIs
    │   ├── CollisionSystem.ts    # Multi-cell AABB 2D spatial hash (zero-alloc resolve & overlaps)
    │   ├── PlayerStats.ts        # HP, stamina, 2-charge double dash, flasks, blight slow
    │   ├── EnemyManager.ts       # Enemy & clone AI, melee/parry/stagger combat, VFX pools
    │   ├── InventorySystem.ts    # Equipped weapon/armor + bag; cached getCombatStats()
    │   ├── ProgressionSystem.ts  # Corruption/Virtue alignment, dialogue buckets & quest state
    │   ├── LevelManager.ts       # Builds/rebuilds terrain, layers, portals, colliders & enemies
    │   ├── LevelTheme.ts         # Per-act palettes, lighting directions & weather themes
    │   ├── TerrainGrid.ts        # Single CPU+GPU terrain & elevation DataTexture source
    │   ├── world.ts              # Shared world bounds & player collision radius
    │   └── types.ts              # Shared interfaces (IRenderLayer, FrameContext, InputState)
    │
    ├── combat/
    │   └── HazardPool.ts         # Pooled Touhou danmaku (256 orbs), beams, Sun-Clock, meteors, rings
    │
    ├── enemies/
    │   ├── BossController.ts     # Unified multi-phase boss AI, stance/combo branching & posture
    │   └── BossRoster.ts         # Declarative movesets & phases for all 5 campaign bosses
    │
    ├── world/
    │   ├── LevelDefinitions.ts   # Canonical Acts I–V configs, palettes, V2 overrides, bosses & boons
    │   └── ProceduralWorldGen.ts # Seeded guided-valley terrain, rivers, pads, groves & mini-dungeons
    │
    ├── data/
    │   ├── AssetRegistry.ts      # Enemy archetypes, 3D model factories, colliders & custom PNGs
    │   ├── items.ts              # Weapon & armor item definitions
    │   ├── levelTypes.ts         # Serialized LevelData, PlacedEntity & CustomPngAsset schemas
    │   ├── dialogue.json         # NPC, shrine & boss dialogue tables
    │   └── deathQuotes.json      # Contextual death-screen quotes
    │
    ├── rendering/                # V2.2 multi-tier ASCII pipeline, shaders & 3D procedural models
    │   ├── AsciiPostProcess.ts   # Multi-pass RT pipeline, split grid-lock compositor, dual bloom
    │   ├── GlyphAtlas.ts         # Density-ordered multi-row character atlas CanvasTexture
    │   ├── V2RenderConfig.ts     # V2.2 lookdev config schema & per-level defaults
    │   ├── ProceduralNormals.ts  # Seamless procedural normal maps + V2 surface shader patching
    │   ├── GroundLayer.ts        # Shadow-receiving smooth ground terrain shader
    │   ├── WaterLayer.ts         # Mirror water shader, reflections, rock eddies & 32-node wakes
    │   ├── GrassLayer.ts         # Depth-tested typographic grass blades & wildflowers
    │   ├── ForestLayer.ts        # Procedural pine/oak/blight trees & typographic spire canopies
    │   ├── WeatherLayer.ts       # Instanced rain/spores/petals + half-res drifting FBM mist
    │   ├── RuinsAndRocks.ts      # Batched static architecture, rocks & off-map mini-dungeon kits
    │   ├── WorldModelsLayer.ts   # Unified 3D buildings, NPCs, shrines, nodes, props & torches
    │   ├── SunSealPortal.ts      # Boss-victory progression portal VFX
    │   ├── ArticulatedRig.ts     # Hierarchical procedural humanoid rig & Ronin flow kinematics
    │   ├── Player3D.ts           # Traveler rig, slash arc VFX & throttled 64×64 HUD portrait
    │   ├── Weapon.ts             # Hand-mounted player odachi/lantern blade & parry flash
    │   ├── EnemyLayer.ts         # Enemy/boss rigs, Blight Clones, Sun-Banner, sparks & shockwaves
    │   ├── Characters.ts         # Traveler & NPC procedural models
    │   ├── Enemies.ts            # Regular enemy & boss model factories
    │   ├── Weapons.ts            # Procedural sword/weapon model factories
    │   ├── Buildings.ts          # Cottage, dock, ruin & village prop builders
    │   ├── BuildingLayer.ts      # Legacy ASCII building sprite layer
    │   ├── Nature.ts             # Tree/boulder/deadwood geometry builders
    │   ├── Progression.ts        # Poison Node & Light Shrine 3D builders
    │   ├── Lvl1.ts / Lvl2.ts     # Legacy level geometry helpers
    │   └── modelUtils.ts         # Subtree disposal & shadow-flag utilities
    │
    ├── ui/
    │   ├── Hud.ts                # Dirty-checked sidebar HUD, portrait, dash pips, boss & posture bars
    │   ├── InventoryModal.ts     # Right-docked 4-tab Tuning Drawer, preset exporter & PNG/JSON tools
    │   ├── DialogueBox.ts        # Bottom-center interactive dialogue box
    │   ├── StartScreen.ts        # Title screen & Act selector
    │   ├── DeathScreen.ts        # Contextual death overlay with retry / main menu
    │   └── VictoryScreen.ts      # End-of-run completion timer & claimed boons summary
    │
    ├── editor/                   # Dev-only level editor (tree-shaken in prod)
    │   ├── EditorController.ts
    │   ├── EditorPanel.ts
    │   └── editorTypes.ts
    │
    └── tools/
        └── pngToAscii.ts         # CLI PNG -> ASCII-prop JSON converter
```

---

## Key Engineering Conventions & Gotchas

- **Strict TypeScript (`tsconfig.json`)**:
  - `verbatimModuleSyntax: true` — type-only imports **must** use `import type { ... }`.
  - `erasableSyntaxOnly: true` — **no** `enum`, `namespace`, or constructor parameter properties (`private x` in constructor signatures). Declare class fields explicitly.
  - `noUnusedLocals` & `noUnusedParameters` — unused variables/parameters fail `tsc`.
- **Coordinate System**: Gameplay 2D `(x, y)` maps to Three.js 3D `(x, groundY, -y)` with north along `-Z`.
- **Multi-Pass Clear Order (`AsciiPostProcess`)**: `renderer.autoClear` is disabled and every clear is explicit. `worldScene.background` is temporarily set to `null` during offscreen passes so Three.js's `forceClear` does not wipe color buffers during depth prepasses.
- **Luminance Clamping**: Combat VFX, blades, and emissives stay clamped at `<= 1.1` linear luminance so Karis-weighted white bloom remains crisp without blowing out ASCII glyphs.
