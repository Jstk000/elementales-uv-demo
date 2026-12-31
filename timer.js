(() => {
  const STORAGE_KEY = 'elementales-pomodoro-v1';
  const SETTINGS = ['study', 'rest', 'cycles'];
  const BASE_TITLE = document.title;

  let state = 'idle';
  let period = 'study';
  let cycle = 1;
  let deadline = 0;
  let left = 0;
  let totalMs = 0;
  let interval = null;
  let audio = null;
  let lastClock = '';
  let lastDocTitle = BASE_TITLE;

  const todayKey = () => {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  };

  let prefs = {
    study: '25',
    rest: '5',
    cycles: '4',
    muted: false,
    todayDate: todayKey(),
    todayMinutes: 0,
    todayBlocks: 0
  };

  function syncDailyDate() {
    const key = todayKey();
    if (prefs.todayDate !== key) {
      prefs.todayDate = key;
      prefs.todayMinutes = 0;
      prefs.todayBlocks = 0;
    }
  }

  function loadPrefs() {
    try {
      const saved = JSON.parse(storage.get(STORAGE_KEY));
      if (!saved || typeof saved !== 'object') return;
      SETTINGS.forEach(id => {
        const el = byId(id);
        const val = String(saved[id] || '');
        if (el && [...el.options].some(opt => opt.value === val)) {
          prefs[id] = val;
        }
      });
      prefs.muted = Boolean(saved.muted);
      if (typeof saved.todayDate === 'string' && saved.todayDate === todayKey()) {
        const mins = Number(saved.todayMinutes);
        const blocks = Number(saved.todayBlocks);
        prefs.todayMinutes = Number.isFinite(mins) && mins >= 0 && mins <= 1440 ? Math.floor(mins) : 0;
        prefs.todayBlocks = Number.isFinite(blocks) && blocks >= 0 && blocks <= 200 ? Math.floor(blocks) : 0;
      }
    } catch {}
  }

  function savePrefs() {
    syncDailyDate();
    storage.set(STORAGE_KEY, JSON.stringify(prefs));
  }

  loadPrefs();
  SETTINGS.forEach(id => { byId(id).value = prefs[id]; });

  const value = id => Number(byId(id).value);
  const duration = p => value(p) * 60000;

  function emitState(clockText) {
    window.dispatchEvent(new CustomEvent('elementales:timer-state', {
      detail: {
        state,
        period,
        clock: clockText || lastClock || '25:00',
        todayMinutes: prefs.todayMinutes,
        todayBlocks: prefs.todayBlocks
      }
    }));
  }

  function syncPresets() {
    const currentKey = byId('study').value + '-' + byId('rest').value + '-' + byId('cycles').value;
    const locked = state === 'running' || state === 'paused';
    document.querySelectorAll('[data-preset]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.preset === currentKey));
      btn.disabled = locked;
    });
  }

  function playNote(freq, startOffset, length) {
    if (!audio || audio.state !== 'running') return;
    const now = audio.currentTime + startOffset;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + length);
    osc.connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + length + 0.02);
  }

  function tone(finished) {
    if (prefs.muted || !audio || audio.state !== 'running') return;
    playNote(523.25, 0, 0.22);
    playNote(659.25, 0.18, 0.26);
    if (finished) playNote(783.99, 0.36, 0.34);
  }

  function paintDaily() {
    syncDailyDate();
    const el = byId('dailyStudy');
    if (!el) return;
    const blocksText = prefs.todayBlocks
      ? ' · ' + prefs.todayBlocks + (prefs.todayBlocks === 1 ? ' bloque' : ' bloques')
      : '';
    const strong = document.createElement('span');
    strong.textContent = prefs.todayMinutes + ' min' + blocksText;
    el.replaceChildren('Hoy: ', strong);
    emitState();
  }

  function paintMute() {
    const muteBtn = byId('mute');
    if (!muteBtn) return;
    muteBtn.setAttribute('aria-pressed', String(prefs.muted));
    muteBtn.textContent = prefs.muted ? 'Sonido: no' : 'Sonido: sí';
  }

  function paint() {
    const seconds = Math.ceil(Math.max(0, left) / 1000);
    const clockText = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
    if (clockText !== lastClock) {
      byId('clock').textContent = clockText;
      lastClock = clockText;
    }

    const phaseTitle = state === 'ended'
      ? 'Sesión terminada'
      : state === 'idle'
        ? 'Listo para estudiar'
        : (period === 'study' ? 'Estudio' : 'Descanso') + (state === 'paused' ? ' · en pausa' : '');

    if (byId('phase').textContent !== phaseTitle) {
      byId('phase').textContent = phaseTitle;
    }

    const cycleText = 'Ciclo ' + cycle + ' de ' + value('cycles');
    if (byId('cycle').textContent !== cycleText) {
      byId('cycle').textContent = cycleText;
    }

    const runLabel = { idle: 'Iniciar', running: 'Pausar', paused: 'Continuar', ended: 'Nueva sesión' }[state];
    if (byId('run').textContent !== runLabel) {
      byId('run').textContent = runLabel;
    }

    const active = state === 'running' || state === 'paused';
    byId('skip').hidden = !active;
    SETTINGS.forEach(id => { byId(id).disabled = active; });
    syncPresets();

    const totalCycles = value('cycles');
    const studyMin = value('study');
    const restMin = value('rest');
    const planText = totalCycles === 1
      ? studyMin + ' min continuos'
      : totalCycles * studyMin + ' min de estudio · ' + (totalCycles - 1) * restMin + ' min de descanso';
    if (byId('plan').textContent !== planText) {
      byId('plan').textContent = planText;
    }

    const progressPct = totalMs > 0
      ? Math.max(0, Math.min(100, Math.round(((totalMs - left) / totalMs) * 100)))
      : 0;
    byId('timerMeter').value = state === 'ended' ? 100 : state === 'idle' ? 0 : progressPct;

    const nextDocTitle = state === 'running'
      ? clockText + ' · ' + (period === 'study' ? 'Estudio' : 'Descanso') + ' — Elementales UV'
      : state === 'paused'
        ? 'En pausa (' + clockText + ') — Elementales UV'
        : BASE_TITLE;
    if (nextDocTitle !== lastDocTitle) {
      document.title = nextDocTitle;
      lastDocTitle = nextDocTitle;
    }

    emitState(clockText);
  }

  function recordCompletedStudyBlock() {
    syncDailyDate();
    prefs.todayMinutes = Math.min(1440, prefs.todayMinutes + value('study'));
    prefs.todayBlocks = Math.min(200, prefs.todayBlocks + 1);
    savePrefs();
    paintDaily();
  }

  function reset() {
    clearInterval(interval);
    interval = null;
    state = 'idle';
    cycle = 1;
    period = 'study';
    totalMs = duration('study');
    left = totalMs;
    paint();
  }

  function tick() {
    if (state !== 'running') return;
    const now = Date.now();
    let changed = false;

    while (now >= deadline) {
      changed = true;
      if (period === 'study') {
        recordCompletedStudyBlock();
        if (cycle === value('cycles')) {
          state = 'ended';
          left = 0;
          clearInterval(interval);
          interval = null;
          tone(true);
          paint();
          return;
        }
        period = 'rest';
      } else {
        period = 'study';
        cycle++;
      }
      totalMs = duration(period);
      deadline += totalMs;
    }

    if (changed) tone(false);
    left = deadline - now;
    paint();
  }

  document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state === 'running' || state === 'paused') return;
      const [s, r, c] = btn.dataset.preset.split('-');
      byId('study').value = s;
      byId('rest').value = r;
      byId('cycles').value = c;
      prefs.study = s;
      prefs.rest = r;
      prefs.cycles = c;
      savePrefs();
      reset();
    });
  });

  byId('run').addEventListener('click', () => {
    if (state === 'running') {
      tick();
      if (state === 'ended') return;
      clearInterval(interval);
      interval = null;
      state = 'paused';
      paint();
      return;
    }

    if (state === 'ended') reset();
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)();
      audio.resume().catch(() => {});
    } catch {}

    deadline = Date.now() + left;
    state = 'running';
    interval = setInterval(tick, 250);
    tick();
  });

  byId('skip').addEventListener('click', () => {
    if (state !== 'running' && state !== 'paused') return;
    if (period === 'study' && cycle === value('cycles')) {
      clearInterval(interval);
      interval = null;
      state = 'ended';
      left = 0;
      paint();
      return;
    }
    period = period === 'study' ? 'rest' : 'study';
    if (period === 'study') cycle++;
    totalMs = duration(period);
    left = totalMs;
    if (state === 'running') deadline = Date.now() + left;
    paint();
  });

  byId('reset').addEventListener('click', reset);

  byId('mute').addEventListener('click', () => {
    prefs.muted = !prefs.muted;
    savePrefs();
    paintMute();
  });

  SETTINGS.forEach(id => {
    byId(id).addEventListener('change', () => {
      prefs[id] = byId(id).value;
      savePrefs();
      reset();
    });
  });

  document.addEventListener('visibilitychange', tick);

  paintDaily();
  paintMute();
  reset();
})();
