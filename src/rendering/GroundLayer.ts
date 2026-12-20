import * as THREE from 'three';
import type { TerrainGrid } from '../core/TerrainGrid';
import { SDF_RANGE } from '../core/TerrainGrid';
import type { FrameContext, IRenderLayer } from '../core/types';
import { V2_RENDER_DEFAULTS, type V2RenderConfig } from './V2RenderConfig';

interface GroundUniforms {
  uTerrainMap: { value: THREE.DataTexture };
  uHeightMap: { value: THREE.DataTexture };
  uHeightMin: { value: number };
  uHeightMax: { value: number };
  uHasElevation: { value: number };
  uWorldSize: { value: number };
  uSdfRange: { value: number };
  uBaseTint: { value: THREE.Color };
  uGroundColor: { value: THREE.Color };
  uPathColor: { value: THREE.Color };
  uRockColor: { value: THREE.Color };
  uStructureColor: { value: THREE.Color };
  uGroundDetail: { value: number };
  uKeyLightDir: { value: THREE.Vector3 };
  uKeyLightIntensity: { value: number };
  uOverallLightColor: { value: THREE.Color };
  uAmbientTintColor: { value: THREE.Color };
  uPlayerPos: { value: THREE.Vector3 };
  uPlayerAuraRadius: { value: number };
  uPlayerAuraIntensity: { value: number };
  uLocalShadowLift: { value: number };
}

export class GroundLayer implements IRenderLayer {
  public readonly object3D: THREE.Mesh;
  private readonly material: THREE.MeshPhongMaterial;
  private readonly uniforms: GroundUniforms;
  private readonly terrain: TerrainGrid;

