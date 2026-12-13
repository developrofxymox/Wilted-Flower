import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import { applyV2SurfacePatch, untrackV2Materials } from './ProceduralNormals';

/**
 * Pre-allocated pre-boss Ember Brazier checkpoint prop (`IRenderLayer`, zero per-frame allocations).
 * Placed outside the south threshold of every boss arena; auto-kindles when approached (`<= 4.0u`)
 * or interacted with (`[E]`), igniting a warm amber flame core safely clamped `<= 1.05` luminance.
 */
export class EmberBrazier implements IRenderLayer {
  public readonly object3D = new THREE.Group();
  public readonly worldX: number;
  public readonly worldZ: number;

  private lit = false;
  private igniteLerp = 0;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly coalMat: THREE.MeshStandardMaterial;
  private readonly outerFlame: THREE.Mesh;
  private readonly outerFlameMat: THREE.MeshBasicMaterial;
  private readonly innerFlame: THREE.Mesh;
  private readonly innerFlameMat: THREE.MeshBasicMaterial;
  private readonly groundRing: THREE.Mesh;
  private readonly groundRingMat: THREE.MeshBasicMaterial;
  private readonly emberLight: THREE.PointLight;

  constructor(x: number, z: number, groundY: number) {
    this.worldX = x;
    this.worldZ = z;

    this.object3D.name = 'ember_brazier_checkpoint';
    this.object3D.position.set(x, groundY, -z);

    // 1. Weathered carved stone plinth + pedestal column.
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x3b3d44,
      roughness: 0.92,
      metalness: 0.06,
    });
    applyV2SurfacePatch(stoneMat, { normalKind: 'stone', normalScale: 1.4 });
    this.materials.push(stoneMat);

    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x22252b,
      roughness: 0.58,
      metalness: 0.72,
    });
    applyV2SurfacePatch(ironMat, { normalKind: 'stone', normalScale: 0.9 });
    this.materials.push(ironMat);

    const plinthGeo = new THREE.CylinderGeometry(0.62, 0.78, 0.26, 8);
    this.geometries.push(plinthGeo);
    const plinth = new THREE.Mesh(plinthGeo, stoneMat);
    plinth.position.y = 0.13;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    this.object3D.add(plinth);

    const shaftGeo = new THREE.CylinderGeometry(0.28, 0.42, 0.78, 8);
    this.geometries.push(shaftGeo);
    const shaft = new THREE.Mesh(shaftGeo, stoneMat);
    shaft.position.y = 0.64;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    this.object3D.add(shaft);

    // 2. Flared wrought-iron fire bowl + 4 corner ribs.
    const bowlGeo = new THREE.CylinderGeometry(0.60, 0.34, 0.34, 8);
    this.geometries.push(bowlGeo);
    const bowl = new THREE.Mesh(bowlGeo, ironMat);
    bowl.position.y = 1.16;
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    this.object3D.add(bowl);

    const rimGeo = new THREE.TorusGeometry(0.58, 0.055, 6, 8);
    rimGeo.rotateX(Math.PI * 0.5);
    this.geometries.push(rimGeo);
    const rim = new THREE.Mesh(rimGeo, ironMat);
    rim.position.y = 1.32;
    this.object3D.add(rim);

    // 3. Charred coal bed (dormant smolder when unlit, glowing amber when kindled).
    const coalGeo = new THREE.CylinderGeometry(0.50, 0.32, 0.14, 8);
    this.geometries.push(coalGeo);
    this.coalMat = new THREE.MeshStandardMaterial({
      color: 0x261812,
      emissive: new THREE.Color(0x8a3e1a),
      emissiveIntensity: 0.34,
      roughness: 0.95,
      metalness: 0.05,
    });
    this.materials.push(this.coalMat);
    const coal = new THREE.Mesh(coalGeo, this.coalMat);
    coal.position.y = 1.30;
    this.object3D.add(coal);

    // 4. Pre-allocated warm amber flame core + inner ember spire (clamped <= 1.04 luma).
    // Keep opacity < 0.85 so AsciiPostProcess always renders flames through translucent VFX path.
    const outerGeo = new THREE.OctahedronGeometry(0.36, 1);
    outerGeo.scale(0.85, 1.65, 0.85);
    this.geometries.push(outerGeo);
    this.outerFlameMat = new THREE.MeshBasicMaterial({
      color: 0xffa638,
      transparent: true,
      opacity: 0.80,
      depthWrite: false,
      toneMapped: false,
    });
    this.materials.push(this.outerFlameMat);
    this.outerFlame = new THREE.Mesh(outerGeo, this.outerFlameMat);
    this.outerFlame.position.y = 1.68;
    this.outerFlame.visible = false;
    this.outerFlame.userData.isEmissive = true;
    this.outerFlame.userData.skipDepthPrepass = true;
    this.object3D.add(this.outerFlame);

    const innerGeo = new THREE.OctahedronGeometry(0.22, 0);
    innerGeo.scale(0.75, 1.85, 0.75);
    this.geometries.push(innerGeo);
    this.innerFlameMat = new THREE.MeshBasicMaterial({
      color: 0xffcf6e,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      toneMapped: false,
    });
    this.materials.push(this.innerFlameMat);
    this.innerFlame = new THREE.Mesh(innerGeo, this.innerFlameMat);
    this.innerFlame.position.y = 1.62;
    this.innerFlame.visible = false;
    this.innerFlame.userData.isEmissive = true;
    this.innerFlame.userData.skipDepthPrepass = true;
    this.object3D.add(this.innerFlame);

    // 5. Subtle grounding ember halo ring on the earth around the plinth.
    const ringGeo = new THREE.RingGeometry(0.82, 1.02, 24);
    ringGeo.rotateX(-Math.PI * 0.5);
    this.geometries.push(ringGeo);
    this.groundRingMat = new THREE.MeshBasicMaterial({
      color: 0x9e5628,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.materials.push(this.groundRingMat);
    this.groundRing = new THREE.Mesh(ringGeo, this.groundRingMat);
    this.groundRing.position.y = 0.06;
    this.groundRing.userData.isEmissive = true;
    this.groundRing.userData.skipDepthPrepass = true;
    this.object3D.add(this.groundRing);

    // 6. Warm amber point light (off while dormant, ignites smoothly when kindled).
    this.emberLight = new THREE.PointLight(0xffa642, 0, 8.2, 1.7);
    this.emberLight.position.set(0, 1.85, 0);
    this.object3D.add(this.emberLight);
  }

  public get isLit(): boolean {
    return this.lit;
  }

  public setLit(lit: boolean): void {
    this.lit = lit;
    if (lit) {
      this.outerFlame.visible = true;
      this.innerFlame.visible = true;
    } else {
      this.igniteLerp = 0;
      this.outerFlame.visible = false;
      this.innerFlame.visible = false;
      this.emberLight.intensity = 0;
      this.coalMat.emissive.setRGB(0.54, 0.24, 0.10);
      this.coalMat.emissiveIntensity = 0.34;
      this.groundRingMat.color.setHex(0x9e5628);
      this.groundRingMat.opacity = 0.24;
    }
  }

  public update(ctx: FrameContext): void {
    const dt = ctx.dt > 0 ? Math.min(ctx.dt, 0.05) : 1 / 60;
    const t = ctx.elapsed;

    if (this.lit) {
      this.igniteLerp = Math.min(1, this.igniteLerp + dt * 4.5);
      const flickA = Math.sin(t * 9.5) * 0.08 + Math.sin(t * 17.3) * 0.05;
      const flickB = Math.cos(t * 12.2) * 0.09 + Math.sin(t * 21.1) * 0.04;
      const s = this.igniteLerp;

      this.outerFlame.visible = true;
      this.outerFlame.scale.set(
        s * (0.94 + flickA),
        s * (0.96 + flickB * 1.4),
        s * (0.94 - flickA * 0.8),
      );
      this.outerFlame.rotation.y = t * 1.45;
      this.outerFlame.position.y = 1.62 + s * 0.08 + flickB * 0.06;
      this.outerFlameMat.opacity = (0.72 + flickA * 0.5) * s;

      this.innerFlame.visible = true;
      this.innerFlame.scale.set(
        s * (0.92 - flickB * 0.8),
        s * (0.98 + flickA * 1.5),
        s * (0.92 + flickB * 0.8),
      );
      this.innerFlame.rotation.y = -t * 2.1;
      this.innerFlame.position.y = 1.58 + s * 0.07 + flickA * 0.05;
      this.innerFlameMat.opacity = (0.78 + flickB * 0.4) * s;

      // Clamped safely <= 1.04 luminance so there are no optical white bloom fireflies.
      this.coalMat.emissive.setRGB(1.0, 0.56 + flickA * 0.4, 0.16);
      this.coalMat.emissiveIntensity = Math.min(1.02, 0.88 + flickA * 0.6);

      this.groundRingMat.color.setHex(0xffae42);
      this.groundRingMat.opacity = (0.34 + 0.12 * Math.sin(t * 4.2)) * s;
      const ringScale = 1.0 + 0.06 * Math.sin(t * 3.8);
      this.groundRing.scale.set(ringScale, 1, ringScale);

      this.emberLight.intensity = (2.15 + flickA * 1.1) * s;
    } else {
      // Faint dormant smolder pulse so players spot the unlit brazier outside the boss gate.
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.8);
      this.coalMat.emissive.setRGB(0.58, 0.24, 0.09);
      this.coalMat.emissiveIntensity = 0.24 + pulse * 0.20;
      this.groundRingMat.opacity = 0.14 + pulse * 0.12;
      this.emberLight.intensity = 0;
    }
  }

  public dispose(): void {
    untrackV2Materials(this.object3D);
    for (let i = 0; i < this.geometries.length; i++) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i].dispose();
    }
    this.object3D.clear();
  }
}
