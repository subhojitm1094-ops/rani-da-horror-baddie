import * as THREE from 'three';

/**
 * Deterministic terrain heightfield:
 * - Flat camp clearing within r <= 12m (y = 0)
 * - Rolling jungle hills between 12m and 88m
 * - Rising mountain rim beyond 88m
 */
export function getTerrainHeight(x, z) {
  const r = Math.hypot(x, z);
  if (r <= 11) return 0;

  const blend = Math.min(1, (r - 11) / 14);
  const hills =
    Math.sin(x * 0.055) * Math.cos(z * 0.055) * 2.1 +
    Math.sin(x * 0.12 + z * 0.09) * 0.85;

  const rim = r > 86 ? Math.pow((r - 86) * 0.22, 1.45) : 0;
  return hills * blend + rim;
}

function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export class WorldBuilder {
  constructor(scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.colliders = []; // { x, z, radius }
    this.lootItems = [];
    this.bats = [];
    this.batMixers = [];

    this.bonfireGroup = null;
    this.bonfireLight = null;
    this.flames = [];
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);
  }

  async build(onProgress) {
    const rand = seededRandom(7731);

    onProgress?.('Building mountain & jungle terrain...');
    this._buildProceduralGround();

    // Load all 3D models concurrently with safe fallbacks
    onProgress?.('Loading 3D world & survival props...');
    const [
      landscapeEntry,
      birchEntry,
      palmEntry,
      bonfireEntry,
      tentEntry,
      medkitEntry,
      fuelEntry,
      flashlightEntry,
      bottleEntry,
      batEntry,
    ] = await Promise.all([
      this.assets.loadModel('landscape', './assets/models/landscape.glb', {
        targetWidth: 260,
        timeoutMs: 30000,
        fallbackFn: () => new THREE.Group(),
      }),
      this.assets.loadModel('birch_tree', './assets/models/birch_tree.glb', {
        targetHeight: 9.2,
        timeoutMs: 30000,
        fallbackFn: () => this.assets.createTreeFallback(false),
      }),
      this.assets.loadModel('palm_tree', './assets/models/tropical_palm_tree.glb', {
        targetHeight: 8.2,
        fallbackFn: () => this.assets.createTreeFallback(true),
      }),
      this.assets.loadModel('bonfire', './assets/models/bonfire.glb', {
        targetHeight: 0.95,
        fallbackFn: () => this.assets.createBonfireFallback(),
      }),
      this.assets.loadModel('tent', './assets/models/tent_military.glb', {
        targetHeight: 2.6,
        fallbackFn: () => this.assets.createTentFallback(),
      }),
      this.assets.loadModel('medkit', './assets/models/medkit.glb', {
        targetHeight: 0.36,
        fallbackFn: () => this.assets.createMedkitFallback(),
      }),
      this.assets.loadModel('fuel', './assets/models/fuel_canister.glb', {
        targetHeight: 0.56,
        fallbackFn: () => this.assets._defaultBoxFallback(0x991b1b, 0.55),
      }),
      this.assets.loadModel('flashlight', './assets/models/flashlight.glb', {
        targetHeight: 0.16,
        fallbackFn: () => this.assets._defaultBoxFallback(0x334155, 0.18),
      }),
      this.assets.loadModel('waterbottle', './assets/models/waterbottle.glb', {
        targetHeight: 0.36,
        fallbackFn: () => this.assets._defaultBoxFallback(0x0284c7, 0.36),
      }),
      this.assets.loadModel('bat', './assets/models/bat_attack.glb', {
        targetWidth: 1.1,
        fallbackFn: () => this.assets._defaultBoxFallback(0x1f2937, 0.35),
      }),
    ]);

    // Place landscape mountain backdrop if loaded, aligned below camp clearing (0,0)
    if (!landscapeEntry.isFallback) {
      const land = this.assets.cloneTemplate(landscapeEntry);
      land.updateMatrixWorld(true);
      const rc = new THREE.Raycaster(new THREE.Vector3(0, 200, 0), new THREE.Vector3(0, -1, 0));
      const hits = rc.intersectObject(land, true);
      const centerSurfaceY = hits.length > 0 ? hits[0].point.y : 1.8;
      land.position.set(0, -centerSurfaceY - 0.35, 0);
      this.worldGroup.add(land);
    }

    // Camp Bonfire at (0, 0, 0)
    this._buildBonfire(bonfireEntry);

    // Military Tent at camp clearing
    const tent = this.assets.cloneTemplate(tentEntry);
    tent.position.set(-6.8, getTerrainHeight(-6.8, -5.2), -5.2);
    tent.rotation.y = 0.72;
    this.worldGroup.add(tent);
    this.colliders.push({ x: -6.8, z: -5.2, radius: 2.1 });

    // Camp Flashlight pickup right by the tent entrance
    const campTorch = this.assets.cloneTemplate(flashlightEntry);
    this._addLootItem('flashlight', 'FLASHLIGHT', campTorch, -4.4, -3.4);

    // Camp starter Fuel Canister
    const campFuel = this.assets.cloneTemplate(fuelEntry);
    this._addLootItem('fuel', 'FUEL CANISTER', campFuel, -4.9, -6.2);

    // Scatter Birch & Palm trees outside camp clearing (13m - 88m)
    const treeCount = 44;
    for (let i = 0; i < treeCount; i++) {
      const angle = rand() * Math.PI * 2;
      const dist = 14 + rand() * 72;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      // Avoid overlapping tent
      if (Math.hypot(x + 6.8, z + 5.2) < 4.5) continue;

      const isPalm = i % 2 === 1;
      const tree = this.assets.cloneTemplate(isPalm ? palmEntry : birchEntry);
      const y = getTerrainHeight(x, z);
      const scaleJitter = 0.86 + rand() * 0.36;
      tree.position.set(x, y - 0.12, z);
      tree.rotation.y = rand() * Math.PI * 2;
      tree.scale.multiplyScalar(scaleJitter);
      this.worldGroup.add(tree);

      this.colliders.push({ x, z, radius: 0.6 });
    }

    // Scatter world survival loot
    this._scatterLoot(rand, { medkitEntry, fuelEntry, bottleEntry });

    // Animated night bats circling above clearing
    this._buildBats(batEntry);
  }

  _buildProceduralGround() {
    const size = 230;
    const segs = 128;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = getTerrainHeight(x, z);
      pos.setY(i, y);

      const r = Math.hypot(x, z);
      if (r < 9.5) {
        // Camp dirt clearing
        c.setRGB(0.24, 0.19, 0.13);
      } else if (r > 86) {
        // Rocky mountain rim
        c.setRGB(0.18, 0.19, 0.2);
      } else {
        // Rich mossy jungle floor
        const n = 0.04 * Math.sin(x * 0.25) * Math.cos(z * 0.25);
        c.setRGB(0.11 + n, 0.21 + n, 0.09);
      }
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    ground.frustumCulled = false;
    this.worldGroup.add(ground);
  }

  _buildBonfire(bonfireEntry) {
    this.bonfireGroup = this.assets.cloneTemplate(bonfireEntry);
    this.bonfireGroup.position.set(0, 0, 0);
    this.worldGroup.add(this.bonfireGroup);
    this.colliders.push({ x: 0, z: 0, radius: 0.95 });

    // Lightweight animated flames
    const flameGeo = new THREE.ConeGeometry(0.22, 0.85, 5);
    const flameMat1 = new THREE.MeshBasicMaterial({ color: 0xff6a00, transparent: true, opacity: 0.88 });
    const flameMat2 = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9 });

    for (let i = 0; i < 3; i++) {
      const f = new THREE.Mesh(flameGeo, i === 1 ? flameMat2 : flameMat1);
      f.position.set((i - 1) * 0.14, 0.45, (i % 2 === 0 ? 0.08 : -0.08));
      this.bonfireGroup.add(f);
      this.flames.push(f);
    }

    this.bonfireLight = new THREE.PointLight(0xff7b29, 3.6, 28, 1.4);
    this.bonfireLight.position.set(0, 1.35, 0);
    this.bonfireLight.castShadow = true;
    this.bonfireLight.shadow.mapSize.set(512, 512);
    this.bonfireLight.shadow.bias = -0.002;
    this.worldGroup.add(this.bonfireLight);
  }

  _scatterLoot(rand, { medkitEntry, fuelEntry, bottleEntry }) {
    const placeRing = (count, minR, maxR, fn) => {
      for (let i = 0; i < count; i++) {
        const a = rand() * Math.PI * 2;
        const r = minR + rand() * (maxR - minR);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        fn(x, z);
      }
    };

    // Wood bundles (14)
    placeRing(14, 12, 78, (x, z) => {
      const mesh = this.assets.createWoodBundle();
      mesh.rotation.y = rand() * Math.PI * 2;
      this._addLootItem('wood', 'WOOD', mesh, x, z);
    });

    // Mushrooms (12)
    placeRing(12, 13, 76, (x, z) => {
      const mesh = this.assets.createMushroom();
      this._addLootItem('mushroom', 'MUSHROOM', mesh, x, z);
    });

    // Medkits (6)
    placeRing(6, 22, 80, (x, z) => {
      const mesh = this.assets.cloneTemplate(medkitEntry);
      mesh.rotation.y = rand() * Math.PI * 2;
      this._addLootItem('medkit', 'MEDKIT', mesh, x, z);
    });

    // Water bottles (6)
    placeRing(6, 18, 74, (x, z) => {
      const mesh = this.assets.cloneTemplate(bottleEntry);
      mesh.rotation.y = rand() * Math.PI * 2;
      this._addLootItem('water', 'WATER', mesh, x, z);
    });

    // Extra fuel canisters deep in jungle (3)
    placeRing(3, 35, 82, (x, z) => {
      const mesh = this.assets.cloneTemplate(fuelEntry);
      mesh.rotation.y = rand() * Math.PI * 2;
      this._addLootItem('fuel', 'FUEL CANISTER', mesh, x, z);
    });
  }

  _addLootItem(type, label, mesh, x, z) {
    const y = getTerrainHeight(x, z);
    mesh.position.set(x, y + 0.04, z);
    this.worldGroup.add(mesh);
    this.lootItems.push({
      type,
      label,
      mesh,
      x,
      y,
      z,
      collected: false,
      collectedDay: 0,
    });
  }

  _buildBats(batEntry) {
    for (let i = 0; i < 2; i++) {
      const bat = this.assets.cloneTemplate(batEntry);
      bat.position.set(i === 0 ? 12 : -14, 8.5 + i * 1.8, i === 0 ? -10 : 12);
      this.worldGroup.add(bat);
      this.bats.push({ mesh: bat, angle: i * Math.PI, radius: 14 + i * 6, height: 8.5 + i * 2 });

      if (batEntry.animations && batEntry.animations.length > 0) {
        const mixer = new THREE.AnimationMixer(bat);
        mixer.clipAction(batEntry.animations[0]).play();
        this.batMixers.push(mixer);
      }
    }
  }

  respawnLootForNewDay(currentDay) {
    for (const item of this.lootItems) {
      if (item.collected && item.type !== 'flashlight' && currentDay - item.collectedDay >= 1) {
        item.collected = false;
        item.mesh.visible = true;
      }
    }
  }

  update(dt, nowSec, bonfireFuel, isNight) {
    // Bonfire flicker without allocations
    const fuelNorm = Math.max(0, Math.min(1, bonfireFuel / 100));
    const flicker = 0.88 + Math.sin(nowSec * 14.3) * 0.08 + Math.cos(nowSec * 23.1) * 0.05;
    if (this.bonfireLight) {
      this.bonfireLight.intensity = fuelNorm > 0.02 ? (1.2 + fuelNorm * 4.4) * flicker : 0;
      this.bonfireLight.distance = 8 + fuelNorm * 26;
    }
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      if (fuelNorm <= 0.02) {
        f.visible = false;
      } else {
        f.visible = true;
        const s = (0.35 + fuelNorm * 0.95) * (0.9 + 0.14 * Math.sin(nowSec * 12 + i * 2));
        f.scale.set(0.75 + fuelNorm * 0.4, s, 0.75 + fuelNorm * 0.4);
      }
    }

    // Subtle idle rotation on uncollected pickups so they're readable in jungle grass
    for (let i = 0; i < this.lootItems.length; i++) {
      const item = this.lootItems[i];
      if (!item.collected) {
        item.mesh.rotation.y += dt * 0.9;
      }
    }

    // Night bats circling overhead
    for (let i = 0; i < this.bats.length; i++) {
      const b = this.bats[i];
      b.mesh.visible = isNight;
      if (!isNight) continue;
      b.angle += dt * (0.55 + i * 0.15);
      const nx = Math.cos(b.angle) * b.radius;
      const nz = Math.sin(b.angle) * b.radius;
      b.mesh.position.set(nx, b.height + Math.sin(nowSec * 3 + i) * 0.6, nz);
      b.mesh.rotation.y = -b.angle;
    }
    for (let i = 0; i < this.batMixers.length; i++) {
      if (isNight) this.batMixers[i].update(dt);
    }
  }

  dispose() {
    this.batMixers.forEach((m) => m.stopAllAction());
    this.batMixers.length = 0;
    this.scene.remove(this.worldGroup);
  }
}