  constructor(terrain: TerrainGrid, areaSize?: number, config: Readonly<V2RenderConfig> = V2_RENDER_DEFAULTS) {
    this.terrain = terrain;
    const elevRad = THREE.MathUtils.degToRad(config.keyLightElevation);
    const azimRad = THREE.MathUtils.degToRad(config.keyLightAzimuth);
    const keyDir = new THREE.Vector3(
      Math.cos(elevRad) * Math.sin(azimRad),
      Math.sin(elevRad),
      Math.cos(elevRad) * Math.cos(azimRad),
    ).normalize();

    this.uniforms = {
      uTerrainMap: { value: terrain.texture },
      uHeightMap: { value: terrain.heightTex },
      uHeightMin: { value: terrain.heightMin },
      uHeightMax: { value: terrain.heightMax },
      uHasElevation: { value: terrain.hasElevation ? 1.0 : 0.0 },
      uWorldSize: { value: terrain.worldSize },
      uSdfRange: { value: SDF_RANGE },
      uBaseTint: { value: new THREE.Color(1, 1, 1) },
      uGroundColor: { value: new THREE.Color(config.groundColor) },
      uPathColor: { value: new THREE.Color('#667486') },
      uRockColor: { value: new THREE.Color('#6a7581') },
      uStructureColor: { value: new THREE.Color('#596169') },
      uGroundDetail: { value: config.groundDetail },
      uKeyLightDir: { value: keyDir },
      uKeyLightIntensity: { value: config.keyLightIntensity },
      uOverallLightColor: { value: new THREE.Color(config.overallLightColor) },
      uAmbientTintColor: { value: new THREE.Color(config.ambientTintColor) },
      uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
      uPlayerAuraRadius: { value: config.playerAuraRadius },
      uPlayerAuraIntensity: { value: config.playerAuraIntensity },
      uLocalShadowLift: { value: config.localShadowLift },
    };

    this.material = new THREE.MeshPhongMaterial({
      color: new THREE.Color(0xffffff),
      specular: new THREE.Color(0x000000),
      shininess: 0,
      depthWrite: true,
    });

    this.material.customProgramCacheKey = () => 'v24-ground-triplanar-cliffs-elev';
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainMap = this.uniforms.uTerrainMap;
      shader.uniforms.uHeightMap = this.uniforms.uHeightMap;
      shader.uniforms.uHeightMin = this.uniforms.uHeightMin;
      shader.uniforms.uHeightMax = this.uniforms.uHeightMax;
      shader.uniforms.uHasElevation = this.uniforms.uHasElevation;
      shader.uniforms.uWorldSize = this.uniforms.uWorldSize;
      shader.uniforms.uSdfRange = this.uniforms.uSdfRange;
      shader.uniforms.uBaseTint = this.uniforms.uBaseTint;
      shader.uniforms.uGroundColor = this.uniforms.uGroundColor;
      shader.uniforms.uPathColor = this.uniforms.uPathColor;
      shader.uniforms.uRockColor = this.uniforms.uRockColor;
      shader.uniforms.uStructureColor = this.uniforms.uStructureColor;
      shader.uniforms.uGroundDetail = this.uniforms.uGroundDetail;
      shader.uniforms.uKeyLightDir = this.uniforms.uKeyLightDir;
      shader.uniforms.uKeyLightIntensity = this.uniforms.uKeyLightIntensity;
      shader.uniforms.uOverallLightColor = this.uniforms.uOverallLightColor;
      shader.uniforms.uAmbientTintColor = this.uniforms.uAmbientTintColor;
      shader.uniforms.uPlayerPos = this.uniforms.uPlayerPos;
      shader.uniforms.uPlayerAuraRadius = this.uniforms.uPlayerAuraRadius;
      shader.uniforms.uPlayerAuraIntensity = this.uniforms.uPlayerAuraIntensity;
      shader.uniforms.uLocalShadowLift = this.uniforms.uLocalShadowLift;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGPos;
        varying vec3 vGWorldNormal;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vGWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGPos;
        varying vec3 vGWorldNormal;
        uniform sampler2D uTerrainMap;
        uniform sampler2D uHeightMap;
        uniform float uHeightMin;
        uniform float uHeightMax;
        uniform float uHasElevation;
        uniform float uWorldSize;
        uniform float uSdfRange;
        uniform vec3 uBaseTint;
        uniform vec3 uGroundColor;
        uniform vec3 uPathColor;
        uniform vec3 uRockColor;
        uniform vec3 uStructureColor;
        uniform float uGroundDetail;
        uniform vec3 uKeyLightDir;
        uniform float uKeyLightIntensity;
        uniform vec3 uOverallLightColor;
        uniform vec3 uAmbientTintColor;
        uniform vec3 uPlayerPos;
        uniform float uPlayerAuraRadius;
        uniform float uPlayerAuraIntensity;
        uniform float uLocalShadowLift;

        float gHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float gNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x),
            mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float gFbm(vec2 p) {
          float v = 0.0;
          float a = 0.55;
          for (int i = 0; i < 3; i++) {
            v += a * gNoise(p);
            p = p * 2.07 + vec2(13.1, 7.7);
            a *= 0.48;
          }
          return v;
        }
        // Stylized irregular weathered flagstone pavers for trails & stone causeways.
        // Returns (stoneMask 0=joint..1=slab, stoneShade 0..1 per-slab tonal variation).
        vec2 gFlagstone(vec2 p) {
          vec2 rowGrid = vec2(p.x * 0.92, p.y * 1.18);
          float rowId = floor(rowGrid.y);
          rowGrid.x += mod(rowId, 2.0) * 0.5 + (gHash(vec2(rowId, 3.7)) - 0.5) * 0.28;
          vec2 cell = floor(rowGrid);
          vec2 f = fract(rowGrid);
          float h = gHash(cell);
          // Slight organic bevel jitter so stones feel hand-laid & ancient.
          vec2 warp = vec2(gNoise(p * 3.1) - 0.5, gNoise(p * 3.1 + 9.2) - 0.5) * 0.14;
          vec2 d = abs((f - 0.5) + warp);
          float edge = max(d.x, d.y);
          float stoneMask = 1.0 - smoothstep(0.39, 0.47, edge);
          // Occasional missing / sunken slab along worn paths.
          float intact = step(0.18, h);
          return vec2(stoneMask * intact, 0.76 + 0.42 * gHash(cell + 17.3));
        }`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 gameplayPos = vec2(vGPos.x, -vGPos.z);
        vec2 terrainUv = (gameplayPos + uWorldSize * 0.5) / uWorldSize;
        vec4 terrainSample = texture2D(uTerrainMap, terrainUv);

        // Leave the river channel open so the water plane at y = 0.0 shows through cleanly.
        float riverByte = terrainSample.r * 255.0;
        if (uHasElevation > 0.5) {
          if (riverByte < 124.0) discard;
        } else {
          if (riverByte < 128.0) discard;
        }

        float edgeDist = (riverByte - 128.0) / 128.0 * uSdfRange;
        float pathVal = terrainSample.b;
        float blightVal = terrainSample.g;

        float warmScene = smoothstep(0.05, 0.35, uAmbientTintColor.r - uAmbientTintColor.b);
        float detailAmt = clamp(uGroundDetail * 0.65, 0.25, 1.35);

        // World-space macro earth variation, subtle woodcut stipple grain, and worn path flagstones.
        float macroSoil = gFbm(gameplayPos * 0.14);
        float midMoss = gFbm(gameplayPos * 0.52 + vec2(4.2, -3.1));
        float stippleCell = gHash(floor(gameplayPos * 5.5));
        float stippleGrain = mix(0.84, 1.18, step(0.56, stippleCell) * 0.65 + midMoss * 0.35);
        vec2 flagInfo = gFlagstone(gameplayPos * 0.78);
        vec3 surf;

        if (uHasElevation > 0.5) {
          // Guided valley rolling hills (Levels 1, 2, 4, 5): woodcut-styled floor with
          // stepped elevation contours, dappled moss pockets, and weathered stone trail pavers.
          float elev = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, terrainUv).r);
          vec3 meadowFloor = max(vec3(0.0040, 0.0056, 0.0068), uGroundColor * 2.25);
          vec3 wN = normalize(vGWorldNormal);
          vec3 moonDir = normalize(uKeyLightDir);
          float hillLight = clamp(dot(wN, moonDir), 0.0, 1.0);
          float keyScale = clamp(uKeyLightIntensity / 2.7, 0.45, 1.75);
          float slope = 1.0 - clamp(wN.y, 0.0, 1.0);

          // Crisp woodcut hill-shading + directional moonlit vs shadow-side slope contrast.
          float steppedHill = mix(hillLight, floor(hillLight * 4.0 + 0.5) / 4.0, 0.42);
          float slopeContrast = mix(0.36, 1.38, pow(steppedHill, 1.15)) * mix(0.85, 1.15, clamp((keyScale - 0.5) * 0.8, 0.0, 1.0));
          float contourFrac = fract(elev * 2.15 + macroSoil * 0.18);
          float contourLine = 1.0 - smoothstep(0.0, 0.075, min(contourFrac, 1.0 - contourFrac));
          float contourMask = contourLine * smoothstep(0.03, 0.24, slope) * smoothstep(0.28, 0.72, elev);

          float crestBoost = smoothstep(0.45, 3.2, elev) * (0.18 + 0.36 * steppedHill);
          vec3 lightBias = mix(vec3(1.0), uOverallLightColor, 0.45);
          // Dappled moss vs dark loam pockets break up large open meadows rhythmically.
          float mossPatch = smoothstep(0.44, 0.76, macroSoil * 0.65 + midMoss * 0.35);
          vec3 loamFloor = meadowFloor * vec3(0.88, 0.84, 0.80);
          vec3 mossFloor = meadowFloor * vec3(0.92, 1.18, 1.02);
          meadowFloor = mix(loamFloor, mossFloor, mossPatch);
          meadowFloor *= lightBias * (slopeContrast + crestBoost);
          meadowFloor *= mix(1.0, stippleGrain, 0.36 * detailAmt);
          // Subtle ink-etched topographic contour accent (bright rim on moonlit slopes, ink crease in shade).
          vec3 contourTint = mix(meadowFloor * 0.42, meadowFloor * 1.44 + uOverallLightColor * 0.012, steppedHill);
          meadowFloor = mix(meadowFloor, contourTint, contourMask * 0.62 * detailAmt);

          // Exposed rocky hillside cliff-stone on steep rolling shoulders (slope > 0.34)
          // plus high-contrast triplanar vertical striated cliff faces on sheer terraced bluffs (wN.y < 0.72):
          // pairs with GrassLayer's slope exclusion so sheer bluffs print as dense vertical ASCII rock (Q 8 p d #).
          float gradSlope = length(wN.xz) / max(wN.y, 0.18);
          float rockExpose = smoothstep(0.30, 0.58, gradSlope + (midMoss - 0.5) * 0.09);
          float sheerCliffMask = smoothstep(0.76, 0.54, wN.y);
          if (rockExpose > 0.001 || sheerCliffMask > 0.001) {
            float strata = 0.78 + 0.40 * gNoise(vec2(gameplayPos.x * 0.95 + elev * 2.4, gameplayPos.y * 0.95 - elev * 1.6));
            vec3 cliffStone = mix(uPathColor * 1.02, vec3(0.42, 0.48, 0.56), 0.32) * flagInfo.y * strata;
            cliffStone *= lightBias * mix(0.32, 1.36, steppedHill);

            if (sheerCliffMask > 0.001) {
              // Triplanar world-space vertical striated fissures + horizontal sedimentary bedding ledges.
              vec3 triW = pow(abs(wN), vec3(4.0));
              triW /= max(triW.x + triW.y + triW.z, 0.0001);

              float fWarpX = gFbm(vec2(vGPos.z * 0.42, vGPos.y * 0.24)) * 3.4;
              float fWarpZ = gFbm(vec2(vGPos.x * 0.42, vGPos.y * 0.24)) * 3.4;
              float fWarpY = gFbm(gameplayPos * 0.42) * 3.0;

              float vertRibX = sin(vGPos.z * 3.6 + fWarpX) * 0.5 + 0.5;
              float vertRibZ = sin(vGPos.x * 3.6 + fWarpZ) * 0.5 + 0.5;
              float vertRibY = sin((gameplayPos.x + gameplayPos.y) * 2.4 + fWarpY) * 0.5 + 0.5;
              float vertRib = vertRibX * triW.x + vertRibZ * triW.z + vertRibY * triW.y;

              // Deep dark vertical rock crevices vs bright moonlit vertical rib edges.
              float fineCrackX = sin(vGPos.z * 8.4 - fWarpX * 1.3 + vGPos.y * 0.55) * 0.5 + 0.5;
              float fineCrackZ = sin(vGPos.x * 8.4 - fWarpZ * 1.3 + vGPos.y * 0.55) * 0.5 + 0.5;
              float fineCrack = fineCrackX * triW.x + fineCrackZ * triW.z + 0.5 * triW.y;
              float fissureCrevice = smoothstep(0.14, 0.54, pow(vertRib, 1.35) * 0.72 + pow(fineCrack, 1.8) * 0.28);

              // Subtle horizontal stepped strata ledges breaking up tall sheer crag faces.
              float ledgeBand = 0.74 + 0.34 * smoothstep(0.28, 0.78, sin(vGPos.y * 2.15 + (fWarpX + fWarpZ) * 0.28) * 0.5 + 0.5);
              float baseCreviceAO = mix(0.46, 1.08, smoothstep(0.15, 3.6, elev));

              vec3 cliffBaseTint = mix(uStructureColor, uRockColor, 0.58 + 0.32 * vertRib);
              // Strong directional moonlight raking across vertical rock ribs for bold ASCII chiaroscuro.
              float cliffDirect = clamp(dot(wN, moonDir), 0.0, 1.0);
              float cliffWrap = clamp(dot(wN, moonDir) * 0.5 + 0.5, 0.0, 1.0);
              float cliffLight = mix(0.18, 1.48, pow(cliffWrap, 1.45)) + pow(cliffDirect, 1.25) * 0.55 * keyScale;
              vec3 striatedCliff = cliffBaseTint * mix(0.22, 1.28, fissureCrevice) * ledgeBand * baseCreviceAO * lightBias * cliffLight;
              // Crisp moonlit ridge glint along vertical rock edges.
              float ridgeGlint = smoothstep(0.72, 0.96, vertRib) * pow(cliffDirect, 1.4) * 0.14;
              striatedCliff += uOverallLightColor * ridgeGlint;

              cliffStone = mix(cliffStone, striatedCliff, sheerCliffMask);
            }

            meadowFloor = mix(meadowFloor, cliffStone, max(rockExpose * 0.92, sheerCliffMask * 0.98));
          }

          // Frayed ancient stone-and-earth trail: recessed mortar + moon-sculpted slate flagstones.
          float shoulderMask = smoothstep(0.14, 0.58, pathVal);
          float coreMask = smoothstep(0.48, 0.90, pathVal);
          float flagBevel = 0.78 + 0.44 * clamp(dot(normalize(wN + vec3(flagInfo.y - 0.95, 0.0, (stippleCell - 0.5) * 0.35)), moonDir), 0.0, 1.0);
          float pathSlopeShade = mix(0.48, 1.24, steppedHill);
          vec3 pathShoulder = uPathColor * mix(0.62, 0.68, warmScene) * mix(0.84, 1.22, stippleCell) * pathSlopeShade;
          vec3 pathMortar = uPathColor * mix(0.56, 0.62, warmScene) * pathSlopeShade;
          vec3 pathStone = uPathColor * mix(0.98, 1.16, warmScene) * flagInfo.y * flagBevel * pathSlopeShade;
          vec3 pathCore = mix(pathMortar, pathStone, flagInfo.x * (0.68 + 0.32 * coreMask));
          // Crushed-pebble stipple dusting along trail shoulders.
          float pebble = step(0.82, gHash(floor(gameplayPos * 7.5))) * shoulderMask * (1.0 - coreMask * 0.6);
          vec3 pathDirt = mix(pathShoulder, pathCore, coreMask);
          pathDirt += uOverallLightColor * pebble * 0.024 * detailAmt * (0.45 + 0.75 * steppedHill);
          surf = mix(meadowFloor, pathDirt, shoulderMask);

          // Damp wet eroded riverbank band with subtle dark wet pebbles & moon-glint rim.
          float nearRiver = 1.0 - smoothstep(140.0, 240.0, riverByte);
          float wetBand = (1.0 - smoothstep(0.0, 0.38, elev)) * step(-0.04, elev) * nearRiver;
          float bankPebble = step(0.70, gHash(floor(gameplayPos * 6.0)));
          vec3 wetBankCol = vec3(0.0034, 0.0052, 0.0062) * (0.78 + 0.55 * bankPebble);
          wetBankCol += uOverallLightColor * bankPebble * hillLight * 0.009;
          surf = mix(surf, wetBankCol, wetBand * 0.84);

          // Cold blight corruption veins along blighted zones (0 on sunlit levels).
          float blightVein = smoothstep(0.48, 0.72, midMoss) * blightVal;
          surf = mix(surf, vec3(0.010, 0.036, 0.022), clamp(blightVal * 0.34 + blightVein * 0.24, 0.0, 0.58));
        } else {
          // Flat levels (Tutorial & Level 3 wheatfield): stylized soil dither + weathered flagstones.
          float trailMask = smoothstep(0.36, 0.90, pathVal);
          float bankEdge = 1.0 - smoothstep(0.0, 1.35, edgeDist);
          vec3 baseEarth = mix(
            max(vec3(0.0036, 0.0065, 0.0072), uGroundColor * 0.72),
            max(vec3(0.042, 0.036, 0.030), uGroundColor * 0.14),
            warmScene
          );
          baseEarth *= mix(0.86, 1.16, macroSoil * 0.6 + stippleCell * 0.4);
          vec3 mortarEarth = mix(uPathColor * 0.56, uPathColor * 0.64, warmScene);
          vec3 stoneEarth = mix(uPathColor * 0.92, uPathColor * 1.12, warmScene) * flagInfo.y;
          vec3 trailEarth = mix(mortarEarth, stoneEarth, flagInfo.x * 0.72);
          vec3 bankEarth = mix(baseEarth * 1.32, trailEarth * 0.82, 0.50);

          surf = mix(baseEarth, trailEarth, trailMask * 0.82);
          surf = mix(surf, bankEarth, bankEdge * 0.72);
          surf = mix(surf, vec3(0.010, 0.034, 0.020), blightVal * 0.38);
        }

        diffuseColor.rgb = surf * uBaseTint;`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `// Subtle non-shadowing player aura lifts shadowed floor gently around player boots
        // while keeping directional cast shadows deep enough to black-crush cleanly.
        float distP = length(vGPos.xz - uPlayerPos.xz);
        float pLift = 1.0 - smoothstep(0.45, max(1.4, uPlayerAuraRadius), distP);
        pLift *= pLift;
        float warmLift = smoothstep(0.05, 0.35, uAmbientTintColor.r - uAmbientTintColor.b);
        vec3 liftTint = mix(vec3(1.0), uOverallLightColor, 0.55);
        outgoingLight += diffuseColor.rgb * liftTint * (mix(0.045, 0.14, warmLift) + pLift * (0.58 * uLocalShadowLift + 0.24 * uPlayerAuraIntensity));
        #include <opaque_fragment>`,
      );
    };

    const size = areaSize ?? terrain.worldSize;
    const segments = terrain.hasElevation ? (size > 200 ? 224 : 128) : 1;
    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    if (terrain.hasElevation) {
      // PlaneGeometry lies in local XY; after rotation.x = -PI/2, local (px, py, pz)
      // becomes world (px, pz, -py), so local (px, py) matches gameplay (x, y) directly.
      const pos = geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const ly = pos.getY(i);
        pos.setZ(i, terrain.getHeightAt(lx, ly));
      }
      pos.needsUpdate = true;
      geometry.computeVertexNormals();
    }

    this.object3D = new THREE.Mesh(geometry, this.material);
    this.object3D.rotation.x = -Math.PI / 2;
    this.object3D.position.y = 0;
    this.object3D.receiveShadow = true;
  }

  public update(ctx: FrameContext): void {
    const py = this.terrain.getHeightAt(ctx.playerPos.x, ctx.playerPos.y);
    this.uniforms.uPlayerPos.value.set(ctx.playerPos.x, py, -ctx.playerPos.y);
  }

  /** Warm dry-earth multiplier tint for the arena (white = no change). */
  public setBaseTint(color: THREE.Color): void {
    this.uniforms.uBaseTint.value.copy(color);
  }

  /** Palette Ground channel: drives the micro-ASCII soil base colour. */
  public setGroundColor(color: THREE.Color): void {
    this.uniforms.uGroundColor.value.copy(color);
  }

  /** Palette Road / Path Dirt channel: tints the frayed earth trail live. */
  public setPathColor(color: THREE.Color): void {
    this.uniforms.uPathColor.value.copy(color);
  }

  /** Palette Rock / Cliff channel: tints triplanar striated cliff faces live. */
  public setRockColor(color: THREE.Color): void {
    this.uniforms.uRockColor.value.copy(color);
  }

  /** Palette Ruins / Structure channel: blends into sheer rock crevice shading live. */
  public setStructureColor(color: THREE.Color): void {
    this.uniforms.uStructureColor.value.copy(color);
  }

  /** Live-update overall directional & ambient light tints from the active theme/palette. */
  public setLightingColors(overall: THREE.Color, ambient: THREE.Color): void {
    this.uniforms.uOverallLightColor.value.copy(overall);
    this.uniforms.uAmbientTintColor.value.copy(ambient);
  }

  /** Update the key light direction used by hill shading. */
  public setKeyLightDir(dir: THREE.Vector3): void {
    this.uniforms.uKeyLightDir.value.copy(dir).normalize();
  }

  public setConfig(config: Readonly<V2RenderConfig>): void {
    this.uniforms.uGroundDetail.value = config.groundDetail;
    this.uniforms.uKeyLightIntensity.value = config.keyLightIntensity;
    this.uniforms.uPlayerAuraRadius.value = config.playerAuraRadius;
    this.uniforms.uPlayerAuraIntensity.value = config.playerAuraIntensity;
    this.uniforms.uLocalShadowLift.value = config.localShadowLift;
  }

  public dispose(): void {
    this.object3D.geometry.dispose();
    this.material.dispose();
  }
}
