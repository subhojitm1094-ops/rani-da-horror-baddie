import * as THREE from 'three';
import { getTerrainHeight } from '../world/WorldBuilder.js';

export const RANI_STATES = {
  DAY_IDLE: 'DAY_IDLE',
  NIGHT_PATROL: 'NIGHT_PATROL',
  INVESTIGATE: 'INVESTIGATE',
  CHASE: 'CHASE',
  ATTACK: 'ATTACK',
};

/**
 * Rani ("Rani Da Horror Baddie") AI & Motion System.
 * Supports embedded GLB animations if present, layered with procedural stride,
 * horror head/body sway, sprint lean, and lunge motion.
 */
export class RaniAI {
  constructor(scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.state = RANI_STATES.DAY_IDLE;
    this.group = new THREE.Group();
    this.modelRoot = null;
    this.mixer = null;
    this.actions = {};
    this.activeAction = null;

    this.position = new THREE.Vector3(46, getTerrainHeight(46, -34), -34);
    this.target = new THREE.Vector3(46, 0, -34);
    this.attackCooldown = 0;
    this.stateTimer = 0;
    this.patrolAngle = 0.8;
    this.stridePhase = 0;

    // Reusable temp vectors (zero per-frame allocations)
    this._toPlayer = new THREE.Vector3();
    this._moveDir = new THREE.Vector3();

    this.eyeLight = new THREE.PointLight(0xdc2626, 0.9, 6, 2);
    this.eyeLight.position.set(0, 1.65, 0.35);

    this.scene.add(this.group);
  }

  async init() {
    const entry = await this.assets.loadModel('rani', './assets/models/rani.glb', {
      targetHeight: 1.88,
      timeoutMs: 14000,
      fallbackFn: () => this.assets.createRaniFallback(),
    });

    this.modelRoot = this.assets.cloneTemplate(entry);
    this.group.add(this.modelRoot);
    this.group.add(this.eyeLight);
    this.group.position.copy(this.position);

    if (entry.animations && entry.animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(this.modelRoot);
      for (const clip of entry.animations) {
        const lower = clip.name.toLowerCase();
        const action = this.mixer.clipAction(clip);
        if (lower.includes('attack')) this.actions.attack = action;
        else if (lower.includes('run')) this.actions.run = action;
        else if (lower.includes('walk')) this.actions.walk = action;
        else if (!this.actions.idle) this.actions.idle = action;
      }
      const first = this.actions.walk || this.actions.idle || this.mixer.clipAction(entry.animations[0]);
      if (first) {
        first.play();
        this.activeAction = first;
      }
    }
  }

  _switchClip(key) {
    if (!this.mixer) return;
    const next = this.actions[key] || this.actions.walk || this.actions.idle;
    if (next && next !== this.activeAction) {
      if (this.activeAction) this.activeAction.fadeOut(0.2);
      next.reset().fadeIn(0.2).play();
      this.activeAction = next;
    }
  }

