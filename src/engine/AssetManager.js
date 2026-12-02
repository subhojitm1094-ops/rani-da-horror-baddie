import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * Loads optimized GLB assets with strict 2GB-RAM material tuning,
 * timeout protection, and grounded procedural fallbacks.
 */
export class AssetManager {
  constructor() {
    this.loader = new GLTFLoader();
    this.cache = new Map();
    this.disposables = [];
  }

  /**
   * Load a GLB template once and cache it, or return a procedural fallback.
   */
  async loadModel(key, url, { targetHeight = null, targetWidth = null, timeoutMs = 12000, fallbackFn } = {}) {
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }

    let gltf = null;
    try {
      gltf = await this._loadWithTimeout(url, timeoutMs);
    } catch (err) {
      console.warn(`[AssetManager] Using fallback for ${key}:`, err?.message || err);
    }

    let sceneGroup;
    let animations = [];

    if (gltf && gltf.scene) {
      this._tuneForMobile(gltf.scene);
      sceneGroup = this._normalizeScaleAndGround(gltf.scene, targetHeight, targetWidth);
      animations = gltf.animations || [];
    } else {
      sceneGroup = fallbackFn ? fallbackFn() : this._defaultBoxFallback(0x556655, 1);
    }

    this._trackDisposables(sceneGroup);
    let hasSkin = false;
    sceneGroup.traverse((o) => {
      if (o.isSkinnedMesh) hasSkin = true;
    });
    const entry = { scene: sceneGroup, animations, isFallback: !gltf, hasSkin };
    this.cache.set(key, entry);
    return entry;
  }

  _loadWithTimeout(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`Timeout loading ${url}`));
        }
      }, timeoutMs);

      this.loader.load(
        url,
        (gltf) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(gltf);
          }
        },
        undefined,
        (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        }
      );
    });
  }

  /**
   * Prevent expensive double-pass transmission shaders and ensure frustum culling.
   */
  _tuneForMobile(root) {
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.frustumCulled = true;
      obj.castShadow = false;
      obj.receiveShadow = false;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const replaced = mats.map((m) => {
        if (!m) return m;
        // KHR_materials_transmission triggers an extra scene render pass per frame in Three.js!
        if (m.isMeshPhysicalMaterial && (m.transmission > 0 || m.clearcoat > 0)) {
          const std = new THREE.MeshStandardMaterial({
            color: m.color ? m.color.clone() : new THREE.Color(0x99aabb),
            map: m.map || null,
            normalMap: m.normalMap || null,
            roughness: Math.max(0.35, m.roughness ?? 0.6),
            metalness: m.metalness ?? 0.1,
            transparent: m.transmission > 0.2 ? true : m.transparent,
            opacity: m.transmission > 0.2 ? 0.55 : m.opacity,
            side: m.side,
          });
          m.dispose();
          return std;
        }
        return m;
      });
      obj.material = Array.isArray(obj.material) ? replaced : replaced[0];
    });
  }

  _normalizeScaleAndGround(root, targetHeight, targetWidth) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    box.getSize(size);

    let scale = 1;
    if (targetHeight && size.y > 0.0001) {
      scale = targetHeight / size.y;
    } else if (targetWidth && Math.max(size.x, size.z) > 0.0001) {
      scale = targetWidth / Math.max(size.x, size.z);
    }

    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(root);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    // Center X/Z around local origin and snap bottom to y=0 inside a clean wrapper pivot
    root.position.x -= scaledCenter.x;
    root.position.z -= scaledCenter.z;
    root.position.y -= scaledBox.min.y;

    const wrapper = new THREE.Group();
    wrapper.add(root);
    wrapper.updateMatrixWorld(true);
    return wrapper;
  }

  cloneTemplate(entry) {
    return entry.hasSkin ? cloneSkinned(entry.scene) : entry.scene.clone(true);
  }

  _trackDisposables(root) {
    root.traverse((obj) => {
      if (obj.geometry) this.disposables.push(obj.geometry);
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (!m) return;
          this.disposables.push(m);
          for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
            if (m[key]) this.disposables.push(m[key]);
          }
        });
      }
    });
  }

  _defaultBoxFallback(color, height) {
    const geo = new THREE.BoxGeometry(height * 0.6, height, height * 0.6);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = height * 0.5;
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  }

  // --- Procedural Fallbacks ---

  createTreeFallback(isPalm = false) {
    const g = new THREE.Group();
    const trunkMat = new THREE.MeshStandardMaterial({
      color: isPalm ? 0x5c4632 : 0xd6d2c8,
      roughness: 0.9,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      color: isPalm ? 0x265c29 : 0x2c5223,
      roughness: 0.85,
    });

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, isPalm ? 6.5 : 7.5, 7), trunkMat);
    trunk.position.y = isPalm ? 3.25 : 3.75;
    g.add(trunk);

    if (isPalm) {
      for (let i = 0; i < 6; i++) {
        const frond = new THREE.Mesh(new THREE.ConeGeometry(0.65, 3.0, 4), leafMat);
        const angle = (i / 6) * Math.PI * 2;
        frond.position.set(Math.cos(angle) * 1.1, 6.2, Math.sin(angle) * 1.1);
        frond.rotation.z = -Math.cos(angle) * 1.15;
        frond.rotation.x = Math.sin(angle) * 1.15;
        g.add(frond);
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.9 - i * 0.35, 0), leafMat);
        crown.position.set((i - 1) * 0.4, 6.2 + i * 1.1, (i % 2) * 0.3);
        g.add(crown);
      }
    }
    return g;
  }

  createBonfireFallback() {
    const g = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x4b4e53, roughness: 0.95 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), stoneMat);
      stone.position.set(Math.cos(a) * 0.72, 0.14, Math.sin(a) * 0.72);
      g.add(stone);
    }
    const logMat = new THREE.MeshStandardMaterial({ color: 0x4a2e19, roughness: 0.9 });
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 1.15, 6), logMat);
      log.position.y = 0.22;
      log.rotation.z = 1.15;
      log.rotation.y = (i / 4) * Math.PI;
      g.add(log);
    }
    return g;
  }

  createTentFallback() {
    const g = new THREE.Group();
    const canvasMat = new THREE.MeshStandardMaterial({ color: 0x3b4a33, roughness: 0.9, side: THREE.DoubleSide });
    const tent = new THREE.Mesh(new THREE.ConeGeometry(2.4, 2.3, 4), canvasMat);
    tent.rotation.y = Math.PI / 4;
    tent.position.y = 1.15;
    g.add(tent);
    return g;
  }

  createMedkitFallback() {
    const g = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.36, 0.42),
      new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.5 })
    );
    box.position.y = 0.18;
    const cross1 = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.08, 0.44),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 })
    );
    cross1.position.y = 0.18;
    const cross2 = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.24, 0.44),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 })
    );
    cross2.position.y = 0.18;
    g.add(box, cross1, cross2);
    return g;
  }

  createWoodBundle() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.92 });
    const offsets = [
      [0, 0.08, 0],
      [0.14, 0.08, 0.04],
      [-0.14, 0.08, -0.04],
      [0, 0.2, 0.02],
    ];
    for (const [x, y, z] of offsets) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.85, 6), mat);
      log.rotation.z = Math.PI / 2;
      log.position.set(x, y, z);
      g.add(log);
    }
    return g;
  }

  createMushroom() {
    const g = new THREE.Group();
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.07, 0.2, 6),
      new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.8 })
    );
    stem.position.y = 0.1;
    const cap = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.16, 8),
      new THREE.MeshStandardMaterial({
        color: 0xd97706,
        emissive: 0x552200,
        emissiveIntensity: 0.45,
        roughness: 0.6,
      })
    );
    cap.position.y = 0.24;
    g.add(stem, cap);
    return g;
  }

  createRaniFallback() {
    const g = new THREE.Group();
    const sareeMat = new THREE.MeshStandardMaterial({ color: 0x6b0b16, roughness: 0.78 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d7b74, roughness: 0.7 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x0b0a0d, roughness: 0.95 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x110002, emissive: 0xdc2626, emissiveIntensity: 1.4 });

    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.05, 8), sareeMat);
    skirt.position.y = 0.54;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.55, 7), sareeMat);
    torso.position.y = 1.25;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), skinMat);
    head.position.y = 1.68;
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), hairMat);
    hair.position.set(0, 1.71, -0.04);
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), eyeMat);
    eyeL.position.set(-0.06, 1.69, 0.14);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.06;

    g.add(skirt, torso, head, hair, eyeL, eyeR);
    return g;
  }

  disposeAll() {
    for (const item of this.disposables) {
      item.dispose?.();
    }
    this.disposables.length = 0;
    this.cache.clear();
  }
}
