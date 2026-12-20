import * as THREE from 'three';
import type { GlyphAtlasConfig } from '../core/types';

/**
 * Engine V2.2 12-row specialized monospace ASCII ramps (all baked into 1 texture):
 * - Row 0: World structures / rocks / bark (coarse 1x)
 * - Row 1: 2x Character / Moon / High-detail reflections (26-glyph alphanumeric ramp)
 * - Row 2: Directional water flow & wakes (cols 0..7 = _ , - ~ / \ ( ), cols 8..25 = foam fallback)
 * - Row 3: Fine micro-ASCII ground stipple (1.5x)
 * - Row 4: Ultra-fine micro-ASCII drifting fog (2x)
 * - Row 5: Directional contours (cols 0..7 = _ - | / \ + = #) + Bold Terminal ramp (cols 8..25)
 * - Row 6: Material Ramp — World / ruins / stone (#, =, [, ], +, :, .)
 * - Row 7: Material Ramp — Grass / foliage (,, ', ;, ", v, *)
 * - Row 8: Material Ramp — Horizontal water waves (_, -, ~, =)
 * - Row 9: Rich Alphanumeric Ink ramp ( .:-=+*rsvczdbpq8BMQ#W@)
 * - Row 10: Unified ASCII Foliage & Canopy (cols 0..22: . , ' ; / \ | v r J L T Y F) + Wildflowers (cols 23..25: o + *)
 * - Row 11: Forged-Metal Symbol Ramp for character armor, helms & weapons ( .:-/\()680&%@#)
 * - Row 12: Flowing Cloth & Drapery ASCII Ramp for capes, hoods & pleated surcoats ( .,:;||//\\!!ilI+=#%88@@##)
 */
export const FORGED_METAL_RAMP = ' .:-/\\()680&%@#';
export const FORGED_METAL_ROW = 11;
export const CLOTH_DRAPERY_ROW = 12;
/**
 * 26-column density-weighted Forged-Metal Symbol Row (1:1 per atlas column) preserving exact
 * `' .:-/\()680&%@#` order while dedicating 70% of the ramp to gleaming plate/chainmail
 * symbols (`6 8 0 & % @ #`) so curved armor never clusters on `/\`.
 */
const FORGED_METAL_ROW_26 = ' .:-/\\()668800&&%%%@@@####';
/**
 * 26-column Flowing Cloth & Drapery ASCII Row: vertical hanging fold strokes, diagonal twill
 * stitches, and dense woven shadows (`: ; | / \ ! i I l + = # % 8 @`) with ZERO isolated dot
 * punctuation so dark pleated cloth reads as flowing typographic fabric instead of polka dots.
 */
const CLOTH_DRAPERY_ROW_26 = ' :;|/\\|!iIl|+=-=#%88##@@##';

export const ASCII_ROWS: readonly string[] = [
  ' .:-rczsvpqdb8BQM#W@',
  " .',:-=+*rcunxzoO0Q8%#MW@$",
  '_,-~/\\() \u00b7.:;-~=+*o08Q#@~-',
  " .,:;'~-+o8Q",
  " .:'-~+*",
  '_-|/\\+=# .:-=+*#%@08Q#MW@$',
  '  ...:::+++===[=]===######',
  "  ,,,,'''';;;;\"\"\"\"vvvv****",
  '  ______------~~~~~~======',
  ' .:-rczsvpqdb8BQM#W@',
  "..,';;/\\|vvrrJJLLTTYYFFo+*",
  FORGED_METAL_ROW_26,
  CLOTH_DRAPERY_ROW_26,
];

/** Default 26-glyph ramp (Row 1), kept exported for compatibility. */
export const DEFAULT_CHARSET = ASCII_ROWS[1];

const ATLAS_COLS = 26;
// Classic narrow 1:2 terminal tile bounds (22x42 -> ~0.524 aspect) with tight kerning.
const ATLAS_TILE_W = 22;
const ATLAS_TILE_H = 42;

export class GlyphAtlas {
  public readonly texture: THREE.CanvasTexture;
  public readonly cols: number;
  public readonly rows: number;
  public readonly charset: string;
  /** Number of columns per density row (26). */
  public readonly count: number;
  private readonly charToIndex: Map<string, number> = new Map();

  constructor(config?: Partial<GlyphAtlasConfig>) {
    this.charset = config?.charset ?? DEFAULT_CHARSET;
    this.cols = config?.cols ?? ATLAS_COLS;
    this.rows = config?.rows ?? ASCII_ROWS.length;
    const tileW = config?.cellSize ?? ATLAS_TILE_W;
    const tileH = config?.cellSize ? Math.round(config.cellSize * (ATLAS_TILE_H / ATLAS_TILE_W)) : ATLAS_TILE_H;
    const fontFamily = config?.fontFamily ?? '"JetBrains Mono", "Fira Code", Consolas, monospace';

    const canvas = document.createElement('canvas');
    canvas.width = this.cols * tileW;
    canvas.height = this.rows * tileH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D context for GlyphAtlas');
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const baseFontPx = Math.round(tileH * (33 / 42));
    const microFontPx = Math.round(tileH * (35 / 42));

    for (let r = 0; r < this.rows; r++) {
      const ramp = ASCII_ROWS[r] ?? this.charset;
      // Ground (row 3) and micro-fog (row 4) use slightly heavier strokes so 2-3px micro cells stay legible.
      ctx.font =
        r === 3 || r === 4 ? `700 ${microFontPx}px ${fontFamily}` : `700 ${baseFontPx}px ${fontFamily}`;

      for (let c = 0; c < this.cols; c++) {
        const idx = Math.floor((c / Math.max(1, this.cols - 1)) * (ramp.length - 1) + 0.0001);
        const ch = ramp[Math.min(ramp.length - 1, idx)];
        const linearSlot = r * this.cols + c;

        // Prefer Row 1 (26-glyph ramp) for getIndex() lookups used by WeatherLayer & BuildingLayer,
        // and fall back to any other row that contains the requested character.
        if (r === 1 || !this.charToIndex.has(ch)) {
          this.charToIndex.set(ch, linearSlot);
        }

        if (ch === ' ') continue;
        // Clip strictly inside each narrow 1:2 tile (1px guard) so bold tightly-kerned letters never bleed.
        ctx.save();
        ctx.beginPath();
        ctx.rect(c * tileW + 1, r * tileH + 1, tileW - 2, tileH - 2);
        ctx.clip();
        ctx.fillText(ch, c * tileW + tileW * 0.5, r * tileH + tileH * 0.53);
        ctx.restore();
      }
    }

    this.count = this.cols;

    this.texture = new THREE.CanvasTexture(canvas);
    // Linear filtering without mipmaps gives smooth filmic glyph scaling with zero cross-tile bleeding.
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.needsUpdate = true;
  }

  public getIndex(char: string): number {
    return this.charToIndex.get(char) ?? 0;
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
