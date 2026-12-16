import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import { buildGnarledBlightTreeGeometry } from './Nature';
import { applyV2SurfacePatch, untrackV2Material, untrackV2Materials } from './ProceduralNormals';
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
 * 6-cell crisp monospace stroke atlas matching GrassLayer's typographic `\ | /` language:
 *   Cells 0..3: Densely layered pine-needle bough clusters (`\`, `|`, `/`).
 *   Cell 4: Narrow upper-spire needle cluster.
 *   Cell 5: Tapered cypress crown tip.
 */
function buildSpireStrokeAtlas(): { texture: THREE.CanvasTexture; count: number } {
  const cells: readonly (readonly SpireStroke[])[] = [
    // Cell 0: Full lower-mid conifer cluster (\ / | \ / |)
    [
      { char: '/', dx: -36, dy: 24, fontPx: 42, rot: 0.10 },
      { char: '|', dx: -19, dy: 20, fontPx: 46, rot: -0.02 },
      { char: '\\', dx: -2, dy: 22, fontPx: 48, rot: -0.04 },
      { char: '/', dx: 17, dy: 21, fontPx: 46, rot: 0.04 },
      { char: '\\', dx: 36, dy: 24, fontPx: 42, rot: -0.10 },
      { char: '/', dx: -27, dy: -6, fontPx: 44, rot: 0.08 },
      { char: '|', dx: -9, dy: -10, fontPx: 48, rot: 0.0 },
      { char: '|', dx: 9, dy: -9, fontPx: 48, rot: 0.02 },
      { char: '\\', dx: 27, dy: -6, fontPx: 44, rot: -0.08 },
      { char: '/', dx: -14, dy: -34, fontPx: 40, rot: 0.06 },
      { char: '|', dx: 0, dy: -36, fontPx: 44, rot: 0.0 },
      { char: '\\', dx: 14, dy: -34, fontPx: 40, rot: -0.06 },
    ],
    // Cell 1: Dense interlocking bough strokes (\ | / | \)
    [
      { char: '\\', dx: -38, dy: 22, fontPx: 42, rot: -0.08 },
      { char: '/', dx: -20, dy: 24, fontPx: 46, rot: 0.06 },
      { char: '|', dx: 0, dy: 19, fontPx: 50, rot: 0.0 },
      { char: '\\', dx: 20, dy: 24, fontPx: 46, rot: -0.06 },
      { char: '/', dx: 38, dy: 22, fontPx: 42, rot: 0.08 },
      { char: '/', dx: -26, dy: -4, fontPx: 44, rot: 0.05 },
      { char: '\\', dx: -8, dy: -8, fontPx: 46, rot: -0.04 },
      { char: '/', dx: 10, dy: -7, fontPx: 46, rot: 0.04 },
      { char: '\\', dx: 28, dy: -4, fontPx: 44, rot: -0.06 },
      { char: '|', dx: -10, dy: -32, fontPx: 42, rot: 0.03 },
      { char: '|', dx: 10, dy: -32, fontPx: 42, rot: -0.03 },
    ],
    // Cell 2: Swept cypress fringe (/ | \ | / \)
    [
      { char: '/', dx: -34, dy: 26, fontPx: 44, rot: 0.12 },
      { char: '|', dx: -14, dy: 22, fontPx: 48, rot: 0.02 },
      { char: '|', dx: 4, dy: 20, fontPx: 48, rot: -0.02 },
      { char: '\\', dx: 22, dy: 22, fontPx: 46, rot: -0.06 },
      { char: '\\', dx: 38, dy: 26, fontPx: 40, rot: -0.12 },
      { char: '/', dx: -22, dy: -5, fontPx: 46, rot: 0.06 },
      { char: '|', dx: -2, dy: -9, fontPx: 50, rot: 0.0 },
      { char: '\\', dx: 18, dy: -6, fontPx: 46, rot: -0.06 },
      { char: '/', dx: -12, dy: -33, fontPx: 42, rot: 0.05 },
      { char: '|', dx: 2, dy: -35, fontPx: 44, rot: 0.0 },
      { char: '\\', dx: 16, dy: -33, fontPx: 42, rot: -0.05 },
    ],
    // Cell 3: Layered dark-pine inner tuft
    [
      { char: '|', dx: -32, dy: 20, fontPx: 44, rot: 0.06 },
      { char: '\\', dx: -15, dy: 18, fontPx: 48, rot: -0.03 },
      { char: '|', dx: 2, dy: 22, fontPx: 50, rot: 0.0 },
      { char: '/', dx: 19, dy: 18, fontPx: 48, rot: 0.03 },
      { char: '|', dx: 34, dy: 21, fontPx: 44, rot: -0.06 },
      { char: '/', dx: -20, dy: -10, fontPx: 46, rot: 0.07 },
      { char: '|', dx: 0, dy: -12, fontPx: 50, rot: 0.0 },
      { char: '\\', dx: 20, dy: -10, fontPx: 46, rot: -0.07 },
      { char: '|', dx: 0, dy: -36, fontPx: 44, rot: 0.0 },
    ],
    // Cell 4: Narrow upper-spire cluster
    [
      { char: '/', dx: -20, dy: 24, fontPx: 44, rot: 0.08 },
      { char: '|', dx: -6, dy: 20, fontPx: 48, rot: 0.01 },
      { char: '|', dx: 8, dy: 20, fontPx: 48, rot: -0.01 },
      { char: '\\', dx: 22, dy: 24, fontPx: 44, rot: -0.08 },
      { char: '/', dx: -13, dy: -8, fontPx: 44, rot: 0.06 },
      { char: '|', dx: 0, dy: -10, fontPx: 48, rot: 0.0 },
      { char: '\\', dx: 13, dy: -8, fontPx: 44, rot: -0.06 },
      { char: '|', dx: 0, dy: -36, fontPx: 44, rot: 0.0 },
    ],
    // Cell 5: Tapered cypress crown spire tip
    [
      { char: '/', dx: -16, dy: 28, fontPx: 44, rot: 0.09 },
      { char: '|', dx: 0, dy: 22, fontPx: 50, rot: 0.0 },
      { char: '\\', dx: 16, dy: 28, fontPx: 44, rot: -0.09 },
      { char: '/', dx: -10, dy: -4, fontPx: 42, rot: 0.06 },
      { char: '|', dx: 0, dy: -8, fontPx: 48, rot: 0.0 },
      { char: '\\', dx: 10, dy: -4, fontPx: 42, rot: -0.06 },
      { char: '^', dx: 0, dy: -36, fontPx: 42, rot: 0.0 },
    ],
    // Cell 6: Broadleaf Oak dense ASCII foliage cluster (@ # % & *)
    [
      { char: '#', dx: -32, dy: 22, fontPx: 40, rot: 0.06 },
      { char: '@', dx: -8, dy: 26, fontPx: 44, rot: -0.04 },
      { char: '%', dx: 18, dy: 24, fontPx: 42, rot: 0.05 },
      { char: '*', dx: 38, dy: 16, fontPx: 38, rot: -0.08 },
      { char: '&', dx: -36, dy: -6, fontPx: 42, rot: 0.05 },
      { char: '#', dx: -12, dy: -4, fontPx: 46, rot: 0.0 },
      { char: '@', dx: 14, dy: -6, fontPx: 44, rot: -0.05 },
      { char: '%', dx: 34, dy: -12, fontPx: 38, rot: 0.06 },
      { char: '~', dx: -22, dy: -30, fontPx: 40, rot: 0.04 },
      { char: '*', dx: 2, dy: -32, fontPx: 42, rot: 0.0 },
      { char: '~', dx: 24, dy: -28, fontPx: 38, rot: -0.05 },
    ],
    // Cell 7: Broadleaf Oak outer moonlit leaf fringe (w * % ~ #)
    [
      { char: 'w', dx: -34, dy: 18, fontPx: 38, rot: -0.08 },
      { char: '%', dx: -10, dy: 22, fontPx: 44, rot: 0.04 },
      { char: '#', dx: 14, dy: 20, fontPx: 42, rot: -0.03 },
      { char: '~', dx: 36, dy: 18, fontPx: 38, rot: 0.08 },
      { char: '*', dx: -26, dy: -8, fontPx: 42, rot: 0.06 },
      { char: '@', dx: 0, dy: -10, fontPx: 46, rot: 0.0 },
      { char: '&', dx: 26, dy: -8, fontPx: 42, rot: -0.06 },
      { char: '*', dx: -14, dy: -32, fontPx: 38, rot: 0.05 },
      { char: '^', dx: 12, dy: -32, fontPx: 38, rot: -0.05 },
    ],
    // Cell 8: Weeping Willow cascading curtain fronds (| : ; , ')
    [
      { char: '|', dx: -38, dy: -24, fontPx: 42, rot: 0.02 },
      { char: ':', dx: -38, dy: 6, fontPx: 42, rot: 0.02 },
      { char: ',', dx: -36, dy: 34, fontPx: 38, rot: 0.04 },
      { char: '|', dx: -16, dy: -28, fontPx: 46, rot: 0.0 },
      { char: '|', dx: -16, dy: 4, fontPx: 44, rot: -0.01 },
      { char: ';', dx: -14, dy: 34, fontPx: 40, rot: 0.02 },
      { char: '|', dx: 8, dy: -24, fontPx: 46, rot: 0.01 },
      { char: ':', dx: 8, dy: 8, fontPx: 44, rot: 0.0 },
      { char: "'", dx: 10, dy: 36, fontPx: 38, rot: -0.02 },
      { char: '|', dx: 32, dy: -22, fontPx: 42, rot: -0.02 },
      { char: ';', dx: 32, dy: 10, fontPx: 40, rot: -0.02 },
      { char: '.', dx: 32, dy: 36, fontPx: 38, rot: 0.0 },
    ],
    // Cell 9: Weeping Willow upper bough veil (~ : | ; !)
    [
      { char: '~', dx: -28, dy: -34, fontPx: 40, rot: 0.08 },
      { char: '~', dx: 0, dy: -36, fontPx: 44, rot: 0.0 },
      { char: '~', dx: 28, dy: -34, fontPx: 40, rot: -0.08 },
      { char: '!', dx: -30, dy: -6, fontPx: 44, rot: 0.03 },
      { char: '|', dx: -10, dy: -4, fontPx: 46, rot: 0.0 },
      { char: ':', dx: 12, dy: -4, fontPx: 44, rot: -0.02 },
      { char: '!', dx: 32, dy: -4, fontPx: 42, rot: -0.03 },
      { char: ':', dx: -24, dy: 26, fontPx: 40, rot: 0.02 },
      { char: ';', dx: 0, dy: 28, fontPx: 42, rot: 0.0 },
      { char: ',', dx: 24, dy: 28, fontPx: 38, rot: -0.02 },
    ],
    // Cell 10: Silver Birch delicate airy ASCII leaf cloud (* + o ~ ")
    [
      { char: '*', dx: -30, dy: 16, fontPx: 40, rot: 0.05 },
      { char: '+', dx: -6, dy: 22, fontPx: 42, rot: -0.04 },
      { char: 'o', dx: 20, dy: 18, fontPx: 36, rot: 0.04 },
      { char: '~', dx: -26, dy: -10, fontPx: 40, rot: 0.06 },
      { char: '*', dx: 2, dy: -8, fontPx: 44, rot: 0.0 },
      { char: '+', dx: 28, dy: -10, fontPx: 40, rot: -0.06 },
      { char: '"', dx: -14, dy: -32, fontPx: 38, rot: 0.05 },
      { char: '*', dx: 12, dy: -32, fontPx: 40, rot: -0.05 },
    ],
    // Cell 11: Silver Birch upper sunlit leaf spray (* ' + ~ .)
    [
      { char: "'", dx: -24, dy: 18, fontPx: 38, rot: 0.08 },
      { char: '*', dx: 0, dy: 16, fontPx: 42, rot: 0.0 },
      { char: "'", dx: 24, dy: 18, fontPx: 38, rot: -0.08 },
      { char: '+', dx: -18, dy: -10, fontPx: 40, rot: 0.04 },
      { char: '~', dx: 14, dy: -12, fontPx: 40, rot: -0.04 },
      { char: '*', dx: 0, dy: -32, fontPx: 42, rot: 0.0 },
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

  uniform float uTime;
  uniform float uWindSpeed;

  varying vec2 vUv;
  varying float vHeightNorm;
  varying float vRadialNorm;
  varying float vGlyphIdx;
  varying float vShadeVar;
  varying vec3 vOutwardDir;
  varying vec3 vWorldPos;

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
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vUv = uv;
    vHeightNorm = aLayerInfo.x;
    vRadialNorm = aLayerInfo.y;
    vGlyphIdx = aLayerInfo.z;
    vShadeVar = 0.88 + 0.24 * fract(sin(aLayerInfo.w * 43.17 + aLocalPos.y * 7.3) * 1943.7);
    vOutwardDir = aOutwardDir;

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

  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  void main() {
    vec2 atlasUv = vec2((vGlyphIdx + vUv.x) / uGlyphCount, vUv.y);
    float a = texture2D(uSpireAtlas, atlasUv).a;
    float alphaThresh = uUnifiedFoliage > 0.5 ? 0.16 : 0.44;
    if (a < alphaThresh) discard;

    // 3-plane woodcut value hierarchy driven live by Moon Azimuth / Elevation & Moonlight color:
    //   Plane 1: Deep cool ink-pine interior core (carves silhouette cleanly against mist)
    //   Plane 2: Sculpted mid-crown with strong directional moonlit vs shadow-side contrast
    //   Plane 3: Calligraphic moonlit silver-blue crescent rim wrapping strictly around the moon-facing side
    float keyStrength = clamp(uKeyLightIntensity / 2.7, 0.42, 1.65);
    vec3 colMid      = uTreeFoliageColor * mix(vec3(1.0), uOverallLightColor, 0.24) * 1.08;
    vec3 colInterior = mix(uTreeFoliageColor * 0.09, vec3(0.010, 0.016, 0.024), 0.52);
    vec3 colShadow   = mix(uTreeFoliageColor * 0.36, vec3(0.022, 0.040, 0.052), 0.34);
    vec3 colRim      = mix(uTreeFoliageColor * 1.85 + vec3(0.12), uOverallLightColor * 0.94, 0.52);

    vec3 outDir = normalize(vOutwardDir);
    vec3 moonDir = normalize(uKeyLightDir);
    // Combine full 3D dot with horizontal azimuth alignment so rotating Moon Azimuth
    // visibly sweeps light and silver crescent rims 360° around every tree crown.
    vec2 outHoriz = normalize(outDir.xz + vec2(0.0001, 0.0));
    vec2 moonHoriz = normalize(moonDir.xz + vec2(0.0001, 0.0));
    float horizAlign = dot(outHoriz, moonHoriz);
    float fullDot = dot(outDir, moonDir);
    float dirMix = mix(fullDot, horizAlign, 0.45);
    float rawLight = smoothstep(-0.48, 0.85, dirMix);
    // Gentle 4-step woodblock value banding keeps crowns sculpted & painterly rather than smooth plastic.
    float steppedLight = mix(rawLight, floor(rawLight * 3.5 + 0.5) / 3.5, 0.52);

    float radialMix = smoothstep(0.14, 0.90, vRadialNorm);
    float heightBand = smoothstep(0.04, 0.88, vHeightNorm);
    float strokeCore = smoothstep(alphaThresh, 0.88, a);

    // Shadow-side drops into deep woodcut ink while moonlit side pops crisply.
    float shadeField = clamp(radialMix * (0.20 + 0.84 * steppedLight) * (0.52 + 0.54 * heightBand), 0.0, 1.0);
    vec3 col = mix(colInterior, colShadow, smoothstep(0.06, 0.40, shadeField));
    col = mix(col, colMid, smoothstep(0.36, 0.80, shadeField));
    col *= mix(0.84, 1.12, strokeCore) * mix(0.88, 1.06, vUv.y) * vShadeVar;

    // Crisp calligraphic moonlit crown crescent rim tracking live Moon Azimuth & Elevation.
    float moonFace = smoothstep(0.12, 0.86, dirMix);
    float contourWeight = pow(moonFace, 1.38)
      * smoothstep(0.42, 0.94, vRadialNorm)
      * (0.36 + 0.64 * heightBand)
      * clamp(uSilverTreeContour * 1.24 * keyStrength, 0.0, 1.38);
    col = mix(col, colRim, clamp(contourWeight * 0.92, 0.0, 0.92));

    // Subtle local player proximity lift on lower skirts when standing near a tree.
    float distP = length(vWorldPos.xz - uPlayerPos.xz);
    float pAura = 1.0 - smoothstep(0.6, max(1.6, uPlayerAuraRadius + 0.8), distP);
    pAura *= pAura * (1.0 - smoothstep(0.15, 0.72, vHeightNorm));
    col += colMid * pAura * uPlayerAuraIntensity * 0.22;

    // Hard luma cap <= 0.74 guarantees zero white popping or bloom blowouts.
    float lum = dot(col, LUMA);
    if (lum > 0.74) {
      col *= 0.74 / max(lum, 0.0001);
    }

    if (uUnifiedFoliage > 0.5) {
      // Soft-edged canopy silhouette so unified ASCII quantization steps smoothly
      // from moonlit ridges (F Y T L J \ /) down to sparse dots (.) in deep shadow.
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
 * Create the dark charred-bark material (`#181c20`) for gnarled blight trees:
 * uses `ProceduralNormals.ts` (`bark`), `vertexColors: true` for branch-fork crevice AO,
 * faint silver grazing rim highlight, and a strict V2.2 highlight shoulder cap (`<= 0.65` luma)
 * so blight trees read as sculptural dark-slate skeletons instead of solid white shapes.
 */
function createBlightDeadwoodMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x181c20,
    roughness: 0.90,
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
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-blight-deadwood-cap065`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    const blightSnippet = `
      {
        vec3 barkCol = max(outgoingLight, vec3(0.0));
        // Moon-facing silver moonlight grazing rim along crooked branch silhouettes.
        float blightNdotV = clamp(abs(dot(normalize(nonPerturbedNormal), geometryViewDir)), 0.0, 1.0);
        float blightMoonFace = smoothstep(-0.12, 0.82, dot(normalize(vV22WorldNormal), normalize(uKeyLightDir)));
        float silverRim = pow(1.0 - blightNdotV, 2.2) * (0.04 + 0.24 * blightMoonFace);
        barkCol += mix(vec3(0.68, 0.78, 0.88), uOverallLightColor, 0.5) * silverRim;
        // Readable dark-slate shadow floor + strict highlight shoulder cap (<= 0.65 linear luma).
        barkCol = max(barkCol, vec3(0.011, 0.013, 0.016));
        barkCol = barkCol / (vec3(1.0) + barkCol * 0.68);
        float barkLuma = dot(barkCol, vec3(0.299, 0.587, 0.114));
        if (barkLuma > 0.65) {
          barkCol *= 0.65 / max(barkLuma, 0.001);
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
  private readonly coreGeo: THREE.ConeGeometry;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly skirtMat: THREE.MeshStandardMaterial;
  private readonly coreMat: THREE.MeshStandardMaterial;
  private readonly blightMat: THREE.MeshStandardMaterial;
  private readonly canopyMaterial: THREE.ShaderMaterial;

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

    // Shared World-ASCII trunk with subtle flared root-buttress profile, shadow skirt, and dark inner core.
    this.trunkGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.42, -0.18),
        new THREE.Vector2(0.34, 0.06),
        new THREE.Vector2(0.24, 0.42),
        new THREE.Vector2(0.19, 1.05),
        new THREE.Vector2(0.13, 1.88),
        new THREE.Vector2(0.08, 2.35),
      ],
      7,
    );
    this.trunkGeo.computeVertexNormals();

    this.skirtGeo = new THREE.ConeGeometry(0.76, 0.22, 9);
    this.skirtGeo.translate(0, 0.08, 0);

    this.coreGeo = new THREE.ConeGeometry(0.46, 4.35, 7);
    this.coreGeo.translate(0, 3.45, 0);

    this.trunkMat = new THREE.MeshStandardMaterial({
      color: 0x3b2a1e,
      roughness: 0.9,
      metalness: 0.03,
      flatShading: true,
    });
    applyV2SurfacePatch(this.trunkMat, {
      normalKind: 'bark',
      normalScale: 1.85,
      isCharacter: false,
      isTreeCanopy: false,
    });

    this.skirtMat = new THREE.MeshStandardMaterial({
      color: 0x060c09,
      roughness: 0.98,
      metalness: 0.0,
      flatShading: true,
    });

    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0x040d08,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
    });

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

  public setLightingColors(overall: THREE.Color): void {
    (this.canopyMaterial.uniforms.uOverallLightColor.value as THREE.Color).copy(overall);
  }

  public setKeyLightDir(dir: THREE.Vector3): void {
    (this.canopyMaterial.uniforms.uKeyLightDir.value as THREE.Vector3).copy(dir).normalize();
  }

  /** Live-update Tree Foliage / Canopy and Tree Bark / Trunk colours (Palette Studio). */
  public setTreeColors(foliageHex: string, barkHex: string): void {
    const foliageCol = this.canopyMaterial.uniforms.uTreeFoliageColor.value as THREE.Color;
    foliageCol.set(foliageHex);
    this.coreMat.color.copy(foliageCol).multiplyScalar(0.18);
    this.trunkMat.color.set(barkHex);
    this.blightMat.color.set(barkHex).multiplyScalar(0.75);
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
      rotY: number;
      kind: TreeKind;
    }> = [];
    const origins: number[] = [];
    const treeHeights: number[] = [];
    const localPositions: number[] = [];
    const cardSizes: number[] = [];
    const cardAngles: number[] = [];
    const layerInfos: number[] = [];
    const outwardDirs: number[] = [];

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
    ): void => {
      origins.push(ox, oy, oz);
      treeHeights.push(treeH);
      localPositions.push(lx, ly, lz);
      cardSizes.push(w, h);
      cardAngles.push(yaw, pitch, roll);
      layerInfos.push(heightNorm, radialNorm, glyphIdx, treePhase);
      const len = Math.hypot(dirX, dirY, dirZ) || 1;
      outwardDirs.push(dirX / len, dirY / len, dirZ / len);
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

      if (p.kind === 'wilted') {
        const seed = Math.round(p.worldX * 73856093) ^ Math.round(p.worldY * 19349663) ^ (tIdx * 83492791);
        const geo = buildGnarledBlightTreeGeometry(seed);
        const yaw = ((Math.abs(seed) % 360) * Math.PI) / 180;
        blightPos.set(p.worldX, baseY, -p.worldY);
        // Apply world-space lean around Z/X after random trunk yaw so Deadwood Tunnel trees arch over the track.
        blightEuler.set(p.leanX ?? 0, yaw, p.leanZ ?? 0, 'ZXY');
        blightQuat.setFromEuler(blightEuler);
        blightScale.setScalar(scale);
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

      // Deterministic per-tree hash so each tree has natural height/slenderness & card twist.
      const h1 = Math.abs(Math.sin(p.worldX * 12.9898 + p.worldY * 78.233 + tIdx * 1.37) * 43758.5453) % 1;
      const h2 = Math.abs(Math.sin(p.worldX * 39.346 + p.worldY * 11.135 + tIdx * 2.91) * 28461.2193) % 1;
      const kind = p.kind;
      const widthMul =
        kind === 'oak'
          ? 1.44 + h1 * 0.14
          : kind === 'willow'
            ? 1.52 + h1 * 0.16
            : kind === 'cypress'
              ? 0.66 + h1 * 0.08
              : kind === 'birch'
                ? 0.92 + h1 * 0.14
                : 0.96 + h1 * 0.12;
      const heightMul =
        kind === 'cypress'
          ? 1.38 + (h2 - 0.5) * 0.16
          : kind === 'oak'
            ? 0.90 + (h2 - 0.5) * 0.12
            : kind === 'willow'
              ? 0.94 + (h2 - 0.5) * 0.12
              : kind === 'birch'
                ? 1.14 + (h2 - 0.5) * 0.16
                : 1.08 + (h2 - 0.5) * 0.16;
      const trunkScaleXZ =
        kind === 'oak' ? 1.32 : kind === 'willow' ? 1.18 : kind === 'birch' ? 0.66 : kind === 'cypress' ? 0.82 : 1.0;
      const treePhase = h1 * Math.PI * 2;

      const isAncient = scale >= 1.55;
      const ancientTrunkBoost = isAncient ? 1.18 : 1.0;
      const ancientCoreWBoost = isAncient ? 1.24 : 1.0;
      const ancientCoreHBoost = isAncient ? 1.08 : 1.0;

      // 1. Record transform for instanced World-ASCII trunk, dark base shadow skirt, and opaque inner core.
      spireTrees.push({
        x: p.worldX,
        y: baseY,
        z: -p.worldY,
        sx: scale * trunkScaleXZ * ancientTrunkBoost,
        sy: scale * heightMul,
        sz: scale * trunkScaleXZ * ancientTrunkBoost,
        coreSx: scale * widthMul * (kind === 'oak' || kind === 'willow' ? 1.25 : 0.95) * ancientCoreWBoost,
        coreSy: scale * heightMul * (kind === 'oak' || kind === 'willow' ? 0.72 : 1.0) * ancientCoreHBoost,
        rotY: treePhase,
        kind,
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
      const ox = p.worldX;
      const oy = baseY;
      const oz = -p.worldY;
      const totalHeight = 5.75 * scale * heightMul;
      const cullHeight = totalHeight + 0.65 * scale * heightMul;
      const canopyStart =
        (kind === 'willow' ? 0.95 : kind === 'oak' ? 1.48 : kind === 'birch' ? 1.68 : 1.18) * scale * heightMul;
      const canopySpan = totalHeight - canopyStart;
      const baseRadius = 1.08 * scale * widthMul * (isAncient ? 1.12 : 1.0);

      if (kind === 'oak' || kind === 'birch') {
        // Broadleaf Oak (wide spreading dome, cells 6-7) & Silver Birch (airy multi-tuft cloud, cells 10-11).
        const isBirch = kind === 'birch';
        const glyphA = isBirch ? 10 : 6;
        const glyphB = isBirch ? 11 : 7;
        const tiers = (isBirch ? 6 : 7) + (isAncient ? 2 : 0);
        for (let tier = 0; tier < tiers; tier++) {
          const t = tier / (tiers - 1);
          const ly = canopyStart + t * canopySpan;
          // Rounded broadleaf dome profile: fullest around mid-crown (t ~ 0.45), rounded top.
          const dome = Math.sin(Math.min(1, 0.22 + t * 0.78) * Math.PI);
          const tierRadius = Math.max(0.22 * scale, baseRadius * (0.42 + 0.76 * dome));
          const tierTwist = treePhase + tier * 1.18;
          const ringCount = (tier === tiers - 1 ? 4 : isBirch ? 5 : 6) + (isAncient ? 2 : 0);
          const cardW = Math.max(0.86, tierRadius * (isBirch ? 1.05 : 1.16));
          const cardH = (isBirch ? 0.92 : 1.04) * scale * heightMul;

          for (let c = 0; c < ringCount; c++) {
            const ang = tierTwist + (c / ringCount) * Math.PI * 2;
            const jitterR = 0.80 + 0.28 * (((c * 3 + tier) % 5) / 4);
            const r = tier === tiers - 1 ? tierRadius * 0.35 : tierRadius * jitterR;
            const lx = Math.cos(ang) * r;
            const lz = Math.sin(ang) * r;
            const yaw = Math.atan2(lx, lz);
            const pitch = tier === tiers - 1 ? -0.45 : -0.22 - t * 0.14;
            const roll = (c % 2 === 0 ? 1 : -1) * 0.10;
            const glyph = (tier + c) % 2 === 0 ? glyphA : glyphB;
            pushCard(
              ox, oy, oz, cullHeight,
              lx, ly, lz,
              cardW, cardH,
              yaw, pitch, roll,
              t,
              0.72 + 0.28 * jitterR,
              glyph,
              treePhase + c * 0.41,
              Math.cos(ang),
              0.42 + t * 0.45,
              Math.sin(ang),
            );
          }

          // Inner shadow-leaf cluster for dense oak volume.
          if (!isBirch && tier >= 1 && tier <= tiers - 2) {
            for (let c = 0; c < 3; c++) {
              const ang = tierTwist + 0.65 + (c / 3) * Math.PI * 2;
              const r = tierRadius * 0.42;
              pushCard(
                ox, oy, oz, cullHeight,
                Math.cos(ang) * r, ly - 0.10 * scale, Math.sin(ang) * r,
                cardW * 0.9, cardH * 0.92,
                ang, -0.14, 0,
                t, 0.28 + t * 0.18,
                glyphA,
                treePhase + c * 0.77,
                Math.cos(ang) * 0.7, 0.35, Math.sin(ang) * 0.7,
              );
            }
          }
        }
      } else if (kind === 'willow') {
        // Weeping Willow: rounded umbrella crown + long cascading vertical curtain fronds (cells 8-9).
        const crownTopY = canopyStart + canopySpan * 0.88;
        const crownMidY = canopyStart + canopySpan * 0.56;
        // 1. Upper umbrella bough dome (3 tiers)
        for (let tier = 0; tier < 3; tier++) {
          const t = tier / 2;
          const ly = crownMidY + t * (crownTopY - crownMidY);
          const tierR = baseRadius * (1.0 - t * 0.38);
          const count = tier === 2 ? 4 : 6;
          for (let c = 0; c < count; c++) {
            const ang = treePhase + tier * 0.9 + (c / count) * Math.PI * 2;
            const r = tier === 2 ? tierR * 0.32 : tierR * 0.84;
            pushCard(
              ox, oy, oz, cullHeight,
              Math.cos(ang) * r, ly, Math.sin(ang) * r,
              Math.max(0.95, tierR * 1.15), 1.05 * scale,
              Math.atan2(Math.cos(ang), Math.sin(ang)), -0.32, 0,
              0.68 + t * 0.32, 0.75 + t * 0.2,
              9,
              treePhase + c * 0.35,
              Math.cos(ang), 0.62, Math.sin(ang),
            );
          }
        }
        // 2. Cascading vertical weeping frond curtains draping down around the umbrella rim
        const frondCount = 9;
        for (let c = 0; c < frondCount; c++) {
          const ang = treePhase + (c / frondCount) * Math.PI * 2;
          const drapeR = baseRadius * (0.86 + 0.16 * ((c * 3) % 4) / 3);
          const lx = Math.cos(ang) * drapeR;
          const lz = Math.sin(ang) * drapeR;
          const yaw = Math.atan2(lx, lz);
          // Upper curtain segment
          pushCard(
            ox, oy, oz, cullHeight,
            lx, canopyStart + canopySpan * 0.44, lz,
            0.96 * scale * widthMul * 0.72, 1.55 * scale * heightMul,
            yaw, -0.05, 0,
            0.55, 0.88,
            c % 2 === 0 ? 8 : 9,
            treePhase + c * 0.53,
            Math.cos(ang), 0.25, Math.sin(ang),
          );
          // Lower trailing curtain tips swaying gently near ground
          pushCard(
            ox, oy, oz, cullHeight,
            lx * 1.05, canopyStart + canopySpan * 0.15, lz * 1.05,
            0.92 * scale * widthMul * 0.68, 1.38 * scale * heightMul,
            yaw, 0.04, 0,
            0.78, 0.94,
            8,
            treePhase + c * 0.53 + 0.4,
            Math.cos(ang), 0.15, Math.sin(ang),
          );
        }
      } else {
        // Conifer Pine & Tall Flame Cypress spires (cells 0-5).
        const isCypress = kind === 'cypress';
        const tiers = (isCypress ? 10 : 9) + (isAncient ? 3 : 0);
        for (let tier = 0; tier < tiers; tier++) {
          const t = tier / (tiers - 1); // 0 = lower boughs, 1 = spire apex
          const ly = canopyStart + t * canopySpan;
          const profile = isCypress
            ? Math.pow(1.0 - t, 0.62) * (0.78 + 0.34 * Math.sin(Math.min(1, t * 1.65) * Math.PI))
            : Math.pow(1.0 - t, 0.78) * (0.86 + 0.24 * Math.sin(Math.min(1, t * 2.2) * Math.PI));
          const tierRadius = Math.max(0.08 * scale, baseRadius * profile);
          const tierTwist = treePhase + tier * 0.92;

          if (tier >= tiers - 2) {
            const crownCards = 3;
            const cardW = (tier === tiers - 1 ? 0.62 : 0.86) * scale * widthMul;
            const cardH = (tier === tiers - 1 ? 1.12 : 1.05) * scale * heightMul;
            const glyph = tier === tiers - 1 ? 5 : 4;
            for (let c = 0; c < crownCards; c++) {
              const ang = tierTwist + (c / crownCards) * Math.PI;
              const rOff = tier === tiers - 1 ? 0.04 * scale : tierRadius * 0.35;
              const lx = Math.cos(ang) * rOff;
              const lz = Math.sin(ang) * rOff;
              pushCard(
                ox, oy, oz, cullHeight,
                lx, ly, lz,
                cardW, cardH,
                ang + Math.PI * 0.5,
                0.04,
                (c - 1) * 0.04,
                t,
                0.78 + t * 0.22,
                glyph,
                treePhase + c * 0.4,
                Math.cos(ang) * 0.6,
                0.75,
                Math.sin(ang) * 0.6,
              );
            }
            continue;
          }

          const outerCount = (isCypress ? 5 : tier < 4 ? 6 : 5) + (isAncient ? 2 : 0);
          const outerCardW = Math.max(0.64, tierRadius * 1.18) * (0.94 + 0.12 * ((tier + tIdx) % 2));
          const outerCardH = (0.92 + (1.0 - t) * 0.26) * scale * heightMul;
          const glyphBase = isCypress ? (tier >= 4 ? 4 : 2) : tier >= 5 ? 4 : (tier + tIdx) % 4;

          for (let c = 0; c < outerCount; c++) {
            const ang = tierTwist + (c / outerCount) * Math.PI * 2;
            const jitterR = 0.86 + 0.18 * (((c * 3 + tier) % 5) / 4);
            const r = tierRadius * jitterR;
            const lx = Math.cos(ang) * r;
            const lz = Math.sin(ang) * r;
            const yaw = Math.atan2(lx, lz);
            const pitch = isCypress ? -0.08 : -0.18 - (1.0 - t) * 0.08;
            const roll = ((c % 2 === 0 ? 1 : -1) * 0.07);
            const glyph = tier >= 5 ? 4 : (glyphBase + c) % 4;

            pushCard(
              ox, oy, oz, cullHeight,
              lx, ly, lz,
              outerCardW, outerCardH,
              yaw, pitch, roll,
              t,
              0.78 + 0.22 * jitterR,
              glyph,
              treePhase + c * 0.37,
              Math.cos(ang),
              0.34 + t * 0.28,
              Math.sin(ang),
            );
          }

          if (tier < 6) {
            const innerCount = 3;
            const innerR = tierRadius * 0.46;
            const innerW = Math.max(0.54, tierRadius * 1.05);
            const innerH = outerCardH * 0.94;
            for (let c = 0; c < innerCount; c++) {
              const ang = tierTwist + 0.52 + (c / innerCount) * Math.PI * 2;
              const lx = Math.cos(ang) * innerR;
              const lz = Math.sin(ang) * innerR;
              const yaw = Math.atan2(lx, lz);
              pushCard(
                ox, oy, oz, cullHeight,
                lx, ly - 0.08 * scale, lz,
                innerW, innerH,
                yaw, -0.10, 0.0,
                t,
                0.24 + t * 0.14,
                (c + tier) % 4,
                treePhase + c * 0.71,
                Math.cos(ang) * 0.7,
                0.25,
                Math.sin(ang) * 0.7,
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

    // Build 3 instanced meshes (trunks, base shadow skirts, dark opaque inner cores) in worldScene.
    if (spireTrees.length > 0) {
      const count = spireTrees.length;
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
      const birchTint = new THREE.Color(0xdbe2e8);
      const oakTint = new THREE.Color(0x8c7764);
      const defaultTint = new THREE.Color(0xffffff);
      for (let i = 0; i < count; i++) {
        const st = spireTrees[i];
        dummy.position.set(st.x, st.y, st.z);
        dummy.scale.set(st.sx, st.sy, st.sz);

        dummy.rotation.set(0, st.rotY, 0);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        trunkMesh.setColorAt(
          i,
          st.kind === 'birch' ? birchTint : st.kind === 'oak' ? oakTint : defaultTint,
        );

        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(st.coreSx, st.sy, st.coreSx);
        dummy.updateMatrix();
        skirtMesh.setMatrixAt(i, dummy.matrix);

        dummy.rotation.set(0, st.rotY * 0.7, 0);
        dummy.scale.set(st.coreSx, st.coreSy, st.coreSx);
        dummy.updateMatrix();
        coreMesh.setMatrixAt(i, dummy.matrix);
      }
      trunkMesh.instanceMatrix.needsUpdate = true;
      if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
      skirtMesh.instanceMatrix.needsUpdate = true;
      coreMesh.instanceMatrix.needsUpdate = true;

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

/** Generates a sparse perimeter forest ring for custom/legacy maps */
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
    let kind: TreeKind;
    if (y > 14 && roll < 0.45) {
      kind = 'wilted';
    } else if (roll < 0.62) {
      kind = 'pine';
    } else if (roll < 0.9) {
      kind = 'oak';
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