  update(dt, { playerPos, day, isNight, bonfireFuel, radioOn, audio, onHitPlayer }) {
    if (this.attackCooldown > 0) this.attackCooldown -= dt;
    this.stateTimer -= dt;

    this._toPlayer.subVectors(playerPos, this.position);
    const distToPlayer = Math.hypot(this._toPlayer.x, this._toPlayer.z);
    const playerCampDist = Math.hypot(playerPos.x, playerPos.z);

    // Bonfire safe zone: strong fire repels Rani from entering right beside the camp
    const fireSafeRadius = bonfireFuel > 30 ? 7.8 : bonfireFuel > 8 ? 4.8 : 0;
    const playerProtectedByFire = playerCampDist < fireSafeRadius && !radioOn;

    // Detection & hearing radius scales with Night, Day number, and Radio
    const dayPressure = 1 + (day - 1) * 0.08;
    const spotRadius = (isNight ? 30 : 12) * dayPressure + (radioOn ? 12 : 0);
    const investigateRadius = (isNight ? 46 : 20) + (radioOn ? 18 : 0);

    const prevState = this.state;

    // State transitions
    if (distToPlayer <= 2.1 && !playerProtectedByFire) {
      this.state = RANI_STATES.ATTACK;
    } else if (distToPlayer <= spotRadius && !playerProtectedByFire) {
      this.state = RANI_STATES.CHASE;
    } else if (distToPlayer <= investigateRadius && (isNight || radioOn) && !playerProtectedByFire) {
      this.state = RANI_STATES.INVESTIGATE;
    } else if (isNight) {
      this.state = RANI_STATES.NIGHT_PATROL;
    } else {
      this.state = RANI_STATES.DAY_IDLE;
    }

    // Immediate audio hook when Rani begins chasing
    if (this.state === RANI_STATES.CHASE && prevState !== RANI_STATES.CHASE) {
      audio.triggerChase(performance.now() * 0.001);
    }

    let speed = 0;

    if (this.state === RANI_STATES.DAY_IDLE) {
      // Keep distance in deep woods during daylight
      if (this.stateTimer <= 0) {
        this.patrolAngle += 0.9;
        this.target.set(Math.cos(this.patrolAngle) * 56, 0, Math.sin(this.patrolAngle) * 56);
        this.stateTimer = 6;
      }
      speed = 2.0;
      this._switchClip('walk');
    } else if (this.state === RANI_STATES.NIGHT_PATROL) {
      if (this.stateTimer <= 0 || Math.hypot(this.target.x - this.position.x, this.target.z - this.position.z) < 2) {
        this.patrolAngle += 0.75 + Math.sin(day + this.patrolAngle) * 0.3;
        const r = Math.max(fireSafeRadius + 8, 22 + Math.sin(this.patrolAngle * 2) * 14);
        this.target.set(Math.cos(this.patrolAngle) * r, 0, Math.sin(this.patrolAngle) * r);
        this.stateTimer = 4.5;
      }
      speed = 3.2 * dayPressure;
      this._switchClip('walk');
    } else if (this.state === RANI_STATES.INVESTIGATE) {
      this.target.set(playerPos.x, 0, playerPos.z);
      speed = 3.9 * dayPressure;
      this._switchClip('walk');
    } else if (this.state === RANI_STATES.CHASE) {
      this.target.set(playerPos.x, 0, playerPos.z);
      speed = Math.min(6.4, 5.1 * dayPressure);
      this._switchClip('run');
    } else if (this.state === RANI_STATES.ATTACK) {
      this.target.set(playerPos.x, 0, playerPos.z);
      speed = 1.4;
      this._switchClip('attack');
      if (this.attackCooldown <= 0) {
        this.attackCooldown = 1.45;
        onHitPlayer?.(18 + (day - 1) * 3);
      }
    }

    // Move towards target while respecting bonfire repulsion zone
    this._moveDir.set(this.target.x - this.position.x, 0, this.target.z - this.position.z);
    const moveDist = this._moveDir.length();
    if (moveDist > 0.15) {
      this._moveDir.divideScalar(moveDist);
      const nextX = this.position.x + this._moveDir.x * speed * dt;
      const nextZ = this.position.z + this._moveDir.z * speed * dt;

      // Keep outside bonfire protection ring if fire is strong
      const nextCampDist = Math.hypot(nextX, nextZ);
      if (fireSafeRadius > 0 && !radioOn && nextCampDist < fireSafeRadius) {
        const pushScale = fireSafeRadius / Math.max(0.01, nextCampDist);
        this.position.x = nextX * pushScale;
        this.position.z = nextZ * pushScale;
      } else {
        this.position.x = nextX;
        this.position.z = nextZ;
      }

      // Smoothly face movement direction
      const desiredYaw = Math.atan2(this._moveDir.x, this._moveDir.z);
      let diff = desiredYaw - this.group.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.group.rotation.y += diff * Math.min(1, dt * 8);
    }

    this.position.y = getTerrainHeight(this.position.x, this.position.z);
    this.group.position.copy(this.position);

    // Layer procedural horror stride, sprint lean, & attack lunge
    this.stridePhase += dt * (speed * 2.4 + 1.5);
    if (this.modelRoot) {
      const bob = Math.abs(Math.sin(this.stridePhase)) * (speed > 4 ? 0.12 : 0.05);
      const tilt = Math.sin(this.stridePhase * 0.5) * (this.state === RANI_STATES.CHASE ? 0.09 : 0.035);
      const forwardLean = this.state === RANI_STATES.CHASE ? 0.22 : this.state === RANI_STATES.ATTACK ? 0.35 : 0.05;
      this.modelRoot.position.y = bob;
      this.modelRoot.rotation.z = tilt;
      this.modelRoot.rotation.x = forwardLean;
    }

    // Eye glow intensifies when hunting
    this.eyeLight.intensity = isNight || this.state === RANI_STATES.CHASE ? 1.5 : 0.4;

    if (this.mixer) {
      this.mixer.update(dt);
    }

    return distToPlayer;
  }

  dispose() {
    this.mixer?.stopAllAction();
    this.scene.remove(this.group);
  }
}
