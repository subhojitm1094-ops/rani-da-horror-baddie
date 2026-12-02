/**
 * Manages uploaded MP3 soundscape & horror triggers:
 * - jungle.mp3: continuous ambient jungle background
 * - payal.mp3: proximity anklet audio scaled by distance to Rani
 * - manjulika.mp3: triggered immediately when Rani enters CHASE mode
 * - Modi_chalisa.mp3: toggleable radio (attracts Rani slightly while ON)
 * Includes clean mobile autoplay unlock and Web Audio procedural fallback cues.
 */
export class AudioManager {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.radioOn = false;
    this.lastChaseSfxTime = -999;

    this.tracks = {
      jungle: this._createTrack('./assets/audio/jungle.mp3', { loop: true, baseVolume: 0.36 }),
      payal: this._createTrack('./assets/audio/payal.mp3', { loop: true, baseVolume: 0.0 }),
      manjulika: this._createTrack('./assets/audio/manjulika.mp3', { loop: false, baseVolume: 0.85 }),
      radio: this._createTrack('./assets/audio/Modi_chalisa.mp3', { loop: true, baseVolume: 0.55 }),
    };

    this._onVisibility = () => {
      if (document.hidden) {
        this.pauseAll();
      } else if (this.unlocked) {
        this.resumeActive();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  _createTrack(src, { loop, baseVolume }) {
    const el = new Audio();
    el.src = src;
    el.loop = loop;
    el.preload = 'auto';
    el.volume = baseVolume;
    const state = { el, ready: false, failed: false, baseVolume };
    el.addEventListener('canplaythrough', () => {
      state.ready = true;
    });
    el.addEventListener('error', () => {
      state.failed = true;
    });
    return state;
  }

  async unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;

    // Start ambient jungle & silent payal loop cleanly after user tap
    this._safePlay(this.tracks.jungle);
    this._safePlay(this.tracks.payal);
  }

  _safePlay(track) {
    if (track.failed) return;
    track.el.play().catch(() => {
      // Autoplay or buffering fallback handled gracefully without throwing
    });
  }

  update({ raniDist, isNight, nowSec }) {
    if (!this.unlocked) return;

    // Jungle ambient lowers slightly at night for horror tension
    const jungleVol = isNight ? 0.22 : 0.38;
    if (!this.tracks.jungle.failed) {
      this.tracks.jungle.el.volume = jungleVol;
      if (this.tracks.jungle.el.paused && !document.hidden) {
        this._safePlay(this.tracks.jungle);
      }
    }

    // Payal proximity scaling: audible within 40m, loud within 8m
    const proximity = Math.max(0, Math.min(1, 1 - (raniDist - 4) / 36));
    const payalVol = Math.pow(proximity, 1.55) * 0.92;
    if (!this.tracks.payal.failed) {
      this.tracks.payal.el.volume = payalVol;
      if (payalVol > 0.02 && this.tracks.payal.el.paused && !document.hidden) {
        this._safePlay(this.tracks.payal);
      }
    } else if (payalVol > 0.25 && Math.floor(nowSec * 2) % 2 === 0) {
      this._playFallbackJingle(payalVol * 0.3);
    }
  }

  triggerChase(nowSec) {
    if (!this.unlocked) return;
    if (nowSec - this.lastChaseSfxTime < 7.5) return;
    this.lastChaseSfxTime = nowSec;

    if (!this.tracks.manjulika.failed) {
      this.tracks.manjulika.el.currentTime = 0;
      this.tracks.manjulika.el.volume = 0.88;
      this._safePlay(this.tracks.manjulika);
    } else {
      this._playFallbackSting();
    }
  }

  toggleRadio() {
    this.radioOn = !this.radioOn;
    if (!this.unlocked) return this.radioOn;

    if (this.radioOn) {
      if (!this.tracks.radio.failed) {
        this.tracks.radio.el.volume = 0.55;
        this._safePlay(this.tracks.radio);
      } else {
        this._playFallbackTone(440, 0.15, 0.1);
      }
    } else {
      this.tracks.radio.el.pause();
    }
    return this.radioOn;
  }

  playPickupCue() {
    this._playFallbackTone(660, 0.08, 0.12);
  }

  playStokeCue() {
    this._playFallbackTone(240, 0.16, 0.14);
  }

  playHitCue() {
    this._playFallbackSting();
  }

  _playFallbackTone(freq, dur, gainVal) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + dur);
  }

  _playFallbackJingle(gainVal) {
    this._playFallbackTone(2800, 0.05, gainVal * 0.4);
  }

  _playFallbackSting() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.42);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  pauseAll() {
    Object.values(this.tracks).forEach((t) => {
      if (!t.el.paused) t.el.pause();
    });
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resumeActive() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._safePlay(this.tracks.jungle);
    this._safePlay(this.tracks.payal);
    if (this.radioOn) this._safePlay(this.tracks.radio);
  }

  dispose() {
    document.removeEventListener('visibilitychange', this._onVisibility);
    this.pauseAll();
    Object.values(this.tracks).forEach((t) => {
      t.el.src = '';
    });
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
