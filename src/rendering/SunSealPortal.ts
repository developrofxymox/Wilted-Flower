import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';

/**
 * Glowing Sun Seal Portal seated at `portalPos` slightly north of the boss arena.
 * Remains dormant/hidden while the level's boss lives; activates on boss defeat
 * with concentric ivory-gold rings, rotating sun-sigil geometry, a translucent
 * vertical beam (`skipDepthPrepass = true`), and a soft local glow.
 * Zero per-frame heap allocations in `update()`.
 */
export class SunSealPortal implements IRenderLayer {
  public readonly object3D = new THREE.Group();

  private readonly x: number;
  private readonly z: number;
  private readonly triggerRadius: number;

  private readonly visualGroup = new THREE.Group();
  private readonly outerRing: THREE.Mesh;
  private readonly innerRing: THREE.Mesh;
  private readonly sigilGroup: THREE.Group;
  private readonly beamMesh: THREE.Mesh;
  private readonly light: THREE.PointLight;

  private readonly outerMat: THREE.MeshBasicMaterial;
  private readonly innerMat: THREE.MeshBasicMaterial;
  private readonly sigilMat: THREE.MeshBasicMaterial;
  private readonly beamMat: THREE.MeshBasicMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private active = false;
  private visualEnabled = true;
  private reveal = 0;

  constructor(x: number, z: number, groundY: number, triggerRadius = 2.2) {
    this.x = x;
    this.z = z;
    this.triggerRadius = triggerRadius;

    this.object3D.name = 'sun_seal_portal';
    this.object3D.position.set(x, groundY + 0.08, -z);
    // Keep object3D and PointLight permanently visible (intensity 0 while dormant) so activating
    // the portal on boss defeat NEVER alters scene NUM_POINT_LIGHTS or triggers WebGL shader recompilation!
    this.object3D.visible = true;

    this.visualGroup.name = 'sun_seal_portal_visuals';
    this.visualGroup.visible = false;
    this.object3D.add(this.visualGroup);

    const outerGeo = new THREE.RingGeometry(1.55, 1.92, 32);
    const innerGeo = new THREE.RingGeometry(0.82, 1.04, 24);
    const rayGeo = new THREE.BoxGeometry(0.14, 0.04, 0.85);
    const beamGeo = new THREE.CylinderGeometry(0.92, 1.48, 5.2, 16, 1, true);
    this.geometries.push(outerGeo, innerGeo, rayGeo, beamGeo);

    this.outerMat = new THREE.MeshBasicMaterial({
      color: 0xffebb0,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.innerMat = new THREE.MeshBasicMaterial({
      color: 0xfff8dc,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.sigilMat = new THREE.MeshBasicMaterial({
      color: 0xffd97a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe8a8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

    this.outerRing = new THREE.Mesh(outerGeo, this.outerMat);
    this.outerRing.rotation.x = -Math.PI / 2;
    this.outerRing.userData.isEmissive = true;
    this.visualGroup.add(this.outerRing);

    this.innerRing = new THREE.Mesh(innerGeo, this.innerMat);
    this.innerRing.rotation.x = -Math.PI / 2;
    this.innerRing.position.y = 0.02;
    this.innerRing.userData.isEmissive = true;
    this.visualGroup.add(this.innerRing);

    // 8 radiating sun-seal spokes rotating gently inside the outer ring.
    this.sigilGroup = new THREE.Group();
    this.sigilGroup.position.y = 0.03;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const spoke = new THREE.Mesh(rayGeo, this.sigilMat);
      spoke.position.set(Math.sin(ang) * 1.24, 0, Math.cos(ang) * 1.24);
      spoke.rotation.y = ang;
      spoke.userData.isEmissive = true;
      this.sigilGroup.add(spoke);
    }
    this.visualGroup.add(this.sigilGroup);

    // Subtle vertical light shaft flagged skipDepthPrepass so it never hides characters.
    this.beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
    this.beamMesh.position.y = 2.6;
    this.beamMesh.userData.skipDepthPrepass = true;
    this.beamMesh.userData.isEmissive = true;
    this.visualGroup.add(this.beamMesh);

    this.light = new THREE.PointLight(0xffe4a0, 0, 10, 2);
    this.light.visible = true;
    this.light.castShadow = false;
    this.light.position.set(0, 1.4, 0);
    this.object3D.add(this.light);
  }

  public get isActive(): boolean {
    return this.active;
  }

  public activate(): void {
    if (this.active) return;
    this.active = true;
    this.reveal = 0.01;
    this.visualGroup.visible = this.visualEnabled;
  }

  /** Hide or show portal visuals (e.g. underground dungeon toggle) while keeping PointLight active at intensity 0. */
  public setVisualVisible(visible: boolean): void {
    this.visualEnabled = visible;
    this.visualGroup.visible = visible && this.active;
    if (!visible) {
      this.light.intensity = 0;
    }
  }

  public isPlayerInside(px: number, py: number): boolean {
    if (!this.active || this.reveal < 0.35) return false;
    const dx = px - this.x;
    const dy = py - this.z;
    return dx * dx + dy * dy <= this.triggerRadius * this.triggerRadius;
  }

  public update(ctx: FrameContext): void {
    if (!this.active) return;
    const dt = ctx.dt > 0 ? Math.min(ctx.dt, 0.05) : 1 / 60;
    if (this.reveal < 1) {
      this.reveal = Math.min(1, this.reveal + dt * 1.4);
    }

    const t = ctx.elapsed;
    const pulse = 0.86 + 0.14 * Math.sin(t * 3.1);
    const eased = this.reveal * this.reveal * (3 - 2 * this.reveal);

    this.sigilGroup.rotation.y = t * 0.55;
    this.outerRing.scale.setScalar(0.85 + 0.15 * eased + 0.03 * Math.sin(t * 2.2));
    this.innerRing.scale.setScalar(0.82 + 0.18 * eased + 0.04 * Math.cos(t * 3.4));
    this.beamMesh.rotation.y = -t * 0.32;

    this.outerMat.opacity = 0.86 * eased * pulse;
    this.innerMat.opacity = 0.94 * eased;
    this.sigilMat.opacity = 0.80 * eased * pulse;
    this.beamMat.opacity = 0.16 * eased * pulse;
    this.light.intensity = this.visualEnabled ? 2.4 * eased * pulse : 0;
  }

  public dispose(): void {
    for (let i = 0; i < this.geometries.length; i++) {
      this.geometries[i].dispose();
    }
    this.outerMat.dispose();
    this.innerMat.dispose();
    this.sigilMat.dispose();
    this.beamMat.dispose();
    this.light.dispose();
    this.object3D.clear();
  }
}
