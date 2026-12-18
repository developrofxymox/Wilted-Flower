import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import { buildGnarledBlightTreeGeometry } from './Nature';
import { applyV2SurfacePatch, untrackV2Material, untrackV2Materials, V2_SURFACE_UNIFORMS } from './ProceduralNormals';
import { V2_RENDER_DEFAULTS, type V2RenderConfig } from './V2RenderConfig';

export type TreeKind = 'pine' | 'oak' | 'wilted' | 'willow' | 'cypress' | 'birch';

export interface TreeCell {
  x: number;
  y: number;
  char: string;
  r: number;
  g: number;
  b: number;
  swayWeight: number; // 0 for trunk/roots, 0.2..1.0 for canopy
}

export interface TreeAsset {
  kind: TreeKind;
  width: number;
  height: number;
  cells: TreeCell[];
  trunkRadius: number;
}

export interface TreePlacement {
  kind: TreeKind;
  worldX: number; // Center base X
  worldY: number; // Base Y (gameplay North-South = -worldZ)
  scale?: number;
  /** Seated vertical world elevation (defaults to 0 on flat terrains). */
  elevation?: number;
  /** Optional world-space trunk lean tilt in radians (e.g. Level 2 Deadwood Tunnel). */
  leanX?: number;
  leanZ?: number;
}

function buildTreeAsset(kind: TreeKind, rows: string[], trunkHeight: number): TreeAsset {
  const height = rows.length;
  const width = rows[0].length;
  const cells: TreeCell[] = [];

  for (let r = 0; r < height; r++) {
    const line = rows[r];
    const y = height - 1 - r;
    const heightNorm = y / Math.max(height - 1, 1);

    for (let x = 0; x < line.length; x++) {
      const char = line[x];
      if (char === ' ') continue;

      const isTrunk = y < trunkHeight;
      const distFromCenter = Math.abs(x - (width - 1) / 2) / (width / 2);

      const bodyShade = 0.58 + heightNorm * 0.5;
      const rim = Math.max(heightNorm * heightNorm, distFromCenter * 0.85);

      let cr: number;
      let cg: number;
      let cb: number;

      if (kind === 'wilted') {
        cr = 0.32 * bodyShade + rim * 0.18;
        cg = 0.34 * bodyShade + rim * 0.2;
        cb = 0.36 * bodyShade + rim * 0.24;
      } else if (isTrunk) {
        const barkShade = 0.55 + (1.0 - distFromCenter) * 0.35;
        cr = 0.44 * barkShade + rim * 0.12;
        cg = 0.18 * barkShade + rim * 0.06;
        cb = 0.1 * barkShade + rim * 0.03;
      } else if (kind === 'pine') {
        cr = 0.22 * bodyShade + rim * 0.28;
        cg = 0.32 * bodyShade + rim * 0.16;
        cb = 0.24 * bodyShade + rim * 0.1;
      } else {
        const isMoss = char === ':' || char === ',' || char === ';';
        cr = (isMoss ? 0.32 : 0.24) * bodyShade + rim * 0.3;
        cg = (isMoss ? 0.32 : 0.28) * bodyShade + rim * 0.14;
        cb = (isMoss ? 0.2 : 0.18) * bodyShade + rim * 0.08;
      }

      const swayWeight = isTrunk
        ? 0.0
        : Math.max(0.15, (y - trunkHeight + 1) / (height - trunkHeight));
      cells.push({ x, y, char, r: cr, g: cg, b: cb, swayWeight });
    }
  }

  return {
    kind,
    width,
    height,
    cells,
    trunkRadius: kind === 'oak' ? 0.95 : 0.65,
  };
}

export function createAncientPine(): TreeAsset {
  return buildTreeAsset(
    'pine',
    [
      '       ^       ',
      '      /^\\      ',
      '     /#*#\\     ',
      '    /##%##\\    ',
      '     /#@#\\     ',
      '   /##%*%##\\   ',
      '  /##%@#@%##\\  ',
      '    /##%##\\    ',
      '  /##%@*@%##\\  ',
      ' /##%@###@%##\\ ',
      '/##%@##%##@%##\\',
      '  /##%@#@%##\\  ',
      ' /##%@###@%##\\ ',
      '   ~~~|#|~~~   ',
      '      |#|      ',
      '      |#|      ',
      '     /|#|\\     ',
    ],
    4,
  );
}

export function createGnarledOak(): TreeAsset {
  return buildTreeAsset(
    'oak',
    [
      '     .~~~~~.     ',
      '   .~#%@%@%#~.   ',
      '  /#%@#####@%#\\  ',
      ' /#%@##*#*##@%#\\ ',
      '(#%@##%@#@%##@%#)',
      '(#%@#########%@#)',
      ' \\#%@##%@%##@%#/ ',
      '  \\:#%#####%#:/  ',
      '   :,~\\|#|/~,:   ',
      '    :  |#|  ,    ',
      '       |#|       ',
      '      /|#|\\      ',
      '     //|#|\\\\     ',
    ],
    5,
  );
}

export function createWiltedTree(): TreeAsset {
  return buildTreeAsset(
    'wilted',
    [
      '   \\       /   ',
      '    \\  |  /    ',
      '  \\  \\ | /  /  ',
      '   \\__\\|/__/   ',
      '     : | :     ',
      '   \\  \\|/  /   ',
      '    \\__|__/    ',
      '      ,|       ',
      '       |       ',
      '      /|\\      ',
      '     / | \\     ',
    ],
    4,
  );
}

// ============================================================================
// TYPOGRAPHIC \ | / CYPRESS / PINE SPIRE ATLAS & SHADERS
// ============================================================================

interface SpireStroke {
  char: string;
  dx: number;
  dy: number;
  fontPx: number;
  rot: number;
}

/**
 * 12-cell crisp monospace stroke atlas matching GrassLayer's typographic `\ | /` language:
 *   Cells 0..3: Finely packed, layered pine-needle horizontal bough-shelf clusters (`\`, `|`, `/`, `^`).
 *   Cells 4..5: Narrow dense upper-spire / cypress column clusters & crisp tapered crown tip.
 *   Cells 6..7: Dense broadleaf oak lobular foliage clusters (`@ # % & * w ~`).
 *   Cells 8..9: Cascading vertical weeping willow curtain fronds (`| : ; , ' ! ~`).
 *   Cells 10..11: Delicate finely speckled silver-birch airy leaf sprays (`* + o ~ ' , .`).
 */
