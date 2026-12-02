import { SurvivalGame } from './game/SurvivalGame.js';

const ui = {
  canvas: document.getElementById('webgl-canvas'),
  hud: document.getElementById('hud'),
  vignette: document.getElementById('horror-vignette'),
  damageFlash: document.getElementById('damage-flash'),

  day: document.getElementById('hud-day'),
  phase: document.getElementById('hud-phase'),
  clock: document.getElementById('hud-clock'),
  barHp: document.getElementById('bar-hp'),
  barStamina: document.getElementById('bar-stamina'),
  barHunger: document.getElementById('bar-hunger'),
  barFire: document.getElementById('bar-fire'),
  bag: document.getElementById('hud-bag'),
  toast: document.getElementById('toast-msg'),

  moveZone: document.getElementById('move-zone'),
  lookZone: document.getElementById('look-zone'),
  joyBase: document.getElementById('joystick-base'),
  joyKnob: document.getElementById('joystick-knob'),

  btnPickup: document.getElementById('btn-pickup'),
  btnPickupLabel: document.getElementById('btn-pickup-label'),
  btnStoke: document.getElementById('btn-stoke'),
  btnMedkit: document.getElementById('btn-medkit'),
  btnMedkitLabel: document.getElementById('btn-medkit-label'),
  btnEat: document.getElementById('btn-eat'),
  btnEatLabel: document.getElementById('btn-eat-label'),
  btnDrink: document.getElementById('btn-drink'),
  btnDrinkLabel: document.getElementById('btn-drink-label'),

  btnRadio: document.getElementById('btn-radio'),
  radioState: document.getElementById('radio-state'),
  btnFlashlight: document.getElementById('btn-flashlight'),
  torchState: document.getElementById('torch-state'),
  btnSprint: document.getElementById('btn-sprint'),
  btnJump: document.getElementById('btn-jump'),
  btnPause: document.getElementById('btn-pause'),

  screenStart: document.getElementById('screen-start'),
  screenEnd: document.getElementById('screen-end'),
  btnStart: document.getElementById('btn-start'),
  btnResume: document.getElementById('btn-resume'),
  btnRestart: document.getElementById('btn-restart'),
  loadStatus: document.getElementById('load-status'),
  qualitySelect: document.getElementById('quality-select'),

  endBadge: document.getElementById('end-badge'),
  endTitle: document.getElementById('end-title'),
  endDesc: document.getElementById('end-desc'),
};

let activeGame = null;

ui.onGameEnd = ({ victory, title, desc }) => {
  ui.hud.classList.add('hidden');
  ui.btnResume.classList.add('hidden');
  ui.endBadge.textContent = victory ? 'VICTORY' : 'GAME OVER';
  ui.endTitle.textContent = title;
  ui.endDesc.textContent = desc;
  ui.screenEnd.classList.remove('hidden');
};

async function launchGame() {
  if (activeGame) {
    activeGame.dispose();
    activeGame = null;
  }

  // Reset UI button states cleanly
  ui.btnRadio.classList.remove('active');
  ui.radioState.textContent = 'OFF';
  ui.btnFlashlight.classList.remove('active');
  ui.torchState.textContent = 'OFF';
  ui.btnSprint.classList.remove('active');
  ui.vignette.style.opacity = '0';
  ui.damageFlash.style.opacity = '0';

  ui.btnStart.disabled = true;
  ui.loadStatus.textContent = 'Loading full-detail 3D world & audio...';

  const quality = ui.qualitySelect.value || 'ultra';
  const game = new SurvivalGame(ui.canvas, ui, quality);
  activeGame = game;

  await game.init((msg) => {
    ui.loadStatus.textContent = msg;
  });

  ui.screenStart.classList.add('hidden');
  ui.screenEnd.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  ui.btnStart.disabled = false;

  await game.start();
}

ui.btnStart.addEventListener('click', () => {
  launchGame();
});

ui.btnPause.addEventListener('click', () => {
  if (!activeGame || activeGame.ended) return;
  activeGame.setPaused(true);
  ui.endBadge.textContent = 'PAUSED';
  ui.endTitle.textContent = 'SURVIVAL PAUSED';
  ui.endDesc.textContent = `Day ${activeGame.day}/7 — Bonfire at ${Math.round(activeGame.bonfireFuel)}%`;
  ui.btnResume.classList.remove('hidden');
  ui.screenEnd.classList.remove('hidden');
});

ui.btnResume.addEventListener('click', () => {
  if (!activeGame) return;
  ui.screenEnd.classList.add('hidden');
  activeGame.setPaused(false);
});

ui.btnRestart.addEventListener('click', () => {
  ui.screenEnd.classList.add('hidden');
  launchGame();
});
