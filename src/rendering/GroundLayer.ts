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
  uGroundDetail: { value: number };
  uKeyLightDir: { value: THREE.Vector3 };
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
    const keyRad = (config.keyLightAngle * Math.PI) / 180;
    const keyDir = new THREE.Vector3(
      Math.sin(keyRad) * 17.5,
      14.5,
      Math.cos(keyRad) * 17.5,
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
      uPathColor: { value: new THREE.Color('#36322c') },
      uGroundDetail: { value: config.groundDetail },
      uKeyLightDir: { value: keyDir },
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

    this.material.customProgramCacheKey = () => 'v22-ground-smooth-floor-elev';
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
      shader.uniforms.uGroundDetail = this.uniforms.uGroundDetail;
      shader.uniforms.uKeyLightDir = this.uniforms.uKeyLightDir;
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
        uniform float uGroundDetail;
        uniform vec3 uKeyLightDir;
        uniform vec3 uOverallLightColor;
        uniform vec3 uAmbientTintColor;
        uniform vec3 uPlayerPos;
        uniform float uPlayerAuraRadius;
        uniform float uPlayerAuraIntensity;
        uniform float uLocalShadowLift;`,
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
        vec3 surf;

        if (uHasElevation > 0.5) {
          // Guided valley rolling hills (Levels 1, 2, 4, 5): drive floor darkness & warmth
          // from uGroundColor so midnight (#020504) -> pre-dawn (#050810) -> morning gold
          // (#0d0d0b) -> blinding noon (#12110e) progress smoothly while keeping grass crisp.
          float elev = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, terrainUv).r);
          vec3 meadowFloor = max(vec3(0.0020, 0.0028, 0.0026), uGroundColor * 1.85);
          // Slope catch across rolling hills & cliff shoulders tinted by active sun/moon light.
          vec3 wN = normalize(vGWorldNormal);
          float hillLight = clamp(dot(wN, normalize(uKeyLightDir)), 0.0, 1.0);
          float crestBoost = smoothstep(0.45, 3.2, elev) * 0.42;
          vec3 lightBias = mix(vec3(1.0), uOverallLightColor, 0.35);
          meadowFloor *= lightBias * (0.84 + hillLight * 0.48 + crestBoost);

          // Frayed dirt path: driven live by uPathColor so Road/Path Dirt tint updates immediately.
          float shoulderMask = smoothstep(0.14, 0.58, pathVal);
          float coreMask = smoothstep(0.54, 0.92, pathVal);
          vec3 pathShoulder = uPathColor * mix(0.36, 0.52, warmScene);
          vec3 pathCore = uPathColor * mix(0.68, 0.96, warmScene);
          vec3 pathDirt = mix(pathShoulder, pathCore, coreMask);
          surf = mix(meadowFloor, pathDirt, shoulderMask);

          // Damp wet eroded riverbank band only near actual rivers (riverByte < 248).
          float nearRiver = 1.0 - smoothstep(140.0, 240.0, riverByte);
          float wetBand = (1.0 - smoothstep(0.0, 0.35, elev)) * step(-0.04, elev) * nearRiver;
          vec3 wetBankCol = vec3(0.0038, 0.0056, 0.0064);
          surf = mix(surf, wetBankCol, wetBand * 0.82);

          // Cold blight corruption tint along blighted zones (0 on sunlit levels).
          surf = mix(surf, vec3(0.010, 0.032, 0.020), blightVal * 0.38);
        } else {
          // Flat levels (Tutorial & Level 3 wheatfield): react live to uGroundColor & uPathColor.
          float trailMask = smoothstep(0.38, 0.92, pathVal);
          float bankEdge = 1.0 - smoothstep(0.0, 1.35, edgeDist);
          vec3 baseEarth = mix(
            max(vec3(0.0026, 0.0065, 0.0052), uGroundColor * 0.55),
            max(vec3(0.042, 0.036, 0.030), uGroundColor * 0.14),
            warmScene
          );
          vec3 trailEarth = mix(uPathColor * 0.52, uPathColor * 0.92, warmScene);
          vec3 bankEarth = mix(baseEarth * 1.35, trailEarth * 0.82, 0.50);

          surf = mix(baseEarth, trailEarth, trailMask * 0.78);
          surf = mix(surf, bankEarth, bankEdge * 0.72);
          surf = mix(surf, vec3(0.010, 0.032, 0.020), blightVal * 0.38);
        }

        diffuseColor.rgb = surf * uBaseTint;`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `// Subtle non-shadowing player aura lifts shadowed floor gently around player boots.
        float distP = length(vGPos.xz - uPlayerPos.xz);
        float pLift = 1.0 - smoothstep(0.45, max(1.4, uPlayerAuraRadius), distP);
        pLift *= pLift;
        float warmLift = smoothstep(0.05, 0.35, uAmbientTintColor.r - uAmbientTintColor.b);
        vec3 liftTint = mix(vec3(1.0), uOverallLightColor, 0.55);
        outgoingLight += diffuseColor.rgb * liftTint * (mix(0.18, 0.42, warmLift) + pLift * (0.75 * uLocalShadowLift + 0.32 * uPlayerAuraIntensity));
        #include <opaque_fragment>`,
      );
    };

    const size = areaSize ?? terrain.worldSize;
    const segments = terrain.hasElevation ? 128 : 1;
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
    this.uniforms.uPlayerAuraRadius.value = config.playerAuraRadius;
    this.uniforms.uPlayerAuraIntensity.value = config.playerAuraIntensity;
    this.uniforms.uLocalShadowLift.value = config.localShadowLift;
  }

  public dispose(): void {
    this.object3D.geometry.dispose();
    this.material.dispose();
  }
}
