import * as THREE from 'three';
import { AssetManager } from '../engine/AssetManager.js';
import { AudioManager } from '../engine/AudioManager.js';
import { WorldBuilder, getTerrainHeight } from '../world/WorldBuilder.js';
import { RaniAI, RANI_STATES } from '../entities/RaniAI.js';

const EYE_HEIGHT = 1.68;
const WORLD_RADIUS = 92;
const DAY_DURATION_SEC = 115; // 1 full Day + Night cycle

export class SurvivalGame {
  constructor(canvas, ui, qualityMode = 'eco') {
    this.canvas = canvas;
    this.ui = ui;
    this.qualityMode = qualityMode;

    this.running = false;
    this.paused = false;
    this.ended = false;
    this.rafId = 0;
    this.lastFrameTime = 0;

    // Player state
    this.playerPos = new THREE.Vector3(0, EYE_HEIGHT, 4.2);
    this.playerVelY = 0;
    this.isGrounded = true;
    this.yaw = Math.PI; // Facing bonfire & tent
    this.pitch = -0.04;

    this.hp = 100;
    this.stamina = 100;
    this.hunger = 100;
    this.bonfireFuel = 80;

    this.inventory = {
      wood: 1,
      mushroom: 0,
      medkit: 0,
      water: 0,
      fuel: 0,
      hasFlashlight: false,
    };
    this.flashlightOn = false;

    // 7-Day Cycle state (0.0 = Dawn 06:00, 0.55 = Dusk, 0.62..0.98 = Night)
    this.day = 1;
    this.timeOfDay = 0.08;

    // Input state
    this.keys = new Set();
    this.moveInput = { x: 0, y: 0 };
    this.sprintTouch = false;
    this.nearestLoot = null;
    this.nearBonfire = false;

    // Three.js core setup (full native fidelity)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      precision: 'highp',
    });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8bb2c8);
    this.scene.fog = new THREE.FogExp2(0x8bb2c8, 0.01);

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.15, 240);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // Full PBR Lights & Directional Sun/Moon Shadows
    this.hemiLight = new THREE.HemisphereLight(0xcbe8ff, 0x2c3b24, 1.0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.45);
    this.sunLight.position.set(35, 60, 20);
    this.sunLight.castShadow = true;
    const shadowRes = this.qualityMode === 'high' ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 180;
    this.sunLight.shadow.camera.left = -70;
    this.sunLight.shadow.camera.right = 70;
    this.sunLight.shadow.camera.top = 70;
    this.sunLight.shadow.camera.bottom = -70;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    // Player Flashlight (attached to camera)
    this.torchLight = new THREE.SpotLight(0xfff6e0, 0, 42, Math.PI / 5.2, 0.45, 1.3);
    this.torchLight.position.set(0.18, -0.16, -0.2);
    this.torchLight.castShadow = true;
    this.torchLight.shadow.mapSize.set(1024, 1024);
    this.torchLight.shadow.bias = -0.0005;
    this.torchTarget = new THREE.Object3D();
    this.torchTarget.position.set(0, -0.1, -12);
    this.camera.add(this.torchLight);
    this.camera.add(this.torchTarget);
    this.torchLight.target = this.torchTarget;

    // Reusable color & vector instances (zero per-frame allocations)
    this._daySky = new THREE.Color(0x87b3cc);
    this._duskSky = new THREE.Color(0x9e5138);
    this._nightSky = new THREE.Color(0x070a12);
    this._daySun = new THREE.Color(0xfff2d6);
    this._nightMoon = new THREE.Color(0x4b648f);
    this._workColor = new THREE.Color();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();

    this.assets = new AssetManager();
    this.audio = new AudioManager();
    this.world = new WorldBuilder(this.scene, this.assets);
    this.rani = new RaniAI(this.scene, this.assets);

    this._toastTimer = 0;
    this._damageFlashTimer = 0;
    this._shakeTime = 0;
    this._boundListeners = [];
  }

  async init(onStatus) {
    await this.world.build(onStatus);
    onStatus?.('Awakening Rani in the jungle...');
    await this.rani.init();
    this._bindInputs();
    this._updateAtmosphere(0);
    this._updateContextUI();
  }

  async start() {
    await this.audio.unlock();
    this.running = true;
    this.paused = false;
    this.lastFrameTime = performance.now();
    this.showToast('Day 1: Grab the Flashlight by the tent & gather Wood!', 4.2);
    this._loop(this.lastFrameTime);
  }

  setPaused(flag) {
    this.paused = flag;
    if (flag) {
      this.audio.pauseAll();
    } else {
      this.lastFrameTime = performance.now();
      this.audio.resumeActive();
    }
  }

  _loop = (now) => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this._loop);

    const rawDt = (now - this.lastFrameTime) * 0.001;
    this.lastFrameTime = now;
    if (this.paused || this.ended || document.hidden) return;

    const dt = Math.min(rawDt, 0.05);
    const nowSec = now * 0.001;

    this._updateDayNight(dt);
    this._updatePlayer(dt, nowSec);
    this._updateSurvival(dt);

    const isNight = this._isNight();
    this.world.update(dt, nowSec, this.bonfireFuel, isNight);

    const raniDist = this.rani.update(dt, {
      playerPos: this.playerPos,
      day: this.day,
      isNight,
      bonfireFuel: this.bonfireFuel,
      radioOn: this.audio.radioOn,
      audio: this.audio,
      onHitPlayer: (dmg) => this._damagePlayer(dmg),
    });

    this.audio.update({ raniDist, isNight, nowSec });
    this._updateVignetteAndShake(dt, raniDist);
    this._updateProximityTargets();
    this._updateContextUI();

    if (this._toastTimer > 0) {
      this._toastTimer -= dt;
      if (this._toastTimer <= 0) this.ui.toast.classList.add('hidden');
    }

    this.renderer.render(this.scene, this.camera);
  };

  _isNight() {
    return this.timeOfDay >= 0.56;
  }

  _updateDayNight(dt) {
    const prevNight = this._isNight();
    this.timeOfDay += dt / DAY_DURATION_SEC;

    if (this.timeOfDay >= 1.0) {
      this.timeOfDay -= 1.0;
      this.day += 1;
      if (this.day > 7) {
        this._triggerEnd(true, 'SURVIVED ALL 7 NIGHTS!', 'Dawn breaks over the mountain ridge. Rani retreats into the mist—you escaped!');
        return;
      }
      this.world.respawnLootForNewDay(this.day);
      this.showToast(`DAY ${this.day} / 7 — Fresh supplies spawned in the jungle!`, 3.8);
    } else if (!prevNight && this._isNight()) {
      this.showToast(`NIGHT ${this.day} — Keep the bonfire lit! Rani is hunting...`, 4.0);
    }

    this._updateAtmosphere(dt);
  }

  _updateAtmosphere() {
    const t = this.timeOfDay;
    let nightBlend = 0;

    if (t < 0.45) {
      // Bright daytime
      this._workColor.copy(this._daySky);
      this.sunLight.color.copy(this._daySun);
      this.sunLight.intensity = 1.45;
      this.hemiLight.intensity = 1.05;
      this.scene.fog.density = 0.0105;
    } else if (t < 0.58) {
      // Dusk sunset
      const k = (t - 0.45) / 0.13;
      this._workColor.copy(this._daySky).lerp(this._duskSky, k);
      this.sunLight.intensity = 1.45 * (1 - k * 0.7);
      this.hemiLight.intensity = 1.05 * (1 - k * 0.5);
      this.scene.fog.density = 0.0105 + k * 0.011;
      nightBlend = k * 0.5;
    } else if (t < 0.92) {
      // Deep horror night
      const k = Math.min(1, (t - 0.58) / 0.07);
      this._workColor.copy(this._duskSky).lerp(this._nightSky, k);
      this.sunLight.color.copy(this._nightMoon);
      this.sunLight.intensity = 0.24;
      this.hemiLight.intensity = 0.22;
      this.scene.fog.density = 0.025 + Math.min(0.01, (this.day - 1) * 0.0015);
      nightBlend = 1;
    } else {
      // Pre-dawn transition
      const k = (t - 0.92) / 0.08;
      this._workColor.copy(this._nightSky).lerp(this._daySky, k);
      this.sunLight.color.copy(this._nightMoon).lerp(this._daySun, k);
      this.sunLight.intensity = 0.24 + k * 1.2;
      this.hemiLight.intensity = 0.22 + k * 0.8;
      this.scene.fog.density = 0.025 - k * 0.014;
      nightBlend = 1 - k;
    }

    this.scene.background.copy(this._workColor);
    this.scene.fog.color.copy(this._workColor);

    // Sun/Moon arc
    const sunAngle = t * Math.PI * 2;
    this.sunLight.position.set(Math.cos(sunAngle) * 45, 25 + Math.sin(sunAngle) * 40, 22);
    this.renderer.toneMappingExposure = 1.05 - nightBlend * 0.22;
  }

  _updatePlayer(dt) {
    // Combine keyboard + touch joystick
    let ix = this.moveInput.x;
    let iy = this.moveInput.y;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iy += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iy -= 1;

    const len = Math.hypot(ix, iy);
    if (len > 1) {
      ix /= len;
      iy /= len;
    }

    const wantsSprint = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.sprintTouch) && len > 0.1;
    const sprinting = wantsSprint && this.stamina > 6;
    if (sprinting) {
      this.stamina = Math.max(0, this.stamina - dt * 16);
    } else {
      const regen = this.hunger > 25 ? 11 : 4;
      this.stamina = Math.min(100, this.stamina + dt * regen);
    }

    const speed = sprinting ? 7.6 : 4.6;
    this._fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    let nx = this.playerPos.x + (this._fwd.x * iy + this._right.x * ix) * speed * dt;
    let nz = this.playerPos.z + (this._fwd.z * iy + this._right.z * ix) * speed * dt;

    // Obstacle sliding collision against trees, tent, bonfire
    const playerRadius = 0.45;
    const colliders = this.world.colliders;
    for (let i = 0; i < colliders.length; i++) {
      const col = colliders[i];
      const dx = nx - col.x;
      const dz = nz - col.z;
      const minD = col.radius + playerRadius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minD * minD && distSq > 0.00001) {
        const dist = Math.sqrt(distSq);
        const push = (minD - dist) / dist;
        nx += dx * push;
        nz += dz * push;
      }
    }

    // Mountain rim boundary clamp
    const r = Math.hypot(nx, nz);
    if (r > WORLD_RADIUS) {
      const s = WORLD_RADIUS / r;
      nx *= s;
      nz *= s;
    }

    this.playerPos.x = nx;
    this.playerPos.z = nz;

    // Gravity & terrain height clamping
    const groundY = getTerrainHeight(nx, nz) + EYE_HEIGHT;
    this.playerVelY -= 19.5 * dt;
    this.playerPos.y += this.playerVelY * dt;
    if (this.playerPos.y <= groundY) {
      this.playerPos.y = groundY;
      this.playerVelY = 0;
      this.isGrounded = true;
    }

    // Apply camera transform + subtle head bob while moving
    const bob = len > 0.1 && this.isGrounded ? Math.sin(performance.now() * (sprinting ? 0.015 : 0.01)) * 0.045 : 0;
    this.camera.position.set(this.playerPos.x, this.playerPos.y + bob, this.playerPos.z);

    let shakeX = 0;
    let shakeY = 0;
    if (this._shakeTime > 0) {
      this._shakeTime -= dt;
      shakeX = (Math.random() - 0.5) * 0.06;
      shakeY = (Math.random() - 0.5) * 0.06;
    }
    this.camera.rotation.y = this.yaw + shakeX;
    this.camera.rotation.x = this.pitch + shakeY;
  }

  _updateSurvival(dt) {
    // Bonfire steadily burns down over time
    const decayRate = this._isNight() ? 1.55 : 0.9;
    this.bonfireFuel = Math.max(0, this.bonfireFuel - dt * decayRate);

    // Hunger slowly drains
    this.hunger = Math.max(0, this.hunger - dt * 0.52);
    if (this.hunger <= 0) {
      this.hp = Math.max(0, this.hp - dt * 2.5);
    }

    // Slight warmth HP recovery near roaring bonfire during daytime/well-fed
    const campDist = Math.hypot(this.playerPos.x, this.playerPos.z);
    if (campDist < 5.5 && this.bonfireFuel > 40 && this.hunger > 35 && this.hp < 100) {
      this.hp = Math.min(100, this.hp + dt * 1.4);
    }

    if (this.hp <= 0) {
      this._triggerEnd(false, 'YOU FELL IN THE JUNGLE', `Rani claimed another victim on Day ${this.day}.`);
    }
  }

  _damagePlayer(amount) {
    if (this.ended) return;
    this.hp = Math.max(0, this.hp - amount);
    this._damageFlashTimer = 0.25;
    this._shakeTime = 0.35;
    this.ui.damageFlash.style.opacity = '1';
    this.audio.playHitCue();

    if (this.hp <= 0) {
      this._triggerEnd(false, 'CAUGHT BY RANI', `Rani hunted you down on Day ${this.day} (${this._isNight() ? 'Night' : 'Day'}).`);
    }
  }

  _updateVignetteAndShake(dt, raniDist) {
    if (this._damageFlashTimer > 0) {
      this._damageFlashTimer -= dt;
      if (this._damageFlashTimer <= 0) {
        this.ui.damageFlash.style.opacity = '0';
      }
    }

    const danger = this.rani.state === RANI_STATES.CHASE || this.rani.state === RANI_STATES.ATTACK
      ? Math.max(0.25, 1 - raniDist / 26)
      : Math.max(0, (18 - raniDist) / 24);
    this.ui.vignette.style.opacity = danger.toFixed(2);
    this.ui.vignette.style.background = `radial-gradient(circle at center, transparent 42%, rgba(135, 0, 14, ${(danger * 0.72).toFixed(2)}) 100%)`;
  }

  _updateProximityTargets() {
    let best = null;
    let bestDistSq = 2.85 * 2.85;
    const px = this.playerPos.x;
    const pz = this.playerPos.z;

    for (let i = 0; i < this.world.lootItems.length; i++) {
      const item = this.world.lootItems[i];
      if (item.collected) continue;
      const dx = item.x - px;
      const dz = item.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = item;
      }
    }
    this.nearestLoot = best;
    this.nearBonfire = Math.hypot(px, pz) <= 4.3;
  }

  _updateContextUI() {
    // Top bar
    this.ui.day.textContent = `DAY ${this.day}/7`;
    const isNight = this._isNight();
    const isDusk = !isNight && this.timeOfDay >= 0.45;
    this.ui.phase.textContent = isNight ? 'NIGHT' : isDusk ? 'DUSK' : 'DAY';
    this.ui.phase.className = isNight ? 'phase-night' : isDusk ? 'phase-dusk' : 'phase-day';

    // Game clock (0.0 -> 06:00)
    const hoursFloat = (6 + this.timeOfDay * 24) % 24;
    const hh = String(Math.floor(hoursFloat)).padStart(2, '0');
    const mm = String(Math.floor((hoursFloat % 1) * 60)).padStart(2, '0');
    this.ui.clock.textContent = `${hh}:${mm}`;

    this.ui.barHp.style.width = `${Math.round(this.hp)}%`;
    this.ui.barStamina.style.width = `${Math.round(this.stamina)}%`;
    this.ui.barHunger.style.width = `${Math.round(this.hunger)}%`;
    this.ui.barFire.style.width = `${Math.round(this.bonfireFuel)}%`;

    this.ui.bag.textContent = `🪵${this.inventory.wood} 🍄${this.inventory.mushroom} ✚${this.inventory.medkit} 💧${this.inventory.water}`;

    // Context-sensitive action buttons: ONLY shown when relevant!
    if (this.nearestLoot) {
      this.ui.btnPickup.classList.remove('hidden');
      this.ui.btnPickupLabel.textContent = `PICK UP ${this.nearestLoot.label}`;
    } else {
      this.ui.btnPickup.classList.add('hidden');
    }

    const canStoke = this.nearBonfire && (this.inventory.wood > 0 || this.inventory.fuel > 0) && this.bonfireFuel < 98;
    this.ui.btnStoke.classList.toggle('hidden', !canStoke);

    const canHeal = this.inventory.medkit > 0 && this.hp < 96;
    this.ui.btnMedkit.classList.toggle('hidden', !canHeal);
    if (canHeal) this.ui.btnMedkitLabel.textContent = `USE MEDKIT (${this.inventory.medkit})`;

    const canEat = this.inventory.mushroom > 0 && (this.hunger < 92 || this.hp < 92);
    this.ui.btnEat.classList.toggle('hidden', !canEat);
    if (canEat) this.ui.btnEatLabel.textContent = `EAT MUSHROOM (${this.inventory.mushroom})`;

    const canDrink = this.inventory.water > 0 && this.stamina < 88;
    this.ui.btnDrink.classList.toggle('hidden', !canDrink);
    if (canDrink) this.ui.btnDrinkLabel.textContent = `DRINK WATER (${this.inventory.water})`;

    this.ui.btnFlashlight.classList.toggle('hidden', !this.inventory.hasFlashlight);
  }

  // --- Player Actions ---

  collectNearestLoot() {
    if (!this.nearestLoot || this.nearestLoot.collected) return;
    const item = this.nearestLoot;
    item.collected = true;
    item.collectedDay = this.day;
    item.mesh.visible = false;

    if (item.type === 'flashlight') {
      this.inventory.hasFlashlight = true;
      this.toggleFlashlight(true);
      this.showToast('Flashlight equipped! Tap 🔦 or press F to toggle.', 2.8);
    } else {
      this.inventory[item.type] = (this.inventory[item.type] || 0) + 1;
      this.showToast(`Collected ${item.label}`, 1.6);
    }
    this.audio.playPickupCue();
    this.nearestLoot = null;
  }

  stokeBonfire() {
    if (!this.nearBonfire) return;
    if (this.inventory.fuel > 0) {
      this.inventory.fuel -= 1;
      this.bonfireFuel = Math.min(100, this.bonfireFuel + 50);
      this.showToast('Fuel poured! Bonfire roaring (+50%).', 2.0);
    } else if (this.inventory.wood > 0) {
      this.inventory.wood -= 1;
      this.bonfireFuel = Math.min(100, this.bonfireFuel + 28);
      this.showToast('Added wood to bonfire (+28%).', 1.8);
    } else {
      return;
    }
    this.audio.playStokeCue();
  }

  useMedkit() {
    if (this.inventory.medkit <= 0 || this.hp >= 98) return;
    this.inventory.medkit -= 1;
    this.hp = Math.min(100, this.hp + 48);
    this.audio.playPickupCue();
    this.showToast('Medkit applied (+48 HP)', 1.8);
  }

  eatMushroom() {
    if (this.inventory.mushroom <= 0) return;
    this.inventory.mushroom -= 1;
    this.hunger = Math.min(100, this.hunger + 34);
    this.hp = Math.min(100, this.hp + 12);
    this.audio.playPickupCue();
    this.showToast('Ate jungle mushroom (+Hunger, +12 HP)', 1.8);
  }

  drinkWater() {
    if (this.inventory.water <= 0) return;
    this.inventory.water -= 1;
    this.stamina = 100;
    this.hunger = Math.min(100, this.hunger + 10);
    this.audio.playPickupCue();
    this.showToast('Drank water (Stamina full!)', 1.8);
  }

  toggleFlashlight(forceState = null) {
    if (!this.inventory.hasFlashlight) return;
    this.flashlightOn = forceState !== null ? forceState : !this.flashlightOn;
    this.torchLight.intensity = this.flashlightOn ? 3.8 : 0;
    this.ui.torchState.textContent = this.flashlightOn ? 'ON' : 'OFF';
    this.ui.btnFlashlight.classList.toggle('active', this.flashlightOn);
  }

  toggleRadio() {
    const on = this.audio.toggleRadio();
    this.ui.radioState.textContent = on ? 'ON' : 'OFF';
    this.ui.btnRadio.classList.toggle('active', on);
    this.showToast(on ? 'Radio ON: Modi Chalisa playing (attracts Rani!)' : 'Radio OFF', 2.4);
  }

  jump() {
    if (!this.isGrounded || this.stamina < 8) return;
    this.playerVelY = 6.9;
    this.isGrounded = false;
    this.stamina = Math.max(0, this.stamina - 8);
  }

  showToast(text, duration = 2.2) {
    this.ui.toast.textContent = text;
    this.ui.toast.classList.remove('hidden');
    this._toastTimer = duration;
  }

  _triggerEnd(victory, title, desc) {
    this.ended = true;
    this.running = false;
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.audio.pauseAll();
    this.ui.onGameEnd?.({ victory, title, desc });
  }

  // --- Input Binding ---

  _bindInputs() {
    const addEvt = (el, type, fn, opts) => {
      el.addEventListener(type, fn, opts);
      this._boundListeners.push(() => el.removeEventListener(type, fn, opts));
    };

    // Keyboard
    addEvt(window, 'keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space') this.jump();
      if (e.code === 'KeyE') {
        if (this.nearestLoot) this.collectNearestLoot();
        else if (this.nearBonfire) this.stokeBonfire();
      }
      if (e.code === 'KeyF') this.toggleFlashlight();
      if (e.code === 'KeyR') this.toggleRadio();
      if (e.code === 'Digit1') this.useMedkit();
      if (e.code === 'Digit2') this.eatMushroom();
      if (e.code === 'Digit3') this.drinkWater();
    });
    addEvt(window, 'keyup', (e) => this.keys.delete(e.code));

    // Desktop mouse look via pointer lock on canvas click
    addEvt(this.canvas, 'click', () => {
      if (this.running && !this.paused && !this.ended && this.canvas.requestPointerLock) {
        this.canvas.requestPointerLock();
      }
    });
    addEvt(document, 'mousemove', (e) => {
      if (document.pointerLockElement === this.canvas && !this.paused) {
        this.yaw -= e.movementX * 0.0022;
        this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - e.movementY * 0.0022));
      }
    });

    // Mobile Touch Left Joystick
    let moveTouchId = null;
    let joyOriginX = 0;
    let joyOriginY = 0;
    const maxR = 42;

    addEvt(this.ui.moveZone, 'touchstart', (e) => {
      if (moveTouchId !== null) return;
      const t = e.changedTouches[0];
      moveTouchId = t.identifier;
      joyOriginX = t.clientX;
      joyOriginY = t.clientY;
      this.ui.joyBase.style.left = `${joyOriginX}px`;
      this.ui.joyBase.style.top = `${joyOriginY - 54}px`;
      this.ui.joyBase.classList.remove('hidden');
      this.ui.joyKnob.style.transform = 'translate(0px, 0px)';
    }, { passive: true });

    addEvt(this.ui.moveZone, 'touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== moveTouchId) continue;
        let dx = t.clientX - joyOriginX;
        let dy = t.clientY - joyOriginY;
        const d = Math.hypot(dx, dy);
        if (d > maxR) {
          dx = (dx / d) * maxR;
          dy = (dy / d) * maxR;
        }
        this.ui.joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.moveInput.x = dx / maxR;
        this.moveInput.y = -dy / maxR;
      }
    }, { passive: true });

    const endMove = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === moveTouchId) {
          moveTouchId = null;
          this.moveInput.x = 0;
          this.moveInput.y = 0;
          this.ui.joyBase.classList.add('hidden');
        }
      }
    };
    addEvt(this.ui.moveZone, 'touchend', endMove, { passive: true });
    addEvt(this.ui.moveZone, 'touchcancel', endMove, { passive: true });

    // Mobile Touch Right Look Zone
    let lookTouchId = null;
    let lastLookX = 0;
    let lastLookY = 0;

    addEvt(this.ui.lookZone, 'touchstart', (e) => {
      if (lookTouchId !== null) return;
      const t = e.changedTouches[0];
      lookTouchId = t.identifier;
      lastLookX = t.clientX;
      lastLookY = t.clientY;
    }, { passive: true });

    addEvt(this.ui.lookZone, 'touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== lookTouchId) continue;
        const dx = t.clientX - lastLookX;
        const dy = t.clientY - lastLookY;
        lastLookX = t.clientX;
        lastLookY = t.clientY;
        this.yaw -= dx * 0.0046;
        this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - dy * 0.0042));
      }
    }, { passive: true });

    const endLook = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === lookTouchId) lookTouchId = null;
      }
    };
    addEvt(this.ui.lookZone, 'touchend', endLook, { passive: true });
    addEvt(this.ui.lookZone, 'touchcancel', endLook, { passive: true });

    // Action Buttons
    addEvt(this.ui.btnPickup, 'click', () => this.collectNearestLoot());
    addEvt(this.ui.btnStoke, 'click', () => this.stokeBonfire());
    addEvt(this.ui.btnMedkit, 'click', () => this.useMedkit());
    addEvt(this.ui.btnEat, 'click', () => this.eatMushroom());
    addEvt(this.ui.btnDrink, 'click', () => this.drinkWater());
    addEvt(this.ui.btnFlashlight, 'click', () => this.toggleFlashlight());
    addEvt(this.ui.btnRadio, 'click', () => this.toggleRadio());
    addEvt(this.ui.btnJump, 'click', () => this.jump());

    addEvt(this.ui.btnSprint, 'touchstart', (e) => {
      e.preventDefault();
      this.sprintTouch = true;
      this.ui.btnSprint.classList.add('active');
    });
    const stopSprint = () => {
      this.sprintTouch = false;
      this.ui.btnSprint.classList.remove('active');
    };
    addEvt(this.ui.btnSprint, 'touchend', stopSprint);
    addEvt(this.ui.btnSprint, 'touchcancel', stopSprint);
    addEvt(this.ui.btnSprint, 'click', () => {
      this.sprintTouch = !this.sprintTouch;
      this.ui.btnSprint.classList.toggle('active', this.sprintTouch);
    });

    // Resize
    addEvt(window, 'resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    });
  }

  dispose() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this._boundListeners.forEach((unsub) => unsub());
    this._boundListeners.length = 0;

    this.world.dispose();
    this.rani.dispose();
    this.audio.dispose();
    this.assets.disposeAll();
    this.renderer.dispose();
  }
}