function buildSpireStrokeAtlas(): { texture: THREE.CanvasTexture; count: number } {
  const cells: readonly (readonly SpireStroke[])[] = [
    // Cell 0: Stepped pine bough shelf (/ | \ / | \ dense layered needles)
    [
      { char: '/', dx: -44, dy: 28, fontPx: 28, rot: 0.14 },
      { char: '\\', dx: -30, dy: 25, fontPx: 30, rot: -0.06 },
      { char: '|', dx: -16, dy: 24, fontPx: 32, rot: 0.02 },
      { char: '/', dx: -2, dy: 26, fontPx: 32, rot: 0.04 },
      { char: '\\', dx: 13, dy: 24, fontPx: 32, rot: -0.04 },
      { char: '|', dx: 27, dy: 25, fontPx: 30, rot: -0.02 },
      { char: '\\', dx: 42, dy: 28, fontPx: 28, rot: -0.14 },
      { char: '/', dx: -36, dy: 4, fontPx: 30, rot: 0.10 },
      { char: '|', dx: -22, dy: 2, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: -8, dy: 0, fontPx: 34, rot: -0.04 },
      { char: '/', dx: 7, dy: 0, fontPx: 34, rot: 0.04 },
      { char: '|', dx: 21, dy: 2, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: 36, dy: 4, fontPx: 30, rot: -0.10 },
      { char: '/', dx: -24, dy: -20, fontPx: 28, rot: 0.08 },
      { char: '|', dx: -9, dy: -22, fontPx: 32, rot: 0.02 },
      { char: '|', dx: 8, dy: -22, fontPx: 32, rot: -0.02 },
      { char: '\\', dx: 24, dy: -20, fontPx: 28, rot: -0.08 },
      { char: '^', dx: 0, dy: -40, fontPx: 28, rot: 0.0 },
    ],
    // Cell 1: Interlocking pine needle cluster (\ / | \ / |)
    [
      { char: '\\', dx: -44, dy: 26, fontPx: 28, rot: -0.10 },
      { char: '/', dx: -28, dy: 28, fontPx: 30, rot: 0.08 },
      { char: '|', dx: -12, dy: 24, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: 4, dy: 26, fontPx: 32, rot: -0.05 },
      { char: '/', dx: 20, dy: 25, fontPx: 30, rot: 0.06 },
      { char: '\\', dx: 36, dy: 27, fontPx: 28, rot: -0.10 },
      { char: '/', dx: -34, dy: 2, fontPx: 30, rot: 0.08 },
      { char: '\\', dx: -18, dy: 0, fontPx: 32, rot: -0.04 },
      { char: '|', dx: -2, dy: -2, fontPx: 34, rot: 0.0 },
      { char: '/', dx: 14, dy: 0, fontPx: 32, rot: 0.04 },
      { char: '\\', dx: 30, dy: 2, fontPx: 30, rot: -0.08 },
      { char: '/', dx: -22, dy: -22, fontPx: 28, rot: 0.06 },
      { char: '|', dx: -6, dy: -24, fontPx: 30, rot: 0.0 },
      { char: '\\', dx: 10, dy: -23, fontPx: 30, rot: -0.04 },
      { char: '/', dx: 24, dy: -20, fontPx: 26, rot: 0.06 },
      { char: '|', dx: -6, dy: -40, fontPx: 26, rot: 0.02 },
      { char: '|', dx: 8, dy: -40, fontPx: 26, rot: -0.02 },
    ],
    // Cell 2: Dense vertical flame-cypress fringe (/ | | \ | / \)
    [
      { char: '/', dx: -36, dy: 28, fontPx: 28, rot: 0.10 },
      { char: '|', dx: -22, dy: 24, fontPx: 32, rot: 0.02 },
      { char: '|', dx: -8, dy: 22, fontPx: 34, rot: 0.0 },
      { char: '|', dx: 7, dy: 22, fontPx: 34, rot: 0.0 },
      { char: '|', dx: 22, dy: 24, fontPx: 32, rot: -0.02 },
      { char: '\\', dx: 36, dy: 28, fontPx: 28, rot: -0.10 },
      { char: '/', dx: -28, dy: 0, fontPx: 30, rot: 0.06 },
      { char: '|', dx: -14, dy: -2, fontPx: 34, rot: 0.01 },
      { char: '|', dx: 0, dy: -4, fontPx: 34, rot: 0.0 },
      { char: '|', dx: 14, dy: -2, fontPx: 34, rot: -0.01 },
      { char: '\\', dx: 28, dy: 0, fontPx: 30, rot: -0.06 },
      { char: '/', dx: -18, dy: -24, fontPx: 28, rot: 0.05 },
      { char: '|', dx: -5, dy: -26, fontPx: 32, rot: 0.0 },
      { char: '|', dx: 8, dy: -26, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: 20, dy: -24, fontPx: 28, rot: -0.05 },
      { char: '|', dx: 0, dy: -42, fontPx: 28, rot: 0.0 },
    ],
    // Cell 3: Layered dark-pine inner needle tuft
    [
      { char: '|', dx: -38, dy: 24, fontPx: 28, rot: 0.06 },
      { char: '\\', dx: -24, dy: 22, fontPx: 32, rot: -0.04 },
      { char: '|', dx: -9, dy: 24, fontPx: 34, rot: 0.0 },
      { char: '/', dx: 7, dy: 22, fontPx: 34, rot: 0.04 },
      { char: '\\', dx: 22, dy: 23, fontPx: 32, rot: -0.04 },
      { char: '|', dx: 37, dy: 24, fontPx: 28, rot: -0.06 },
      { char: '/', dx: -28, dy: -2, fontPx: 30, rot: 0.07 },
      { char: '|', dx: -12, dy: -4, fontPx: 34, rot: 0.0 },
      { char: '|', dx: 4, dy: -4, fontPx: 34, rot: 0.0 },
      { char: '\\', dx: 20, dy: -2, fontPx: 32, rot: -0.07 },
      { char: '/', dx: -16, dy: -26, fontPx: 28, rot: 0.06 },
      { char: '|', dx: 0, dy: -28, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: 16, dy: -26, fontPx: 28, rot: -0.06 },
      { char: '^', dx: 0, dy: -44, fontPx: 26, rot: 0.0 },
    ],
    // Cell 4: Narrow upper-spire cluster
    [
      { char: '/', dx: -26, dy: 28, fontPx: 28, rot: 0.08 },
      { char: '|', dx: -12, dy: 24, fontPx: 32, rot: 0.01 },
      { char: '|', dx: 2, dy: 22, fontPx: 32, rot: 0.0 },
      { char: '|', dx: 14, dy: 24, fontPx: 32, rot: -0.01 },
      { char: '\\', dx: 27, dy: 28, fontPx: 28, rot: -0.08 },
      { char: '/', dx: -18, dy: 0, fontPx: 30, rot: 0.06 },
      { char: '|', dx: -5, dy: -2, fontPx: 32, rot: 0.0 },
      { char: '|', dx: 7, dy: -2, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: 19, dy: 0, fontPx: 30, rot: -0.06 },
      { char: '/', dx: -10, dy: -24, fontPx: 28, rot: 0.05 },
      { char: '|', dx: 1, dy: -26, fontPx: 30, rot: 0.0 },
      { char: '\\', dx: 11, dy: -24, fontPx: 28, rot: -0.05 },
      { char: '^', dx: 0, dy: -43, fontPx: 28, rot: 0.0 },
    ],
    // Cell 5: Crisp tapered crown spire tip
    [
      { char: '/', dx: -20, dy: 30, fontPx: 28, rot: 0.09 },
      { char: '|', dx: -7, dy: 26, fontPx: 32, rot: 0.01 },
      { char: '|', dx: 7, dy: 26, fontPx: 32, rot: -0.01 },
      { char: '\\', dx: 20, dy: 30, fontPx: 28, rot: -0.09 },
      { char: '/', dx: -13, dy: 2, fontPx: 28, rot: 0.06 },
      { char: '|', dx: 0, dy: 0, fontPx: 32, rot: 0.0 },
      { char: '\\', dx: 13, dy: 2, fontPx: 28, rot: -0.06 },
      { char: '/', dx: -7, dy: -22, fontPx: 26, rot: 0.05 },
      { char: '|', dx: 0, dy: -24, fontPx: 30, rot: 0.0 },
      { char: '\\', dx: 7, dy: -22, fontPx: 26, rot: -0.05 },
      { char: '^', dx: 0, dy: -44, fontPx: 28, rot: 0.0 },
    ],
    // Cell 6: Broadleaf Oak dense lobular ASCII foliage cluster (@ # % & * w)
    [
      { char: '#', dx: -38, dy: 22, fontPx: 26, rot: 0.06 },
      { char: '@', dx: -19, dy: 26, fontPx: 30, rot: -0.04 },
      { char: '%', dx: 0, dy: 24, fontPx: 30, rot: 0.03 },
      { char: '#', dx: 19, dy: 26, fontPx: 28, rot: -0.05 },
      { char: '*', dx: 38, dy: 20, fontPx: 26, rot: 0.06 },
      { char: '&', dx: -40, dy: -2, fontPx: 28, rot: 0.04 },
      { char: '#', dx: -22, dy: -1, fontPx: 32, rot: 0.0 },
      { char: '@', dx: -3, dy: -3, fontPx: 32, rot: -0.03 },
      { char: '%', dx: 16, dy: -1, fontPx: 32, rot: 0.04 },
      { char: '&', dx: 35, dy: -4, fontPx: 28, rot: -0.05 },
      { char: 'w', dx: -28, dy: -24, fontPx: 26, rot: 0.05 },
      { char: '#', dx: -10, dy: -26, fontPx: 30, rot: 0.0 },
      { char: '@', dx: 9, dy: -26, fontPx: 30, rot: -0.03 },
      { char: '*', dx: 27, dy: -23, fontPx: 26, rot: -0.05 },
      { char: '~', dx: -12, dy: -42, fontPx: 26, rot: 0.04 },
      { char: '*', dx: 8, dy: -42, fontPx: 26, rot: -0.04 },
    ],
    // Cell 7: Broadleaf Oak outer lit leaf fringe (w * % ~ # &)
    [
      { char: 'w', dx: -38, dy: 20, fontPx: 26, rot: -0.06 },
      { char: '%', dx: -18, dy: 24, fontPx: 30, rot: 0.04 },
      { char: '#', dx: 2, dy: 22, fontPx: 30, rot: -0.02 },
      { char: '%', dx: 21, dy: 23, fontPx: 28, rot: 0.04 },
      { char: '~', dx: 38, dy: 18, fontPx: 26, rot: 0.06 },
      { char: '*', dx: -32, dy: -4, fontPx: 28, rot: 0.05 },
      { char: '@', dx: -12, dy: -5, fontPx: 32, rot: 0.0 },
      { char: '#', dx: 9, dy: -5, fontPx: 32, rot: -0.02 },
      { char: '&', dx: 29, dy: -4, fontPx: 28, rot: -0.05 },
      { char: '~', dx: -22, dy: -26, fontPx: 26, rot: 0.04 },
      { char: '*', dx: -3, dy: -28, fontPx: 28, rot: 0.0 },
      { char: 'w', dx: 17, dy: -26, fontPx: 26, rot: -0.04 },
      { char: '^', dx: 0, dy: -42, fontPx: 26, rot: 0.0 },
    ],
    // Cell 8: Weeping Willow cascading curtain fronds (| : ; , ' dense parallel strands)
    [
      { char: '|', dx: -44, dy: -32, fontPx: 28, rot: 0.02 },
      { char: ':', dx: -44, dy: -6, fontPx: 28, rot: 0.02 },
      { char: ';', dx: -43, dy: 20, fontPx: 26, rot: 0.03 },
      { char: ',', dx: -42, dy: 42, fontPx: 24, rot: 0.03 },
      { char: '|', dx: -26, dy: -36, fontPx: 30, rot: 0.01 },
      { char: '|', dx: -26, dy: -8, fontPx: 30, rot: 0.0 },
      { char: ':', dx: -25, dy: 18, fontPx: 28, rot: 0.01 },
      { char: ';', dx: -24, dy: 42, fontPx: 26, rot: 0.02 },
      { char: '|', dx: -8, dy: -32, fontPx: 32, rot: 0.0 },
      { char: '|', dx: -8, dy: -4, fontPx: 30, rot: 0.0 },
      { char: ':', dx: -7, dy: 22, fontPx: 28, rot: 0.0 },
      { char: "'", dx: -6, dy: 44, fontPx: 24, rot: -0.01 },
      { char: '|', dx: 11, dy: -34, fontPx: 30, rot: 0.0 },
      { char: ':', dx: 11, dy: -6, fontPx: 30, rot: -0.01 },
      { char: ';', dx: 12, dy: 20, fontPx: 28, rot: -0.01 },
      { char: ',', dx: 12, dy: 42, fontPx: 24, rot: -0.02 },
      { char: '|', dx: 29, dy: -30, fontPx: 28, rot: -0.01 },
      { char: '|', dx: 29, dy: -2, fontPx: 28, rot: -0.02 },
      { char: ':', dx: 30, dy: 24, fontPx: 26, rot: -0.02 },
      { char: '|', dx: 44, dy: -26, fontPx: 26, rot: -0.02 },
      { char: ';', dx: 44, dy: 4, fontPx: 26, rot: -0.02 },
      { char: '.', dx: 44, dy: 30, fontPx: 24, rot: 0.0 },
    ],
    // Cell 9: Weeping Willow upper umbrella bough veil (~ : | ; !)
    [
      { char: '~', dx: -36, dy: -38, fontPx: 28, rot: 0.08 },
      { char: '~', dx: -12, dy: -42, fontPx: 30, rot: 0.02 },
      { char: '~', dx: 12, dy: -42, fontPx: 30, rot: -0.02 },
      { char: '~', dx: 36, dy: -38, fontPx: 28, rot: -0.08 },
      { char: '!', dx: -38, dy: -14, fontPx: 28, rot: 0.03 },
      { char: '|', dx: -20, dy: -16, fontPx: 30, rot: 0.01 },
      { char: '|', dx: -2, dy: -16, fontPx: 32, rot: 0.0 },
      { char: ':', dx: 16, dy: -16, fontPx: 30, rot: -0.01 },
      { char: '!', dx: 34, dy: -14, fontPx: 28, rot: -0.03 },
      { char: ':', dx: -34, dy: 14, fontPx: 28, rot: 0.02 },
      { char: ';', dx: -16, dy: 14, fontPx: 28, rot: 0.01 },
      { char: '|', dx: 2, dy: 12, fontPx: 30, rot: 0.0 },
      { char: ':', dx: 20, dy: 14, fontPx: 28, rot: -0.01 },
      { char: ';', dx: 36, dy: 16, fontPx: 26, rot: -0.02 },
      { char: ',', dx: -22, dy: 38, fontPx: 24, rot: 0.02 },
      { char: "'", dx: 2, dy: 38, fontPx: 24, rot: 0.0 },
      { char: ',', dx: 24, dy: 38, fontPx: 24, rot: -0.02 },
    ],
    // Cell 10: Silver Birch fine airy dappled ASCII leaf cloud (* + o ~ ' ,)
    [
      { char: '*', dx: -34, dy: 20, fontPx: 26, rot: 0.05 },
      { char: '+', dx: -15, dy: 24, fontPx: 26, rot: -0.04 },
      { char: 'o', dx: 4, dy: 20, fontPx: 24, rot: 0.02 },
      { char: '*', dx: 22, dy: 22, fontPx: 26, rot: -0.05 },
      { char: "'", dx: 38, dy: 16, fontPx: 24, rot: 0.06 },
      { char: '~', dx: -32, dy: -4, fontPx: 26, rot: 0.06 },
      { char: '*', dx: -12, dy: -2, fontPx: 28, rot: 0.0 },
      { char: '+', dx: 8, dy: -4, fontPx: 28, rot: -0.04 },
      { char: 'o', dx: 27, dy: -2, fontPx: 24, rot: 0.04 },
      { char: ',', dx: -22, dy: -24, fontPx: 24, rot: 0.05 },
      { char: '*', dx: -4, dy: -26, fontPx: 28, rot: 0.0 },
      { char: '~', dx: 16, dy: -24, fontPx: 26, rot: -0.05 },
      { char: "'", dx: -10, dy: -40, fontPx: 24, rot: 0.04 },
      { char: '*', dx: 10, dy: -40, fontPx: 26, rot: -0.04 },
    ],
    // Cell 11: Silver Birch upper sunlit leaf spray (* ' + ~ . ,)
    [
      { char: "'", dx: -30, dy: 20, fontPx: 24, rot: 0.08 },
      { char: '*', dx: -10, dy: 22, fontPx: 26, rot: 0.0 },
      { char: '+', dx: 12, dy: 20, fontPx: 26, rot: -0.04 },
      { char: "'", dx: 30, dy: 18, fontPx: 24, rot: -0.08 },
      { char: '+', dx: -24, dy: -4, fontPx: 26, rot: 0.04 },
      { char: '*', dx: -2, dy: -6, fontPx: 28, rot: 0.0 },
      { char: '~', dx: 20, dy: -4, fontPx: 26, rot: -0.04 },
      { char: ',', dx: -14, dy: -26, fontPx: 24, rot: 0.04 },
      { char: '*', dx: 4, dy: -28, fontPx: 28, rot: 0.0 },
      { char: '.', dx: 22, dy: -24, fontPx: 24, rot: -0.04 },
      { char: '*', dx: 0, dy: -42, fontPx: 26, rot: 0.0 },
    ],
  ];

  const tileW = 128;
  const tileH = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cells.length * tileW;
  canvas.height = tileH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for typographic spire atlas');
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < cells.length; i++) {
    const cx = i * tileW + tileW * 0.5;
    const cy = tileH * 0.52;
    const strokes = cells[i];
    for (let s = 0; s < strokes.length; s++) {
      const st = strokes[s];
      ctx.save();
      ctx.translate(cx + st.dx, cy + st.dy);
      if (st.rot !== 0) ctx.rotate(st.rot);
      ctx.font = `600 ${st.fontPx}px "JetBrains Mono", "Fira Code", Consolas, monospace`;
      ctx.fillText(st.char, 0, 0);
      ctx.restore();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return { texture, count: cells.length };
}

const SPIRE_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aTreeOrigin;
  attribute float aTreeHeight;
  attribute vec3 aLocalPos;
  attribute vec2 aCardSize;
  attribute vec3 aCardAngles;   // (yaw, pitch, roll)
  attribute vec4 aLayerInfo;    // (heightNorm, radialNorm, glyphIdx, treePhase)
  attribute vec3 aOutwardDir;
  attribute vec3 aTreeTint;     // Baked per-tree RGB foliage hue/lightness multiplier

  uniform float uTime;
  uniform float uWindSpeed;

  varying vec2 vUv;
  varying float vHeightNorm;
  varying float vRadialNorm;
  varying float vGlyphIdx;
  varying float vShadeVar;
  varying vec3 vOutwardDir;
  varying vec3 vWorldPos;
  varying vec3 vTreeTint;

  mat3 rotY(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(
       c, 0.0, s,
      0.0, 1.0, 0.0,
      -s, 0.0, c
    );
  }

  mat3 rotX(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(
      1.0, 0.0, 0.0,
      0.0,  c,  -s,
      0.0,  s,   c
    );
  }

  mat3 rotZ(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(
       c, -s, 0.0,
       s,  c, 0.0,
      0.0, 0.0, 1.0
    );
  }

  void main() {
    // Dual-point clip-space frustum cull (tree base + crown apex) so tall spires never pop
    // at viewport edges at any zoom level while still skipping ~80%+ off-screen cards.
    vec3 anchorBase = aTreeOrigin;
    vec3 anchorTop  = aTreeOrigin + vec3(0.0, aTreeHeight, 0.0);
    vec4 baseClip = projectionMatrix * viewMatrix * vec4(anchorBase, 1.0);
    vec4 topClip  = projectionMatrix * viewMatrix * vec4(anchorTop, 1.0);

    bool bothBehind = (baseClip.w <= 0.05 && topClip.w <= 0.05);
    bool bothInFront = (baseClip.w > 0.05 && topClip.w > 0.05);
    bool culled = bothBehind;
    if (bothInFront) {
      vec2 baseNdc = baseClip.xy / baseClip.w;
      vec2 topNdc  = topClip.xy / topClip.w;
      bool outLeft   = (baseNdc.x < -1.45 && topNdc.x < -1.45);
      bool outRight  = (baseNdc.x >  1.45 && topNdc.x >  1.45);
      bool outBottom = (max(baseNdc.y, topNdc.y) < -1.25);
      bool outTop    = (min(baseNdc.y, topNdc.y) >  1.35);
      culled = outLeft || outRight || outBottom || outTop;
    }

    if (culled) {
      vUv = vec2(0.0);
      vHeightNorm = 0.0;
      vRadialNorm = 0.0;
      vGlyphIdx = 0.0;
      vShadeVar = 1.0;
      vOutwardDir = vec3(0.0, 1.0, 0.0);
      vWorldPos = vec3(0.0);
      vTreeTint = vec3(1.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vUv = uv;
    vHeightNorm = aLayerInfo.x;
    vRadialNorm = aLayerInfo.y;
    vGlyphIdx = aLayerInfo.z;
    // Per-bough brightness dapple (+/-18%) so layered foliage tiers read with organic depth.
    vShadeVar = 0.82 + 0.36 * fract(sin(aLayerInfo.w * 43.17 + aLocalPos.y * 7.3 + aLocalPos.x * 3.1) * 1943.7);
    vOutwardDir = aOutwardDir;
    vTreeTint = aTreeTint;

    // Orient radial/crossed card cleanly in tree-local space.
    vec3 localQuad = vec3(position.x * aCardSize.x, position.y * aCardSize.y, 0.0);
    mat3 cardRot = rotY(aCardAngles.x) * rotX(aCardAngles.y) * rotZ(aCardAngles.z);
    vec3 cardPos = aLocalPos + cardRot * localQuad;

    // Gentle, dignified forest breath on upper canopy tiers (restrained sway, zero frantic wobble).
    float hNorm = clamp(vHeightNorm + (uv.y - 0.5) * 0.12, 0.0, 1.0);
    float swayW = hNorm * hNorm;
    float wSpd = max(0.14, uWindSpeed * 0.58);
    float phase = uTime * wSpd * 1.05 + aLayerInfo.w + aTreeOrigin.x * 0.09 + aTreeOrigin.z * 0.07;
    float gust = sin(phase) + 0.24 * sin(phase * 1.62 + 0.9);
    vec3 swayOffset = vec3(
      gust * 0.058 * swayW,
      -abs(gust) * 0.009 * swayW,
      cos(phase * 0.78 + 1.2) * 0.036 * swayW
    );

    vec3 worldPos = aTreeOrigin + cardPos + swayOffset;
    vWorldPos = worldPos;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPIRE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uSpireAtlas;
  uniform float uGlyphCount;
  uniform vec3 uKeyLightDir;
  uniform vec3 uOverallLightColor;
  uniform vec3 uAmbientColor;
  uniform float uKeyLightIntensity;
  uniform vec3 uPlayerPos;
  uniform float uPlayerAuraRadius;
  uniform float uPlayerAuraIntensity;
  uniform float uSilverTreeContour;
  uniform vec3 uTreeFoliageColor;
  uniform float uUnifiedFoliage;

  varying vec2 vUv;
  varying float vHeightNorm;
  varying float vRadialNorm;
  varying float vGlyphIdx;
  varying float vShadeVar;
  varying vec3 vOutwardDir;
  varying vec3 vWorldPos;
  varying vec3 vTreeTint;

  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  void main() {
    vec2 atlasUv = vec2((vGlyphIdx + vUv.x) / uGlyphCount, vUv.y);
    float a = texture2D(uSpireAtlas, atlasUv).a;
    float alphaThresh = uUnifiedFoliage > 0.5 ? 0.16 : 0.36;
    if (a < alphaThresh) discard;

    // Lift linear Three.js palette uniforms into rich perceptual display tones so canopies
    // stay lush and readable across all 5 acts (from midnight pine to noon golden-sage).
    vec3 baseFoliage = pow(max(uTreeFoliageColor, vec3(0.002)), vec3(0.54)) * vTreeTint;
    vec3 lightCol    = pow(max(uOverallLightColor, vec3(0.002)), vec3(0.54));
    vec3 ambFill     = pow(max(uAmbientColor, vec3(0.002)), vec3(0.54));

    float keyStrength = clamp(uKeyLightIntensity / 2.7, 0.52, 1.60);

    vec3 outDir = normalize(vOutwardDir);
    vec3 lightDir = normalize(uKeyLightDir);
    vec2 outHoriz = normalize(outDir.xz + vec2(0.0001, 0.0));
    vec2 lightHoriz = normalize(lightDir.xz + vec2(0.0001, 0.0));
    float horizAlign = dot(outHoriz, lightHoriz);
    float fullDot = dot(outDir, lightDir);
    // Blend 3D normal dot with horizontal azimuth alignment so 28°..75° light elevations
    // all carve rich windward vs leeward canopy volume without flattening at high noon.
    float dirDot = mix(fullDot, horizAlign, 0.36);

    // Half-Lambert wrap lighting: wrap = dot(N, L) * 0.5 + 0.5 shaped with pow(wrap, 1.35)
    // blended with the act's ambient/sky fill so shaded boughs hold rich pine/slate/amber value.
    float wrap = clamp(dirDot * 0.5 + 0.5, 0.0, 1.0);
    float halfLambert = pow(wrap, 1.35);
    float sculptedLight = mix(halfLambert, floor(halfLambert * 4.5 + 0.5) / 4.5, 0.30);

    float radialMix = smoothstep(0.12, 0.92, vRadialNorm);
    float heightBand = smoothstep(0.02, 0.92, vHeightNorm);
    float strokeCore = smoothstep(alphaThresh, 0.86, a);

    // 3-tier canopy value gradient driven by height (yNorm), radial distance, and uKeyLightDir:
    //   Tier 1: Shaded lower boughs -> deep rich treeFoliageColor * 0.55 blended with ambient fill
    //   Tier 2: Mid-canopy body     -> full treeFoliageColor with per-bough brightness dapple (±18%)
    //   Tier 3: Upper crown & lit windward side -> bright lifted foliage + silverTreeContour rim
    vec3 colLower = mix(baseFoliage * 0.55, baseFoliage * 0.46 + ambFill * 0.24, 0.44);
    vec3 colMid   = baseFoliage * mix(vec3(1.0), lightCol, 0.24) * 1.06;
    vec3 colUpper = mix(baseFoliage * 1.42 + lightCol * 0.16, lightCol * 0.96, 0.28);
    vec3 colRim   = mix(baseFoliage * 1.65 + vec3(0.12), lightCol * 1.02, 0.54);

    float tierCoord = clamp(
      0.16 + 0.38 * heightBand + 0.52 * sculptedLight * (0.48 + 0.52 * radialMix),
      0.0,
      1.0
    );
    vec3 col = mix(colLower, colMid, smoothstep(0.08, 0.52, tierCoord));
    col = mix(col, colUpper, smoothstep(0.50, 0.94, tierCoord));
    col *= mix(0.88, 1.10, strokeCore) * mix(0.92, 1.06, vUv.y) * vShadeVar;

    // Crisp moonlit/sunlit grazing rim wrapping the upper windward silhouette.
    float rimFace = smoothstep(0.06, 0.84, dirDot);
    float contourWeight = pow(rimFace, 1.35)
      * smoothstep(0.38, 0.94, vRadialNorm)
      * (0.34 + 0.66 * heightBand)
      * clamp(uSilverTreeContour * 1.10 * keyStrength, 0.0, 1.25);
    col = mix(col, colRim, clamp(contourWeight * 0.78, 0.0, 0.78));

    // Subtle local player proximity lift on lower skirts when standing near a tree.
    float distP = length(vWorldPos.xz - uPlayerPos.xz);
    float pAura = 1.0 - smoothstep(0.6, max(1.6, uPlayerAuraRadius + 0.8), distP);
    pAura *= pAura * (1.0 - smoothstep(0.15, 0.72, vHeightNorm));
    col += colMid * pAura * uPlayerAuraIntensity * 0.20;

    // Enforce clean minimum lit-core floor (>= 0.14 on outer boughs, >= 0.09 on deep interior shadow)
    // so canopies never collapse to black silhouette cutouts at any light elevation or black-crush.
    float minFloor = mix(0.098, 0.152, smoothstep(0.24, 0.76, vRadialNorm));
    float curLuma = dot(col, LUMA);
    if (curLuma < minFloor) {
      vec3 floorTint = max(baseFoliage * 0.62 + ambFill * 0.26, vec3(0.05, 0.08, 0.06));
      float tintLuma = max(dot(floorTint, LUMA), 0.001);
      vec3 floorCol = floorTint * (minFloor / tintLuma);
      col = mix(floorCol, col * (minFloor / max(curLuma, 0.001)), smoothstep(0.015, minFloor, curLuma));
    }

    // Clamp safely <= 1.08 linear luma so grazing rims stay crisp without bloom blowouts.
    float lum = dot(col, LUMA);
    if (lum > 1.08) {
      col *= 1.08 / max(lum, 0.0001);
    }

    if (uUnifiedFoliage > 0.5) {
      // Soft-edged canopy silhouette so unified ASCII quantization steps smoothly
      // from lit ridges (F Y T L J \ /) down to sparse dots (.) in deep shadow.
      float strokeSoft = smoothstep(0.14, 0.68, a);
      float uvMargin = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
      float uvFeather = smoothstep(0.0, 0.16, uvMargin);
      float softAlpha = clamp(strokeSoft * (0.58 + 0.42 * uvFeather), 0.16, 1.0);
      gl_FragColor = vec4(col, softAlpha);
    } else {
      gl_FragColor = vec4(col, 1.0);
    }
  }
`;

/**
 * Create the procedural bark material for live tree trunks:
 * - World/object-space vertical fluted bark furrows (`sin(angle * 14.0 + noise)`),
 * - Subtle vertical mossy/earthy root gradient transitioning to lighter lit bark grain upward,
 * - High-contrast pale silver-white bark with dark horizontal lenticel dashes for `birch` trunks,
 * - Half-Lambert wrap lighting (`pow(dot(N, L) * 0.5 + 0.5, 1.35)`) + clean minimum wood floor
 *   so trunks read as textured wood (`| : r d b`) instead of featureless dark pillars.
 */
function createTrunkMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x4d3a2a,
    roughness: 0.88,
    metalness: 0.03,
    flatShading: true,
  });
  applyV2SurfacePatch(mat, {
    normalKind: 'bark',
    normalScale: 1.85,
    isCharacter: false,
    isTreeCanopy: false,
  });

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-proc-bark-birch-hl-v1`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      attribute vec4 aTrunkMeta; // (isBirch, treeHash, speciesCode, 0.0)
      varying vec3 vTrunkLocalPos;
      varying vec4 vTrunkMeta;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vTrunkLocalPos = position;
      vTrunkMeta = aTrunkMeta;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vTrunkLocalPos;
      varying vec4 vTrunkMeta;
      float v22BarkHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float v22BarkNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(v22BarkHash(i), v22BarkHash(i + vec2(1.0, 0.0)), f.x),
          mix(v22BarkHash(i + vec2(0.0, 1.0)), v22BarkHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }`,
    );

    // Procedural bark albedo: fluted vertical grain + root moss OR silver-white birch with dark horizontal lenticels.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        float tAngle = atan(vTrunkLocalPos.z, vTrunkLocalPos.x);
        float tYNorm = clamp((vTrunkLocalPos.y + 0.18) / 2.53, 0.0, 1.0);
        float tSeed = vTrunkMeta.y * 17.3;
        float tNoise = v22BarkNoise(vec2(tAngle * 2.4 + tSeed, vV22WorldPos.y * 1.9 + tSeed * 0.5));
        float tFineNoise = v22BarkNoise(vec2(tAngle * 6.5 - tSeed, vV22WorldPos.y * 5.2));

        if (vTrunkMeta.x > 0.5) {
          // Silver Birch: unmistakable pale silver-white bark with dark horizontal lenticel dashes.
          vec3 birchPaper = mix(vec3(0.58, 0.62, 0.66), vec3(0.76, 0.80, 0.84), tYNorm * 0.65 + tNoise * 0.35);
          float bandRow = floor((vTrunkLocalPos.y + 1.5) * 9.5 + tSeed);
          float rowHash = v22BarkHash(vec2(bandRow, vTrunkMeta.y * 31.7));
          float bandPhase = fract((vTrunkLocalPos.y + 1.5) * 9.5 + rowHash * 0.65);
          float horizSlice = smoothstep(0.18, 0.34, bandPhase) * (1.0 - smoothstep(0.56, 0.72, bandPhase));
          float dashSeg = sin(tAngle * 4.0 + rowHash * 25.0 + tNoise * 1.8) * 0.5 + 0.5;
          float lenticel = horizSlice * smoothstep(0.52, 0.82, dashSeg) * step(0.28, rowHash);
          // Darker fissured root collar near the base of birch trunks.
          float rootFissure = smoothstep(0.20, 0.0, tYNorm) * smoothstep(0.32, 0.76, sin(tAngle * 14.0 + tNoise * 3.5) * 0.5 + 0.5);
          vec3 darkLenticel = vec3(0.036, 0.040, 0.046);
          diffuseColor.rgb = mix(birchPaper, darkLenticel, clamp(lenticel * 0.88 + rootFissure * 0.65, 0.0, 0.90));
        } else {
          // Fluted vertical bark streaks + earthy mossy root base transitioning upward to lighter lit wood grain.
          float furrow = sin(tAngle * 14.0 + tNoise * 4.2 + tSeed) * 0.5 + 0.5;
          float microRidge = sin(tAngle * 28.0 + tFineNoise * 3.2 + vTrunkLocalPos.y * 2.4) * 0.5 + 0.5;
          float grain = furrow * 0.72 + microRidge * 0.28;
          vec3 baseWood = max(diffuseColor.rgb, vec3(0.055, 0.040, 0.028));
          vec3 litWood = baseWood * mix(0.68, 1.46, grain) * mix(0.84, 1.28, tYNorm);
          float rootMoss = smoothstep(0.34, 0.0, tYNorm) * (0.45 + 0.55 * tNoise);
          vec3 mossTint = mix(vec3(0.06, 0.11, 0.05), vec3(0.11, 0.14, 0.07), tFineNoise);
          diffuseColor.rgb = mix(litWood, mossTint, clamp(rootMoss * 0.58, 0.0, 0.62));
        }
      }`,
    );

    // Replace harsh dark collapse with Half-Lambert wrap fill + clean minimum wood floor.
    const trunkWrapSnippet = `
      {
        vec3 tWorldN = normalize(vV22WorldNormal);
        vec3 tLightDir = normalize(uKeyLightDir);
        float tWrap = clamp(dot(tWorldN, tLightDir) * 0.5 + 0.5, 0.0, 1.0);
        float tHalfLambert = pow(tWrap, 1.35);
        vec3 tAmbFill = mix(uAmbientTintColor, vec3(0.14, 0.18, 0.22), 0.35);
        vec3 tWrapBounce = diffuseColor.rgb * (
          tAmbFill * (0.42 + 0.58 * tHalfLambert) +
          uOverallLightColor * (0.28 * tHalfLambert)
        );
        vec3 tCol = max(outgoingLight, vec3(0.0)) * 0.72 + tWrapBounce;

        // Clean minimum lit-wood floor (>= 0.10 crevices, >= 0.15 outer lit ridges; higher for silver birch)
        // so trunks never collapse to pitch-black pillars under high shadowBlackCrush.
        float tMinLuma = vTrunkMeta.x > 0.5
          ? mix(0.18, 0.34, tHalfLambert)
          : mix(0.095, 0.155, tHalfLambert);
        float tCurLuma = dot(tCol, vec3(0.299, 0.587, 0.114));
        if (tCurLuma < tMinLuma) {
          vec3 tFloorHue = max(diffuseColor.rgb + tAmbFill * 0.14, vec3(0.07, 0.06, 0.05));
          float tHueL = max(dot(tFloorHue, vec3(0.299, 0.587, 0.114)), 0.001);
          tCol = mix(tFloorHue * (tMinLuma / tHueL), tCol * (tMinLuma / max(tCurLuma, 0.001)), smoothstep(0.01, tMinLuma, tCurLuma));
        }
        float tCap = vTrunkMeta.x > 0.5 ? 1.02 : 0.92;
        float tOutL = dot(tCol, vec3(0.299, 0.587, 0.114));
        if (tOutL > tCap) {
          tCol *= tCap / max(tOutL, 0.001);
        }
        outgoingLight = tCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${trunkWrapSnippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Create the lit mid-tone volumetric canopy core material rendered in `worldRT` underneath the
 * crisp ASCII leaf cards: uses Half-Lambert wrap lighting (`pow(wrap, 1.35)`), 3-tier vertical
 * bough gradient, per-tree `instanceColor` tinting, and a clean minimum lit-core floor so gaps
 * between leaf cards show rich volumetric foliage rather than a black cone.
 */
function createCoreMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x2c5c3e,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true,
  });

  mat.customProgramCacheKey = () => 'v22-canopy-core-halflambert-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uKeyLightDir = V2_SURFACE_UNIFORMS.uKeyLightDir;
    shader.uniforms.uOverallLightColor = V2_SURFACE_UNIFORMS.uOverallLightColor;
    shader.uniforms.uAmbientTintColor = V2_SURFACE_UNIFORMS.uAmbientTintColor;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vCoreLocalPos;
      varying vec3 vCoreWorldNormal;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      vec3 coreNormLocal = objectNormal;
      #ifdef USE_INSTANCING
        coreNormLocal = mat3( instanceMatrix ) * coreNormLocal;
      #endif
      vCoreWorldNormal = normalize( mat3( modelMatrix ) * coreNormLocal );`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vCoreLocalPos = position;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vCoreLocalPos;
      varying vec3 vCoreWorldNormal;
      uniform vec3 uKeyLightDir;
      uniform vec3 uOverallLightColor;
      uniform vec3 uAmbientTintColor;`,
    );

    const coreWrapSnippet = `
      {
        vec3 cNorm = normalize(vCoreWorldNormal);
        vec3 cLightDir = normalize(uKeyLightDir);
        float cWrap = clamp(dot(cNorm, cLightDir) * 0.5 + 0.5, 0.0, 1.0);
        float cHalfLambert = pow(cWrap, 1.35);
        float cYNorm = clamp((vCoreLocalPos.y - 1.15) / 4.25, 0.0, 1.0);

        // 3-tier canopy mass shading: shaded lower boughs (0.55x) -> mid-canopy -> sunlit crown.
        float cTierMul = mix(0.55, 1.24, cYNorm * 0.55 + cHalfLambert * 0.45);
        vec3 cAmb = mix(uAmbientTintColor, vec3(0.16, 0.22, 0.20), 0.36);
        vec3 cBase = max(diffuseColor.rgb, vec3(0.035, 0.058, 0.042));
        vec3 cLit = cBase * (
          cAmb * (0.48 + 0.52 * cHalfLambert) +
          uOverallLightColor * (0.44 * cHalfLambert)
        ) * cTierMul;
        vec3 cCol = max(outgoingLight, vec3(0.0)) * 0.38 + cLit;

        // Enforce clean minimum lit-core floor (>= 0.09 interior/lower, >= 0.14 sunlit outer mass)
        // so the inner canopy volume reads as volumetric foliage rather than a black silhouette.
        float cMinFloor = mix(0.095, 0.145, cHalfLambert * 0.65 + cYNorm * 0.35);
        float cLuma = dot(cCol, vec3(0.299, 0.587, 0.114));
        if (cLuma < cMinFloor) {
          vec3 cFloorHue = max(cBase + cAmb * 0.18, vec3(0.05, 0.08, 0.06));
          float cHueL = max(dot(cFloorHue, vec3(0.299, 0.587, 0.114)), 0.001);
          cCol = mix(cFloorHue * (cMinFloor / cHueL), cCol * (cMinFloor / max(cLuma, 0.001)), smoothstep(0.01, cMinFloor, cLuma));
        }
        float cOutL = dot(cCol, vec3(0.299, 0.587, 0.114));
        if (cOutL > 0.72) {
          cCol *= 0.72 / max(cOutL, 0.001);
        }
        outgoingLight = cCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${coreWrapSnippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Create the dark-ash gnarled deadwood material for `wilted` blight trees:
 * uses `ProceduralNormals.ts` (`bark`), `vertexColors: true` for branch-fork crevice AO,
 * Half-Lambert wrap lighting, procedural twisted ash-bark grain, sparse pale-lichen &
 * warm-ember knot accents, silver grazing rim, and readable ash-wood floor (`>= 0.095..0.14`).
 */
function createBlightDeadwoodMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x3b3e42,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
    vertexColors: true,
  });
  applyV2SurfacePatch(mat, {
    normalKind: 'bark',
    normalScale: 1.75,
    isCharacter: false,
    isTreeCanopy: false,
  });

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-blight-deadwood-hl-lichen-v2`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      float v22BlightHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float v22BlightNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(v22BlightHash(i), v22BlightHash(i + vec2(1.0, 0.0)), f.x),
          mix(v22BlightHash(i + vec2(0.0, 1.0)), v22BlightHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }`,
    );

    const blightSnippet = `
      {
        vec3 bWorldN = normalize(vV22WorldNormal);
        vec3 bLightDir = normalize(uKeyLightDir);
        float bWrap = clamp(dot(bWorldN, bLightDir) * 0.5 + 0.5, 0.0, 1.0);
        float bHalfLambert = pow(bWrap, 1.35);

        // Procedural twisted dark-ash bark furrows in world space.
        float bNoise = v22BlightNoise(vV22WorldPos.xz * 1.65 + vec2(vV22WorldPos.y * 0.85, -vV22WorldPos.y * 0.55));
        float bGrain = sin((vV22WorldPos.x * 7.0 + vV22WorldPos.z * 7.0) + vV22WorldPos.y * 2.6 + bNoise * 4.5) * 0.5 + 0.5;
        vec3 ashBase = max(diffuseColor.rgb, vec3(0.065, 0.068, 0.074)) * mix(0.76, 1.34, bGrain);
        vec3 ashAmb = mix(uAmbientTintColor, vec3(0.16, 0.19, 0.22), 0.40);
        vec3 barkCol = max(outgoingLight, vec3(0.0)) * 0.68
          + ashBase * (ashAmb * (0.45 + 0.55 * bHalfLambert) + uOverallLightColor * (0.28 * bHalfLambert));

        // Sparse pale-sage lichen flecks on upward branch shoulders & faint ember knots on upper deadwood.
        float patchN = v22BlightNoise(vV22WorldPos.xz * 2.8 + vec2(vV22WorldPos.y * 2.4, 3.1));
        float lichenMask = smoothstep(0.68, 0.84, patchN) * smoothstep(0.32, 0.72, bWorldN.y) * smoothstep(0.65, 2.2, vV22WorldPos.y);
        vec3 lichenCol = vec3(0.28, 0.36, 0.30) * (0.65 + 0.55 * bHalfLambert);
        barkCol = mix(barkCol, lichenCol, lichenMask * 0.72);

        float emberN = v22BlightNoise(vV22WorldPos.xz * 4.4 - vec2(vV22WorldPos.y * 3.8, -7.2));
        float emberMask = smoothstep(0.84, 0.94, emberN) * smoothstep(1.35, 3.0, vV22WorldPos.y);
        barkCol += vec3(0.62, 0.26, 0.07) * emberMask * 0.52;

        // Moonlit/sunlit silver grazing rim along crooked branch silhouettes.
        float blightNdotV = clamp(abs(dot(normalize(nonPerturbedNormal), geometryViewDir)), 0.0, 1.0);
        float blightMoonFace = smoothstep(-0.18, 0.82, dot(bWorldN, bLightDir));
        float silverRim = pow(1.0 - blightNdotV, 2.1) * (0.05 + 0.26 * blightMoonFace);
        barkCol += mix(vec3(0.68, 0.78, 0.88), uOverallLightColor, 0.5) * silverRim;

        // Clean readable dark-ash shadow floor (>= 0.095 crevices, >= 0.14 outer limbs) + shoulder cap (<= 0.76).
        float bMinFloor = mix(0.095, 0.142, bHalfLambert);
        float bCurL = dot(barkCol, vec3(0.299, 0.587, 0.114));
        if (bCurL < bMinFloor) {
          vec3 bFloorHue = max(ashBase + ashAmb * 0.16, vec3(0.075, 0.080, 0.088));
          float bHueL = max(dot(bFloorHue, vec3(0.299, 0.587, 0.114)), 0.001);
          barkCol = mix(bFloorHue * (bMinFloor / bHueL), barkCol * (bMinFloor / max(bCurL, 0.001)), smoothstep(0.01, bMinFloor, bCurL));
        }
        barkCol = barkCol / (vec3(1.0) + barkCol * 0.52);
        float barkLuma = dot(barkCol, vec3(0.299, 0.587, 0.114));
        if (barkLuma > 0.76) {
          barkCol *= 0.76 / max(barkLuma, 0.001);
        }
        outgoingLight = barkCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${blightSnippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Level 1 typographic forest layer:
 * - `object3D` (in `worldScene` / `worldRT`): normal-mapped World-ASCII trunks, dark base
 *   shadow skirts, narrow dark opaque inner spire cores (`castShadow = true`), and blighted
 *   wilted deadwood trees.
 * - `canopyObject3D` (in `canopyScene` / `canopyRT`): single instanced draw call of densely
 *   stacked, overlapping radial/crossed `\ | /` typographic stroke cards with moonlit contour
 *   rim (luma capped `<= 0.75`) and gentle wind sway.
 */
export class ForestLayer implements IRenderLayer {
  public readonly object3D = new THREE.Group();
  public readonly canopyObject3D = new THREE.Group();

  private readonly spireAtlas: THREE.CanvasTexture;
  private readonly spireAtlasCount: number;
  private readonly trunkGeo: THREE.BufferGeometry;
  private readonly skirtGeo: THREE.ConeGeometry;
  private readonly coreGeo: THREE.BufferGeometry;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly skirtMat: THREE.MeshStandardMaterial;
  private readonly coreMat: THREE.MeshStandardMaterial;
  private readonly blightMat: THREE.MeshStandardMaterial;
  private readonly canopyMaterial: THREE.ShaderMaterial;
  private readonly ashFallbackColor = new THREE.Color(0x464b52);

  private blightMesh: THREE.Mesh | null = null;
  private blightGeo: THREE.BufferGeometry | null = null;
  private trunkInstanced: THREE.InstancedMesh | null = null;
  private skirtInstanced: THREE.InstancedMesh | null = null;
  private coreInstanced: THREE.InstancedMesh | null = null;
  private canopyGeo: THREE.InstancedBufferGeometry | null = null;
  private colliders: Array<{ x: number; y: number; radius: number }> = [];

  constructor(
    placements: TreePlacement[],
    config: Readonly<V2RenderConfig> = V2_RENDER_DEFAULTS,
  ) {
    this.object3D.userData.isWorldReflection = true;

    const atlas = buildSpireStrokeAtlas();
    this.spireAtlas = atlas.texture;
    this.spireAtlasCount = atlas.count;

    // Shared World-ASCII trunk with flared root-buttress profile and procedural bark furrows.
    this.trunkGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.44, -0.18),
        new THREE.Vector2(0.35, 0.08),
        new THREE.Vector2(0.24, 0.44),
        new THREE.Vector2(0.19, 1.08),
        new THREE.Vector2(0.14, 1.88),
        new THREE.Vector2(0.08, 2.38),
      ],
      7,
    );
    this.trunkGeo.computeVertexNormals();

    this.skirtGeo = new THREE.ConeGeometry(0.72, 0.20, 9);
    this.skirtGeo.translate(0, 0.07, 0);

    // Organic softly stepped volumetric canopy mass rendered underneath ASCII leaf cards
    // (replaces the harsh geometric black cone with a lit mid-tone volumetric crown core).
    this.coreGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.04, 1.20),
        new THREE.Vector2(0.56, 1.55),
        new THREE.Vector2(0.42, 2.10),
        new THREE.Vector2(0.54, 2.55),
        new THREE.Vector2(0.38, 3.25),
        new THREE.Vector2(0.44, 3.72),
        new THREE.Vector2(0.28, 4.45),
        new THREE.Vector2(0.14, 5.05),
        new THREE.Vector2(0.02, 5.45),
      ],
      7,
    );
    this.coreGeo.computeVertexNormals();

    this.trunkMat = createTrunkMaterial();

    this.skirtMat = new THREE.MeshStandardMaterial({
      color: 0x1e261c,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
    });

    this.coreMat = createCoreMaterial();

    this.blightMat = createBlightDeadwoodMaterial();

    const elevRad = THREE.MathUtils.degToRad(config.keyLightElevation);
    const azimRad = THREE.MathUtils.degToRad(config.keyLightAzimuth);
    const keyDir = new THREE.Vector3(
      Math.cos(elevRad) * Math.sin(azimRad),
      Math.sin(elevRad),
      Math.cos(elevRad) * Math.cos(azimRad),
    ).normalize();

    this.canopyMaterial = new THREE.ShaderMaterial({
      vertexShader: SPIRE_VERTEX_SHADER,
      fragmentShader: SPIRE_FRAGMENT_SHADER,
      uniforms: {
        uSpireAtlas: { value: this.spireAtlas },
        uGlyphCount: { value: this.spireAtlasCount },
        uTime: { value: 0 },
        uWindSpeed: { value: config.windSpeed },
        uKeyLightDir: { value: keyDir },
        uOverallLightColor: { value: new THREE.Color(config.overallLightColor) },
        uAmbientColor: V2_SURFACE_UNIFORMS.uAmbientTintColor,
        uKeyLightIntensity: { value: config.keyLightIntensity },
        uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
        uPlayerAuraRadius: { value: config.playerAuraRadius },
        uPlayerAuraIntensity: { value: config.playerAuraIntensity },
        uSilverTreeContour: { value: config.silverTreeContour },
        uTreeFoliageColor: { value: new THREE.Color('#2c5c3e') },
        uUnifiedFoliage: { value: config.asciiUnifiedFoliage ? 1.0 : 0.0 },
      },
      side: THREE.DoubleSide,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    this.build(placements);
  }

  /** Rebuild the forest trunks, opaque cores, and instanced typographic spire cards. */
  public rebuild(placements: TreePlacement[]): void {
    this.disposeDynamicResources();
    this.object3D.clear();
    this.canopyObject3D.clear();
    this.colliders = [];
    this.build(placements);
  }

  public getColliders(): Array<{ x: number; y: number; radius: number }> {
    return this.colliders;
  }

  public setConfig(config: Readonly<V2RenderConfig>): void {
    this.canopyMaterial.uniforms.uWindSpeed.value = config.windSpeed;
    this.canopyMaterial.uniforms.uKeyLightIntensity.value = config.keyLightIntensity;
    this.canopyMaterial.uniforms.uPlayerAuraRadius.value = config.playerAuraRadius;
    this.canopyMaterial.uniforms.uPlayerAuraIntensity.value = config.playerAuraIntensity;
    this.canopyMaterial.uniforms.uSilverTreeContour.value = config.silverTreeContour;
    this.canopyMaterial.uniforms.uUnifiedFoliage.value = config.asciiUnifiedFoliage ? 1.0 : 0.0;
  }

  public setLightingColors(overall: THREE.Color, ambient?: THREE.Color): void {
    (this.canopyMaterial.uniforms.uOverallLightColor.value as THREE.Color).copy(overall);
    if (ambient) {
      (this.canopyMaterial.uniforms.uAmbientColor.value as THREE.Color).copy(ambient);
    }
  }

  public setKeyLightDir(dir: THREE.Vector3): void {
    (this.canopyMaterial.uniforms.uKeyLightDir.value as THREE.Vector3).copy(dir).normalize();
  }

  /** Live-update Tree Foliage / Canopy and Tree Bark / Trunk colours (Palette Studio). */
  public setTreeColors(foliageHex: string, barkHex: string): void {
    const foliageCol = this.canopyMaterial.uniforms.uTreeFoliageColor.value as THREE.Color;
    foliageCol.set(foliageHex);
    this.coreMat.color.copy(foliageCol).multiplyScalar(0.86);
    this.trunkMat.color.set(barkHex);
    this.blightMat.color.set(barkHex).lerp(this.ashFallbackColor, 0.44);
  }

  public update(ctx: FrameContext): void {
    this.canopyMaterial.uniforms.uTime.value = ctx.elapsed;
    (this.canopyMaterial.uniforms.uPlayerPos.value as THREE.Vector3).set(
      ctx.playerPos.x,
      0,
      -ctx.playerPos.y,
    );
  }

  public dispose(): void {
    untrackV2Materials(this.object3D);
    untrackV2Material(this.trunkMat);
    untrackV2Material(this.blightMat);
    this.disposeDynamicResources();
    this.object3D.clear();
    this.canopyObject3D.clear();
    this.trunkGeo.dispose();
    this.skirtGeo.dispose();
    this.coreGeo.dispose();
    this.trunkMat.dispose();
    this.skirtMat.dispose();
    this.coreMat.dispose();
    this.blightMat.dispose();
    this.canopyMaterial.dispose();
    this.spireAtlas.dispose();
  }

  private disposeDynamicResources(): void {
    if (this.blightMesh) {
      this.object3D.remove(this.blightMesh);
      this.blightMesh = null;
    }
    if (this.blightGeo) {
      this.blightGeo.dispose();
      this.blightGeo = null;
    }
    this.trunkInstanced?.dispose();
    this.trunkInstanced = null;
    this.skirtInstanced?.dispose();
    this.skirtInstanced = null;
    this.coreInstanced?.dispose();
    this.coreInstanced = null;
    if (this.canopyGeo) {
      this.canopyGeo.dispose();
      this.canopyGeo = null;
    }
  }

  private build(placements: TreePlacement[]): void {
    // Collect per-tree transforms (for 3 instanced worldRT draw calls) and per-card canopy data.
    const spireTrees: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      coreSx: number;
      coreSy: number;
      coreSz: number;
      rotY: number;
      leanX: number;
      leanZ: number;
      kind: TreeKind;
      hash: number;
      tintR: number;
      tintG: number;
      tintB: number;
    }> = [];
    const origins: number[] = [];
    const treeHeights: number[] = [];
    const localPositions: number[] = [];
    const cardSizes: number[] = [];
    const cardAngles: number[] = [];
    const layerInfos: number[] = [];
    const outwardDirs: number[] = [];
    const treeTints: number[] = [];

    const pushCard = (
      ox: number,
      oy: number,
      oz: number,
      treeH: number,
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      yaw: number,
      pitch: number,
      roll: number,
      heightNorm: number,
      radialNorm: number,
      glyphIdx: number,
      treePhase: number,
      dirX: number,
      dirY: number,
      dirZ: number,
      tintR: number,
      tintG: number,
      tintB: number,
    ): void => {
      origins.push(ox, oy, oz);
      treeHeights.push(treeH);
      localPositions.push(lx, ly, lz);
      cardSizes.push(w, h);
      cardAngles.push(yaw, pitch, roll);
      layerInfos.push(heightNorm, radialNorm, glyphIdx, treePhase);
      const len = Math.hypot(dirX, dirY, dirZ) || 1;
      outwardDirs.push(dirX / len, dirY / len, dirZ / len);
      treeTints.push(tintR, tintG, tintB);
    };

    // Deterministic per-tree hue, saturation & lightness variation (±15% brightness;
    // cool blue-spruce vs warm mossy-olive vs muted russet/golden-sage accents tuned to act palette).
    const computeFoliageTint = (
      kind: TreeKind,
      h1: number,
      h2: number,
      h3: number,
    ): readonly [number, number, number] => {
      const bright = 0.85 + h3 * 0.30; // ±15% lightness variance
      let tr: number;
      let tg: number;
      let tb: number;
      if (kind === 'pine') {
        // Cool blue-spruce -> rich pine -> warm mossy-olive
        if (h1 < 0.42) {
          tr = 0.85 + h2 * 0.08;
          tg = 0.98 + h2 * 0.06;
          tb = 1.14 + h2 * 0.08;
        } else if (h1 < 0.78) {
          tr = 0.94 + h2 * 0.08;
          tg = 1.03 + h2 * 0.05;
          tb = 0.95 + h2 * 0.08;
        } else {
          tr = 1.10 + h2 * 0.06;
          tg = 1.04 + h2 * 0.05;
          tb = 0.84 + h2 * 0.06;
        }
      } else if (kind === 'cypress') {
        // Noble blue-spruce -> deep slate-emerald -> warm golden-sage
        if (h1 < 0.50) {
          tr = 0.84 + h2 * 0.08;
          tg = 0.97 + h2 * 0.06;
          tb = 1.13 + h2 * 0.07;
        } else if (h1 < 0.82) {
          tr = 0.95 + h2 * 0.07;
          tg = 1.02 + h2 * 0.05;
          tb = 1.02 + h2 * 0.06;
        } else {
          tr = 1.10 + h2 * 0.06;
          tg = 1.03 + h2 * 0.05;
          tb = 0.85 + h2 * 0.05;
        }
      } else if (kind === 'oak') {
        // Warm mossy-olive -> muted russet/golden-sage -> lush forest
        if (h1 < 0.45) {
          tr = 1.10 + h2 * 0.08;
          tg = 1.05 + h2 * 0.05;
          tb = 0.84 + h2 * 0.06;
        } else if (h1 < 0.76) {
          tr = 1.18 + h2 * 0.07;
          tg = 0.98 + h2 * 0.06;
          tb = 0.78 + h2 * 0.06;
        } else {
          tr = 0.93 + h2 * 0.07;
          tg = 1.05 + h2 * 0.05;
          tb = 0.91 + h2 * 0.07;
        }
      } else if (kind === 'willow') {
        // Soft mossy-sage -> cool misty blue-willow -> warm pale sage
        if (h1 < 0.45) {
          tr = 1.01 + h2 * 0.07;
          tg = 1.07 + h2 * 0.05;
          tb = 0.89 + h2 * 0.06;
        } else if (h1 < 0.78) {
          tr = 0.89 + h2 * 0.07;
          tg = 1.04 + h2 * 0.05;
          tb = 1.08 + h2 * 0.07;
        } else {
          tr = 1.12 + h2 * 0.06;
          tg = 1.08 + h2 * 0.04;
          tb = 0.85 + h2 * 0.06;
        }
      } else {
        // Birch: bright sunlit golden-sage / dappled silver-lime
        if (h1 < 0.50) {
          tr = 1.12 + h2 * 0.07;
          tg = 1.14 + h2 * 0.06;
          tb = 0.90 + h2 * 0.06;
        } else if (h1 < 0.82) {
          tr = 1.04 + h2 * 0.06;
          tg = 1.12 + h2 * 0.05;
          tb = 1.04 + h2 * 0.06;
        } else {
          tr = 1.18 + h2 * 0.06;
          tg = 1.07 + h2 * 0.05;
          tb = 0.82 + h2 * 0.05;
        }
      }
      return [tr * bright, tg * bright, tb * bright];
    };

    const blightPieces: THREE.BufferGeometry[] = [];
    const blightMat4 = new THREE.Matrix4();
    const blightPos = new THREE.Vector3();
    const blightQuat = new THREE.Quaternion();
    const blightEuler = new THREE.Euler();
    const blightScale = new THREE.Vector3();

    for (let tIdx = 0; tIdx < placements.length; tIdx++) {
      const p = placements[tIdx];
      const scale = p.scale ?? 1.0;
      const baseY = p.elevation ?? 0;

      // Deterministic per-tree hashes so every tree has distinct tint, lean, and asymmetric crown proportions.
      const h1 = Math.abs(Math.sin(p.worldX * 12.9898 + p.worldY * 78.233 + tIdx * 1.37) * 43758.5453) % 1;
      const h2 = Math.abs(Math.sin(p.worldX * 39.346 + p.worldY * 11.135 + tIdx * 2.91) * 28461.2193) % 1;
      const h3 = Math.abs(Math.sin(p.worldX * 73.156 + p.worldY * 52.235 + tIdx * 4.19) * 19731.7311) % 1;

      // Organic per-tree trunk lean (±5°..8°, i.e. 0.087..0.140 rad) unless explicitly specified.
      const hasExplicitLean = p.leanX !== undefined || p.leanZ !== undefined;
      const leanMag = 0.087 + h3 * 0.052;
      const leanAzim = h2 * Math.PI * 2;
      const leanX = hasExplicitLean ? (p.leanX ?? 0) : Math.cos(leanAzim) * leanMag;
      const leanZ = hasExplicitLean ? (p.leanZ ?? 0) : Math.sin(leanAzim) * leanMag;

      // Asymmetric crown X/Z stretch (0.85x..1.20x) so adjacent crowns never share identical footprints.
      const stretchX = 0.85 + h1 * 0.35;
      const stretchZ = 0.85 + h2 * 0.35;

      if (p.kind === 'wilted') {
        const seed = Math.round(p.worldX * 73856093) ^ Math.round(p.worldY * 19349663) ^ (tIdx * 83492791);
        const geo = buildGnarledBlightTreeGeometry(seed);
        const yaw = ((Math.abs(seed) % 360) * Math.PI) / 180;
        blightPos.set(p.worldX, baseY, -p.worldY);
        // Apply world-space lean around Z/X after random trunk yaw so trees arch naturally.
        blightEuler.set(leanX, yaw, leanZ, 'ZXY');
        blightQuat.setFromEuler(blightEuler);
        blightScale.set(scale * stretchX, scale * (0.94 + h3 * 0.14), scale * stretchZ);
        blightMat4.compose(blightPos, blightQuat, blightScale);
        geo.applyMatrix4(blightMat4);
        blightPieces.push(geo);

        this.colliders.push({
          x: p.worldX,
          y: p.worldY + 0.25 * scale,
          radius: 0.65 * Math.min(1.5, scale),
        });
        continue;
      }

      const kind = p.kind;
      const [tintR, tintG, tintB] = computeFoliageTint(kind, h1, h2, h3);
      const widthMul =
        kind === 'oak'
          ? 1.56 + h1 * 0.16
          : kind === 'willow'
            ? 1.62 + h1 * 0.18
            : kind === 'cypress'
              ? 0.56 + h1 * 0.08
              : kind === 'birch'
                ? 0.88 + h1 * 0.14
                : 1.02 + h1 * 0.14;
      const heightMul =
        kind === 'cypress'
          ? 1.48 + (h2 - 0.5) * 0.18
          : kind === 'oak'
            ? 0.88 + (h2 - 0.5) * 0.12
            : kind === 'willow'
              ? 0.94 + (h2 - 0.5) * 0.12
              : kind === 'birch'
                ? 1.18 + (h2 - 0.5) * 0.16
                : 1.10 + (h2 - 0.5) * 0.16;
      const trunkScaleXZ =
        kind === 'oak' ? 1.38 : kind === 'willow' ? 1.16 : kind === 'birch' ? 0.58 : kind === 'cypress' ? 0.76 : 0.98;
      const treePhase = h1 * Math.PI * 2;

      const isAncient = scale >= 1.55;
      const ancientTrunkBoost = isAncient ? 1.18 : 1.0;
      const ancientCoreWBoost = isAncient ? 1.20 : 1.0;
      const ancientCoreHBoost = isAncient ? 1.06 : 1.0;

      const coreWidthScale =
        kind === 'oak'
          ? 1.34
          : kind === 'willow'
            ? 1.24
            : kind === 'cypress'
              ? 0.82
              : kind === 'birch'
                ? 0.72
                : 0.96;
      const coreHeightScale =
        kind === 'oak'
          ? 0.74
          : kind === 'willow'
            ? 0.76
            : kind === 'birch'
              ? 0.82
              : 0.96;

      // 1. Record transform for instanced World-ASCII trunk, mossy root skirt, and lit mid-tone inner core.
      spireTrees.push({
        x: p.worldX,
        y: baseY,
        z: -p.worldY,
        sx: scale * trunkScaleXZ * ancientTrunkBoost,
        sy: scale * heightMul,
        sz: scale * trunkScaleXZ * ancientTrunkBoost,
        coreSx: scale * widthMul * coreWidthScale * ancientCoreWBoost * stretchX,
        coreSy: scale * heightMul * coreHeightScale * ancientCoreHBoost,
        coreSz: scale * widthMul * coreWidthScale * ancientCoreWBoost * stretchZ,
        rotY: treePhase,
        leanX,
        leanZ,
        kind,
        hash: h3,
        tintR,
        tintG,
        tintB,
      });

      this.colliders.push({
        x: p.worldX,
        y: p.worldY + 0.25 * scale,
        radius:
          (kind === 'oak' ? 0.62 : kind === 'willow' ? 0.56 : kind === 'birch' ? 0.36 : 0.44) *
          scale *
          (isAncient ? 1.12 : 1.0),
      });

      // 2. Species-distinct ASCII foliage canopy geometry (all batched into 1 instanced draw call).
      //    Tighter leaf-card scale (~0.70x-0.74x) packed into stepped, cohesive bough tiers.
      const ox = p.worldX;
      const oy = baseY;
      const oz = -p.worldY;
      const totalHeight = 5.75 * scale * heightMul;
      const cullHeight = totalHeight + 0.65 * scale * heightMul;
      const canopyStart =
        (kind === 'willow' ? 1.10 : kind === 'oak' ? 1.66 : kind === 'birch' ? 2.02 : kind === 'cypress' ? 0.98 : 1.18) *
        scale *
        heightMul;
      const canopySpan = totalHeight - canopyStart;
      const baseRadius = 1.06 * scale * widthMul * (isAncient ? 1.12 : 1.0);

      // Helper applying consistent per-tree lean & asymmetric X/Z crown stretch to each leaf card.
      const sinLeanX = Math.sin(leanX);
      const sinLeanZ = Math.sin(leanZ);
      const cosLean = Math.cos(Math.hypot(leanX, leanZ));
      const emitCard = (
        rawLx: number,
        rawLy: number,
        rawLz: number,
        w: number,
        h: number,
        yaw: number,
        pitch: number,
        roll: number,
        heightNorm: number,
        radialNorm: number,
        glyphIdx: number,
        phaseVal: number,
        dirX: number,
        dirY: number,
        dirZ: number,
      ): void => {
        const sx = rawLx * stretchX - sinLeanZ * rawLy;
        const sy = rawLy * cosLean;
        const sz = rawLz * stretchZ + sinLeanX * rawLy;
        pushCard(
          ox, oy, oz, cullHeight,
          sx, sy, sz,
          w, h,
          yaw, pitch, roll,
          heightNorm, radialNorm, glyphIdx, phaseVal,
          dirX, dirY, dirZ,
          tintR, tintG, tintB,
        );
      };

      if (kind === 'oak') {
        // Broad, gnarled multi-lobed spreading oak crown (cells 6-7) with thick exposed lower trunk/boughs.
        const tiers = 7 + (isAncient ? 2 : 0);
        // 3 asymmetric crown lobes radiating from the trunk fork so silhouette reads gnarled & multi-lobed.
        const lobeCount = 3;
        for (let lobe = 0; lobe < lobeCount; lobe++) {
          const lobeAng = treePhase + (lobe / lobeCount) * Math.PI * 2 + (h2 - 0.5) * 0.45;
          const lobeReach = baseRadius * (0.34 + 0.14 * ((lobe + tIdx) % 2));
          const lobeCx = Math.cos(lobeAng) * lobeReach;
          const lobeCz = Math.sin(lobeAng) * lobeReach;
          const lobeYOff = (lobe === 0 ? 0.18 : lobe === 1 ? -0.10 : 0.04) * canopySpan;
          const lobeR = baseRadius * (0.58 + 0.10 * (lobe % 2));

          for (let sub = 0; sub < 3; sub++) {
            const st = sub / 2;
            const ly = canopyStart + canopySpan * (0.28 + st * 0.46) + lobeYOff;
            const ringR = lobeR * (0.86 - st * 0.24);
            const ringCount = sub === 2 ? 4 : 5;
            const cardW = Math.max(0.62, ringR * 0.84);
            const cardH = 0.72 * scale * heightMul;
            for (let c = 0; c < ringCount; c++) {
              const ang = lobeAng + sub * 0.75 + (c / ringCount) * Math.PI * 2;
              const r = sub === 2 ? ringR * 0.36 : ringR * (0.78 + 0.24 * (((c * 3 + sub) % 4) / 3));
              const lx = lobeCx + Math.cos(ang) * r;
              const lz = lobeCz + Math.sin(ang) * r;
              const outX = Math.cos(ang) * 0.8 + Math.cos(lobeAng) * 0.35;
              const outZ = Math.sin(ang) * 0.8 + Math.sin(lobeAng) * 0.35;
              emitCard(
                lx, ly, lz,
                cardW, cardH,
                Math.atan2(lx, lz),
                sub === 2 ? -0.44 : -0.22 - st * 0.12,
                (c % 2 === 0 ? 1 : -1) * 0.10,
                Math.min(1, Math.max(0, (ly - canopyStart) / Math.max(0.1, canopySpan))),
                0.72 + 0.28 * (r / Math.max(0.2, lobeR)),
                (lobe + sub + c) % 2 === 0 ? 6 : 7,
                treePhase + lobe * 1.1 + c * 0.37,
                outX, 0.38 + st * 0.44, outZ,
              );
            }
          }
        }
        // Central gnarled crown dome bridging the lobes.
        for (let tier = 0; tier < tiers; tier++) {
          const t = tier / (tiers - 1);
          const ly = canopyStart + t * canopySpan;
          const dome = Math.sin(Math.min(1, 0.20 + t * 0.80) * Math.PI);
          const tierRadius = Math.max(0.20 * scale, baseRadius * (0.34 + 0.56 * dome));
          const ringCount = tier === tiers - 1 ? 4 : 5;
          const cardW = Math.max(0.60, tierRadius * 0.82);
          const cardH = 0.72 * scale * heightMul;
          for (let c = 0; c < ringCount; c++) {
            const ang = treePhase + tier * 1.15 + (c / ringCount) * Math.PI * 2;
            const r = tier === tiers - 1 ? tierRadius * 0.30 : tierRadius * 0.64;
            const lx = Math.cos(ang) * r;
            const lz = Math.sin(ang) * r;
            emitCard(
              lx, ly, lz,
              cardW, cardH,
              Math.atan2(lx, lz),
              tier === tiers - 1 ? -0.46 : -0.18,
              (c % 2 === 0 ? 1 : -1) * 0.08,
              t,
              0.42 + 0.44 * dome,
              (tier + c) % 2 === 0 ? 6 : 7,
              treePhase + tier * 0.61 + c * 0.43,
              Math.cos(ang), 0.50 + t * 0.42, Math.sin(ang),
            );
          }
        }
      } else if (kind === 'birch') {
        // Silver Birch: tall slender white trunk prominently exposed below airy, bright dappled upper sprays (cells 10-11).
        const tiers = 7 + (isAncient ? 2 : 0);
        for (let tier = 0; tier < tiers; tier++) {
          const t = tier / (tiers - 1);
          const ly = canopyStart + t * canopySpan;
          // Graceful tapered oval birch crown with delicate offset sprays.
          const oval = Math.sin(Math.min(1, 0.16 + t * 0.84) * Math.PI);
          const tierRadius = Math.max(0.18 * scale, baseRadius * (0.28 + 0.72 * oval));
          const tierTwist = treePhase + tier * 1.24;
          const ringCount = (tier === tiers - 1 ? 4 : 6) + (isAncient ? 1 : 0);
          // Tighter delicate leaf-card scale (~0.68x) so birch foliage reads as fine dappled leaves.
          const cardW = Math.max(0.54, tierRadius * 0.74);
          const cardH = 0.64 * scale * heightMul;

          for (let c = 0; c < ringCount; c++) {
            const ang = tierTwist + (c / ringCount) * Math.PI * 2;
            const jitterR = 0.74 + 0.34 * (((c * 3 + tier) % 5) / 4);
            const r = tier === tiers - 1 ? tierRadius * 0.30 : tierRadius * jitterR;
            const lx = Math.cos(ang) * r;
            const lz = Math.sin(ang) * r;
            const glyph = t > 0.55 || (tier + c) % 2 === 1 ? 11 : 10;
            emitCard(
              lx, ly, lz,
              cardW, cardH,
              Math.atan2(lx, lz),
              tier === tiers - 1 ? -0.38 : -0.18 - t * 0.14,
              (c % 2 === 0 ? 1 : -1) * 0.12,
              t,
              0.68 + 0.30 * jitterR,
              glyph,
              treePhase + tier * 0.52 + c * 0.41,
              Math.cos(ang), 0.46 + t * 0.44, Math.sin(ang),
            );
          }

          // Light inner crown dapple tufts so canopy feels airy yet cohesive over the white trunk.
          if (tier >= 1 && tier <= tiers - 2) {
            for (let c = 0; c < 3; c++) {
              const ang = tierTwist + 0.72 + (c / 3) * Math.PI * 2;
              const r = tierRadius * 0.38;
              emitCard(
                Math.cos(ang) * r, ly - 0.06 * scale, Math.sin(ang) * r,
                cardW * 0.88, cardH * 0.88,
                ang, -0.12, 0,
                t, 0.32 + t * 0.22,
                10,
                treePhase + c * 0.73,
                Math.cos(ang) * 0.7, 0.44, Math.sin(ang) * 0.7,
              );
            }
          }
        }
      } else if (kind === 'willow') {
        // Weeping Willow: wide umbrella crown + long cascading vertical frond curtains (cells 8-9).
        const crownTopY = canopyStart + canopySpan * 0.90;
        const crownMidY = canopyStart + canopySpan * 0.56;
        // 1. Wide umbrella dome (4 tight tiers)
        for (let tier = 0; tier < 4; tier++) {
          const t = tier / 3;
          const ly = crownMidY + t * (crownTopY - crownMidY);
          const tierR = baseRadius * (1.06 - t * 0.46);
          const count = tier === 3 ? 5 : 7;
          const cardW = Math.max(0.64, tierR * 0.80);
          const cardH = 0.74 * scale * heightMul;
          for (let c = 0; c < count; c++) {
            const ang = treePhase + tier * 0.88 + (c / count) * Math.PI * 2;
            const r = tier === 3 ? tierR * 0.30 : tierR * (0.78 + 0.16 * (c % 2));
            const lx = Math.cos(ang) * r;
            const lz = Math.sin(ang) * r;
            emitCard(
              lx, ly, lz,
              cardW, cardH,
              Math.atan2(lx, lz), -0.34, 0,
              0.66 + t * 0.34, 0.72 + t * 0.24,
              9,
              treePhase + tier * 0.45 + c * 0.35,
              Math.cos(ang), 0.62, Math.sin(ang),
            );
          }
        }
        // 2. Long cascading vertical weeping frond curtains draping down in 3 overlapping tiers
        const frondCount = 12 + (isAncient ? 3 : 0);
        for (let c = 0; c < frondCount; c++) {
          const ang = treePhase + (c / frondCount) * Math.PI * 2;
          const drapeR = baseRadius * (0.84 + 0.18 * (((c * 3) % 4) / 3));
          const lx = Math.cos(ang) * drapeR;
          const lz = Math.sin(ang) * drapeR;
          const yaw = Math.atan2(lx, lz);
          const frondW = 0.68 * scale * widthMul * 0.52;
          // Upper curtain shoulder
          emitCard(
            lx * 0.94, canopyStart + canopySpan * 0.50, lz * 0.94,
            frondW * 1.06, 1.12 * scale * heightMul,
            yaw, -0.06, 0,
            0.54, 0.84,
            c % 2 === 0 ? 9 : 8,
            treePhase + c * 0.53,
            Math.cos(ang), 0.30, Math.sin(ang),
          );
          // Mid hanging curtain
          emitCard(
            lx, canopyStart + canopySpan * 0.22, lz,
            frondW, 1.18 * scale * heightMul,
            yaw, 0.01, 0,
            0.68, 0.92,
            8,
            treePhase + c * 0.53 + 0.28,
            Math.cos(ang), 0.18, Math.sin(ang),
          );
          // Lower trailing curtain tips sweeping near ground
          emitCard(
            lx * 1.04, canopyStart * 0.48 + canopySpan * 0.02, lz * 1.04,
            frondW * 0.92, 1.04 * scale * heightMul,
            yaw, 0.05, 0,
            0.84, 0.96,
            8,
            treePhase + c * 0.53 + 0.55,
            Math.cos(ang), 0.12, Math.sin(ang),
          );
        }
      } else {
        // Conifer Pine (notched horizontal bough shelves -> crisp spire) & Flame Cypress (tall narrow vertical column).
        const isCypress = kind === 'cypress';
        const tiers = (isCypress ? 12 : 11) + (isAncient ? 3 : 0);
        for (let tier = 0; tier < tiers; tier++) {
          const t = tier / (tiers - 1); // 0 = lower boughs, 1 = spire apex
          const ly = canopyStart + t * canopySpan;

          // Distinct silhouette profiles:
          // - Cypress: slender vertical flame swelling gently around t = 0.28 then tapering narrowly.
          // - Pine: pronounced notched horizontal bough shelves (4-5 projecting whorls with clear recesses).
          let profile: number;
          if (isCypress) {
            profile = Math.pow(1.0 - t, 0.58) * (0.72 + 0.38 * Math.sin(Math.min(1, 0.12 + t * 1.35) * Math.PI));
          } else {
            const shelfCycle = (t * 4.6) % 1.0;
            const shelfNotch = 0.66 + 0.44 * (1.0 - shelfCycle); // broad lower shelf edge -> notched waist
            profile = Math.pow(1.0 - t, 0.72) * shelfNotch;
          }
          const tierRadius = Math.max(0.08 * scale, baseRadius * profile);
          const tierTwist = treePhase + tier * 0.96;

          if (tier >= tiers - 2) {
            const crownCards = 4;
            const cardW = (tier === tiers - 1 ? 0.44 : 0.62) * scale * widthMul;
            const cardH = (tier === tiers - 1 ? 0.84 : 0.78) * scale * heightMul;
            const glyph = tier === tiers - 1 ? 5 : 4;
            for (let c = 0; c < crownCards; c++) {
              const ang = tierTwist + (c / crownCards) * Math.PI;
              const rOff = tier === tiers - 1 ? 0.03 * scale : tierRadius * 0.34;
              const lx = Math.cos(ang) * rOff;
              const lz = Math.sin(ang) * rOff;
              emitCard(
                lx, ly, lz,
                cardW, cardH,
                ang + Math.PI * 0.5,
                0.04,
                (c - 1.5) * 0.03,
                t,
                0.78 + t * 0.22,
                glyph,
                treePhase + c * 0.4,
                Math.cos(ang) * 0.6, 0.78, Math.sin(ang) * 0.6,
              );
            }
            continue;
          }

          const outerCount = (isCypress ? 6 : tier < 5 ? 7 : 6) + (isAncient ? 2 : 0);
          // Tighter leaf-card scale (~0.70x-0.74x) packed closely into cohesive stepped tiers.
          const outerCardW = Math.max(0.46, tierRadius * (isCypress ? 0.96 : 0.86)) * (0.94 + 0.12 * ((tier + tIdx) % 2));
          const outerCardH = (isCypress ? 0.72 : 0.66 + (1.0 - t) * 0.18) * scale * heightMul;
          const glyphBase = isCypress ? (tier >= 5 ? 4 : 2) : tier >= 7 ? 4 : (tier + tIdx) % 4;

          for (let c = 0; c < outerCount; c++) {
            const ang = tierTwist + (c / outerCount) * Math.PI * 2;
            const jitterR = isCypress
              ? 0.88 + 0.14 * (((c * 3 + tier) % 4) / 3)
              : 0.84 + 0.22 * (((c * 3 + tier) % 5) / 4);
            const r = tierRadius * jitterR;
            const lx = Math.cos(ang) * r;
            const lz = Math.sin(ang) * r;
            const yaw = Math.atan2(lx, lz);
            // Pines sweep flatter outward like notched horizontal bough shelves; cypress stays upright.
            const pitch = isCypress ? -0.05 : -0.26 - (1.0 - t) * 0.10;
            const roll = (c % 2 === 0 ? 1 : -1) * 0.07;
            const glyph = tier >= 7 ? 4 : isCypress ? (c % 2 === 0 ? 2 : 4) : (glyphBase + c) % 4;

            emitCard(
              lx, ly, lz,
              outerCardW, outerCardH,
              yaw, pitch, roll,
              t,
              0.76 + 0.24 * jitterR,
              glyph,
              treePhase + tier * 0.41 + c * 0.37,
              Math.cos(ang), isCypress ? 0.30 + t * 0.24 : 0.42 + t * 0.30, Math.sin(ang),
            );
          }

          if (tier < tiers - 3) {
            const innerCount = 3;
            const innerR = tierRadius * 0.46;
            const innerW = Math.max(0.42, tierRadius * 0.78);
            const innerH = outerCardH * 0.92;
            for (let c = 0; c < innerCount; c++) {
              const ang = tierTwist + 0.52 + (c / innerCount) * Math.PI * 2;
              const lx = Math.cos(ang) * innerR;
              const lz = Math.sin(ang) * innerR;
              const yaw = Math.atan2(lx, lz);
              emitCard(
                lx, ly - 0.07 * scale, lz,
                innerW, innerH,
                yaw, isCypress ? -0.04 : -0.14, 0.0,
                t,
                0.28 + t * 0.16,
                isCypress ? 2 : (c + tier) % 4,
                treePhase + c * 0.71,
                Math.cos(ang) * 0.7, 0.28, Math.sin(ang) * 0.7,
              );
            }
          }
        }
      }
    }

    // Merge all gnarled blight trees into a single batched worldRT mesh (1 draw call).
    if (blightPieces.length > 0) {
      const mergedBlight = mergeGeometries(blightPieces, false);
      for (let i = 0; i < blightPieces.length; i++) blightPieces[i].dispose();
      if (mergedBlight) {
        mergedBlight.computeBoundingSphere();
        this.blightGeo = mergedBlight;
        const bMesh = new THREE.Mesh(mergedBlight, this.blightMat);
        bMesh.castShadow = true;
        bMesh.receiveShadow = true;
        bMesh.frustumCulled = false;
        this.blightMesh = bMesh;
        this.object3D.add(bMesh);
      }
    }

    // Build 3 instanced meshes (trunks, mossy base skirts, lit volumetric inner cores) in worldScene.
    if (spireTrees.length > 0) {
      const count = spireTrees.length;
      const trunkMeta = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const st = spireTrees[i];
        const off = i * 4;
        trunkMeta[off + 0] = st.kind === 'birch' ? 1.0 : 0.0;
        trunkMeta[off + 1] = st.hash;
        trunkMeta[off + 2] =
          st.kind === 'oak' ? 1.0 : st.kind === 'willow' ? 2.0 : st.kind === 'cypress' ? 3.0 : 0.0;
        trunkMeta[off + 3] = 0.0;
      }
      this.trunkGeo.setAttribute('aTrunkMeta', new THREE.InstancedBufferAttribute(trunkMeta, 4));

      const trunkMesh = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, count);
      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      trunkMesh.frustumCulled = false;

      const skirtMesh = new THREE.InstancedMesh(this.skirtGeo, this.skirtMat, count);
      skirtMesh.castShadow = false;
      skirtMesh.receiveShadow = true;
      skirtMesh.frustumCulled = false;

      const coreMesh = new THREE.InstancedMesh(this.coreGeo, this.coreMat, count);
      coreMesh.castShadow = true;
      coreMesh.receiveShadow = false;
      coreMesh.frustumCulled = false;

      const dummy = new THREE.Object3D();
      const tintScratch = new THREE.Color();
      const oakBarkTint = new THREE.Color(0xa68e74);
      const willowBarkTint = new THREE.Color(0x948c78);
      const defaultBarkTint = new THREE.Color(0xffffff);
      for (let i = 0; i < count; i++) {
        const st = spireTrees[i];
        dummy.position.set(st.x, st.y, st.z);
        dummy.scale.set(st.sx, st.sy, st.sz);

        dummy.rotation.set(st.leanX, st.rotY, st.leanZ, 'ZXY');
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        trunkMesh.setColorAt(
          i,
          st.kind === 'oak' ? oakBarkTint : st.kind === 'willow' ? willowBarkTint : defaultBarkTint,
        );

        dummy.rotation.set(0, 0, 0, 'XYZ');
        dummy.scale.set(st.coreSx * 0.72, st.sy, st.coreSz * 0.72);
        dummy.updateMatrix();
        skirtMesh.setMatrixAt(i, dummy.matrix);

        dummy.rotation.set(st.leanX, st.rotY * 0.7, st.leanZ, 'ZXY');
        dummy.scale.set(st.coreSx, st.coreSy, st.coreSz);
        dummy.updateMatrix();
        coreMesh.setMatrixAt(i, dummy.matrix);
        tintScratch.setRGB(st.tintR, st.tintG, st.tintB);
        coreMesh.setColorAt(i, tintScratch);
      }
      trunkMesh.instanceMatrix.needsUpdate = true;
      if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
      skirtMesh.instanceMatrix.needsUpdate = true;
      coreMesh.instanceMatrix.needsUpdate = true;
      if (coreMesh.instanceColor) coreMesh.instanceColor.needsUpdate = true;

      this.trunkInstanced = trunkMesh;
      this.skirtInstanced = skirtMesh;
      this.coreInstanced = coreMesh;
      this.object3D.add(trunkMesh, skirtMesh, coreMesh);
    }

    const instanceCount = origins.length / 3;
    if (instanceCount === 0) return;

    const baseQuad = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseQuad.index;
    geo.attributes.position = baseQuad.attributes.position;
    geo.attributes.uv = baseQuad.attributes.uv;
    geo.setAttribute('aTreeOrigin', new THREE.InstancedBufferAttribute(new Float32Array(origins), 3));
    geo.setAttribute('aTreeHeight', new THREE.InstancedBufferAttribute(new Float32Array(treeHeights), 1));
    geo.setAttribute('aLocalPos', new THREE.InstancedBufferAttribute(new Float32Array(localPositions), 3));
    geo.setAttribute('aCardSize', new THREE.InstancedBufferAttribute(new Float32Array(cardSizes), 2));
    geo.setAttribute('aCardAngles', new THREE.InstancedBufferAttribute(new Float32Array(cardAngles), 3));
    geo.setAttribute('aLayerInfo', new THREE.InstancedBufferAttribute(new Float32Array(layerInfos), 4));
    geo.setAttribute('aOutwardDir', new THREE.InstancedBufferAttribute(new Float32Array(outwardDirs), 3));
    geo.setAttribute('aTreeTint', new THREE.InstancedBufferAttribute(new Float32Array(treeTints), 3));
    geo.instanceCount = instanceCount;

    const mesh = new THREE.Mesh(geo, this.canopyMaterial);
    mesh.frustumCulled = false;
    this.canopyGeo = geo;
    this.canopyObject3D.add(mesh);
  }
}

/** Deterministic pseudo-random helper so legacy/custom forests stay consistent across reloads */
function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Generates a sparse perimeter forest ring for custom/legacy maps with rich multi-species mix */
export function generateRiversideForest(terrain: TerrainGrid, seed = 42): TreePlacement[] {
  const rand = seededRand(seed);
  const placements: TreePlacement[] = [];

  const isBlocked = (x: number, y: number): boolean => {
    if (terrain.getRiverSDF(x, y) < 2.4) return true;
    if (terrain.getPathMask(x, y) > 0.15) return true;
    for (const p of placements) {
      if (Math.hypot(x - p.worldX, y - p.worldY) < 3.0) return true;
    }
    return false;
  };

  const PERIMETER_MIN = 46;
  const PERIMETER_MAX = 60;

  for (let i = 0; i < 4000 && placements.length < 260; i++) {
    const r = Math.sqrt(rand()) * (PERIMETER_MAX - PERIMETER_MIN) + PERIMETER_MIN;
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;

    if (isBlocked(x, y)) continue;

    const roll = rand();
    const nearWater = terrain.getRiverSDF(x, y) < 5.5;
    let kind: TreeKind;
    if (nearWater && roll < 0.36) {
      kind = 'willow';
    } else if (y > 14 && roll < 0.28) {
      kind = 'wilted';
    } else if (roll < 0.44) {
      kind = 'pine';
    } else if (roll < 0.66) {
      kind = 'birch';
    } else if (roll < 0.84) {
      kind = 'oak';
    } else if (roll < 0.94) {
      kind = 'cypress';
    } else {
      kind = 'wilted';
    }

    const elev = terrain.hasElevation ? terrain.getHeightAt(x, y) - 0.12 : 0;
    const treeScale = rand() < 0.17 ? 1.65 + rand() * 0.45 : 1.05 + rand() * 0.45;
    placements.push({
      kind,
      worldX: x,
      worldY: y,
      scale: treeScale,
      elevation: elev,
    });
  }

  return placements;
}
