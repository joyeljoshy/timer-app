(function () {
  'use strict';

  const {
    durationToMs,
    formatCountdown,
    formatSpokenTime,
    advanceIntervalState
  } = window.TimerCore;

  const RING_RADIUS = 112;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  const els = {
    timerCard: document.getElementById('timer-card'),
    liveClock: document.getElementById('live-clock'),
    statusBadge: document.getElementById('status-badge'),
    intervalBadge: document.getElementById('interval-badge'),
    progressArc: document.getElementById('progress-arc'),
    ringCaption: document.getElementById('ring-caption'),
    countdownDisplay: document.getElementById('countdown-display'),
    nextRingTime: document.getElementById('next-ring-time'),
    startBtn: document.getElementById('start-btn'),
    pauseBtn: document.getElementById('pause-btn'),
    stopBtn: document.getElementById('stop-btn'),
    hoursInput: document.getElementById('hours-input'),
    minutesInput: document.getElementById('minutes-input'),
    secondsInput: document.getElementById('seconds-input'),
    durationSummary: document.getElementById('duration-summary'),
    presetButtons: Array.from(document.querySelectorAll('.preset-btn')),
    testBtn: document.getElementById('test-btn'),
    alarmToneSelect: document.getElementById('alarm-tone-select'),
    volumeRange: document.getElementById('volume-range'),
    volumeValue: document.getElementById('volume-value'),
    voiceSelect: document.getElementById('voice-select'),
    speechRate: document.getElementById('speech-rate'),
    rateValue: document.getElementById('rate-value'),
    speakTimeToggle: document.getElementById('speak-time-toggle'),
    clock24hToggle: document.getElementById('clock-24h-toggle'),
    notifyToggle: document.getElementById('notify-toggle'),
    speechStatus: document.getElementById('speech-status'),
    intervalLog: document.getElementById('interval-log'),
    clearLogBtn: document.getElementById('clear-log-btn')
  };

  els.progressArc.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  els.progressArc.style.strokeDashoffset = '0';

  const state = {
    status: 'stopped', // 'stopped' | 'running' | 'paused'
    durationMs: 300000,
    remainingMs: 300000,
    targetEndMs: 0,
    completedIntervals: 0,
    tickHandle: null,
    audioCtx: null,
    wakeLock: null,
    voices: [],
    alarmFlashTimer: null,
    speakDelayTimer: null
  };

  function getSelectedDurationMs() {
    return durationToMs(
      els.hoursInput.value,
      els.minutesInput.value,
      els.secondsInput.value
    );
  }

  function formatDurationLabel(ms) {
    const totalSec = Math.floor(ms / 1000);
    if (totalSec <= 0) return 'Select > 0 seconds';
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const parts = [];
    if (h) parts.push(h + (h === 1 ? ' hour' : ' hours'));
    if (m) parts.push(m + (m === 1 ? ' minute' : ' minutes'));
    if (s) parts.push(s + (s === 1 ? ' second' : ' seconds'));
    return 'Every ' + parts.join(' ');
  }

  function setInputsLocked(locked) {
    els.hoursInput.disabled = locked;
    els.minutesInput.disabled = locked;
    els.secondsInput.disabled = locked;
    els.presetButtons.forEach(function (btn) {
      btn.disabled = locked;
    });
  }

  function syncActivePreset(totalSec) {
    els.presetButtons.forEach(function (btn) {
      const presetSec = Number(btn.getAttribute('data-seconds'));
      btn.classList.toggle('active', presetSec === totalSec);
    });
  }

  function updateRing(remainingMs, totalMs) {
    const ratio = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
    const offset = RING_CIRCUMFERENCE * (1 - ratio);
    els.progressArc.style.strokeDashoffset = String(offset);
  }

  function updateUI() {
    const displayMs = state.status === 'stopped' ? state.durationMs : state.remainingMs;
    els.countdownDisplay.textContent = formatCountdown(displayMs, false);
    updateRing(displayMs, state.durationMs);

    els.intervalBadge.textContent = 'Completed: ' + state.completedIntervals;
    els.durationSummary.textContent = formatDurationLabel(state.durationMs);

    els.statusBadge.className = 'status-badge status-' + state.status;
    if (state.status === 'running') {
      els.statusBadge.textContent = 'Looping Active';
      els.ringCaption.textContent = 'Next Alarm In';
      const targetDate = new Date(state.targetEndMs);
      const formatted = formatSpokenTime(targetDate, els.clock24hToggle.checked);
      els.nextRingTime.textContent = 'Next alarm: ' + formatted.display;
      document.title = formatCountdown(displayMs, true) + ' — PulseChime';
    } else if (state.status === 'paused') {
      els.statusBadge.textContent = 'Paused';
      els.ringCaption.textContent = 'Paused At';
      els.nextRingTime.textContent = 'Next alarm: paused';
      document.title = 'Paused — PulseChime';
    } else {
      els.statusBadge.textContent = 'Ready';
      els.ringCaption.textContent = 'Selected Interval';
      els.nextRingTime.textContent = 'Next alarm: --';
      document.title = 'PulseChime — Repeating Interval & Talking Clock Timer';
    }

    els.startBtn.disabled = state.status === 'running' || state.durationMs <= 0;
    els.startBtn.textContent = state.status === 'paused' ? 'Resume Loop' : 'Start Loop';
    els.pauseBtn.disabled = state.status !== 'running';
    els.stopBtn.disabled = state.status === 'stopped';
    setInputsLocked(state.status !== 'stopped');
  }

  function updateLiveClock() {
    const info = formatSpokenTime(new Date(), els.clock24hToggle.checked);
    els.liveClock.textContent = info.display;
  }

  function ensureAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!state.audioCtx) {
      state.audioCtx = new AudioCtx();
    }
    if (state.audioCtx.state === 'suspended') {
      state.audioCtx.resume().catch(function () {});
    }
    return state.audioCtx;
  }

  /**
   * Play a loud multi-note Web Audio chime/alarm and return its duration in ms.
   */
  function playAlarmSound(tone) {
    if (tone === 'none') return 0;
    const ctx = ensureAudioContext();
    if (!ctx) return 0;

    const volume = Number(els.volumeRange.value) / 100;
    const now = ctx.currentTime;

    const patterns = {
      chime: [
        { freq: 880, start: 0.0, dur: 0.16, type: 'triangle' },
        { freq: 1174.66, start: 0.17, dur: 0.16, type: 'triangle' },
        { freq: 1567.98, start: 0.34, dur: 0.32, type: 'sine' }
      ],
      bell: [
        { freq: 1046.5, start: 0.0, dur: 0.22, type: 'sine' },
        { freq: 1046.5, start: 0.26, dur: 0.22, type: 'sine' },
        { freq: 1567.98, start: 0.52, dur: 0.3, type: 'sine' }
      ],
      alert: [
        { freq: 987.77, start: 0.0, dur: 0.14, type: 'sawtooth' },
        { freq: 1318.51, start: 0.16, dur: 0.14, type: 'sawtooth' },
        { freq: 987.77, start: 0.32, dur: 0.14, type: 'sawtooth' },
        { freq: 1318.51, start: 0.48, dur: 0.22, type: 'sawtooth' }
      ]
    };

    const notes = patterns[tone] || patterns.chime;
    let maxEnd = 0;

    notes.forEach(function (note) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      const peakGain = Math.min(1, Math.max(0.05, volume * 0.9));
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);

      maxEnd = Math.max(maxEnd, note.start + note.dur);
    });

    return Math.ceil(maxEnd * 1000);
  }

  function populateVoices() {
    if (!('speechSynthesis' in window)) {
      els.speechStatus.textContent = 'Speech synthesis is not supported in this browser.';
      return;
    }

    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return;

    state.voices = voices;
    const previous = els.voiceSelect.value;
    els.voiceSelect.innerHTML = '<option value="">System Default Voice</option>';

    voices.forEach(function (voice, index) {
      const opt = document.createElement('option');
      opt.value = String(index);
      opt.textContent = voice.name + ' (' + voice.lang + ')';
      els.voiceSelect.appendChild(opt);
    });

    if (previous) {
      els.voiceSelect.value = previous;
    }
    els.speechStatus.textContent = voices.length + ' speech voices ready.';
  }

  function speakCurrentTime(nowDate) {
    if (!els.speakTimeToggle.checked) return;
    if (!('speechSynthesis' in window)) return;

    const info = formatSpokenTime(nowDate, els.clock24hToggle.checked);
    const utterance = new SpeechSynthesisUtterance(info.spoken);
    utterance.volume = Number(els.volumeRange.value) / 100;
    utterance.rate = Number(els.speechRate.value) || 1.0;
    utterance.pitch = 1.0;

    const selectedIndex = els.voiceSelect.value;
    if (selectedIndex !== '' && state.voices[Number(selectedIndex)]) {
      utterance.voice = state.voices[Number(selectedIndex)];
    }

    // Cancel any stalled speech queue and resume synthesis before speaking.
    window.speechSynthesis.cancel();
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
  }

  function flashAlarmCard() {
    els.timerCard.classList.add('is-alarming');
    if (state.alarmFlashTimer) {
      clearTimeout(state.alarmFlashTimer);
    }
    state.alarmFlashTimer = setTimeout(function () {
      els.timerCard.classList.remove('is-alarming');
    }, 2600);
  }

  function sendBrowserNotification(spokenText, intervalNumber) {
    if (!els.notifyToggle.checked) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    try {
      new Notification('PulseChime — Interval #' + intervalNumber, {
        body: spokenText
      });
    } catch (_) {
      // Ignore notification construction errors in restricted environments.
    }
  }

  function appendLogEntry(intervalNumber, date) {
    const emptyEl = els.intervalLog.querySelector('.log-empty');
    if (emptyEl) emptyEl.remove();

    const info = formatSpokenTime(date, els.clock24hToggle.checked);
    const li = document.createElement('li');

    const labelSpan = document.createElement('span');
    labelSpan.textContent = 'Interval #' + intervalNumber;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'log-time';
    timeSpan.textContent = info.display;

    li.appendChild(labelSpan);
    li.appendChild(timeSpan);
    els.intervalLog.prepend(li);

    while (els.intervalLog.children.length > 50) {
      els.intervalLog.removeChild(els.intervalLog.lastChild);
    }
  }

  function triggerAlarmAndVoice(intervalNumber, nowDate, isTest) {
    flashAlarmCard();
    const alarmDurationMs = playAlarmSound(els.alarmToneSelect.value);

    if (state.speakDelayTimer) {
      clearTimeout(state.speakDelayTimer);
    }

    const speakDelay = alarmDurationMs > 0 ? alarmDurationMs + 100 : 0;
    if (speakDelay === 0) {
      speakCurrentTime(nowDate);
    } else {
      state.speakDelayTimer = setTimeout(function () {
        speakCurrentTime(nowDate);
      }, speakDelay);
    }

    if (!isTest) {
      const info = formatSpokenTime(nowDate, els.clock24hToggle.checked);
      appendLogEntry(intervalNumber, nowDate);
      sendBrowserNotification(info.spoken, intervalNumber);
    }
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) {
      state.wakeLock = null;
    }
  }

  function releaseWakeLock() {
    if (state.wakeLock) {
      state.wakeLock.release().catch(function () {});
      state.wakeLock = null;
    }
  }

  function tick() {
    if (state.status !== 'running') return;
    const now = Date.now();
    const result = advanceIntervalState(state.targetEndMs, state.durationMs, now);

    if (result.completedIntervals > 0) {
      state.completedIntervals += result.completedIntervals;
      state.targetEndMs = result.nextTargetEndMs;
      state.remainingMs = result.remainingMs;
      triggerAlarmAndVoice(state.completedIntervals, new Date(now), false);
    } else {
      state.remainingMs = result.remainingMs;
    }

    updateUI();
  }

  function startLoop() {
    ensureAudioContext();

    if (state.status === 'stopped') {
      const selected = getSelectedDurationMs();
      if (selected <= 0) return;
      state.durationMs = selected;
      state.remainingMs = selected;
      state.completedIntervals = 0;
    }

    if (state.remainingMs <= 0) {
      state.remainingMs = state.durationMs;
    }

    state.targetEndMs = Date.now() + state.remainingMs;
    state.status = 'running';

    if (state.tickHandle) clearInterval(state.tickHandle);
    state.tickHandle = setInterval(tick, 100);
    requestWakeLock();
    updateUI();
  }

  function pauseLoop() {
    if (state.status !== 'running') return;
    state.remainingMs = Math.max(0, state.targetEndMs - Date.now());
    state.status = 'paused';
    if (state.tickHandle) {
      clearInterval(state.tickHandle);
      state.tickHandle = null;
    }
    releaseWakeLock();
    updateUI();
  }

  function stopLoop() {
    state.status = 'stopped';
    if (state.tickHandle) {
      clearInterval(state.tickHandle);
      state.tickHandle = null;
    }
    if (state.speakDelayTimer) {
      clearTimeout(state.speakDelayTimer);
      state.speakDelayTimer = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    releaseWakeLock();
    state.durationMs = getSelectedDurationMs();
    state.remainingMs = state.durationMs;
    updateUI();
  }

  function applyCustomInputs() {
    const h = Math.max(0, Math.min(99, Math.floor(Number(els.hoursInput.value) || 0)));
    const m = Math.max(0, Math.min(59, Math.floor(Number(els.minutesInput.value) || 0)));
    const s = Math.max(0, Math.min(59, Math.floor(Number(els.secondsInput.value) || 0)));

    els.hoursInput.value = String(h);
    els.minutesInput.value = String(m);
    els.secondsInput.value = String(s);

    state.durationMs = durationToMs(h, m, s);
    state.remainingMs = state.durationMs;
    syncActivePreset(Math.floor(state.durationMs / 1000));
    updateUI();
  }

  function selectPresetSeconds(totalSeconds) {
    if (state.status !== 'stopped') return;
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;

    els.hoursInput.value = String(h);
    els.minutesInput.value = String(m);
    els.secondsInput.value = String(s);
    applyCustomInputs();
  }

  // Event bindings
  els.startBtn.addEventListener('click', startLoop);
  els.pauseBtn.addEventListener('click', pauseLoop);
  els.stopBtn.addEventListener('click', stopLoop);

  els.presetButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      selectPresetSeconds(Number(btn.getAttribute('data-seconds')));
    });
  });

  [els.hoursInput, els.minutesInput, els.secondsInput].forEach(function (input) {
    input.addEventListener('change', applyCustomInputs);
    input.addEventListener('input', function () {
      if (state.status !== 'stopped') return;
      state.durationMs = getSelectedDurationMs();
      state.remainingMs = state.durationMs;
      syncActivePreset(Math.floor(state.durationMs / 1000));
      updateUI();
    });
  });

  els.testBtn.addEventListener('click', function () {
    ensureAudioContext();
    triggerAlarmAndVoice(state.completedIntervals, new Date(), true);
  });

  els.volumeRange.addEventListener('input', function () {
    els.volumeValue.textContent = els.volumeRange.value + '%';
  });

  els.speechRate.addEventListener('input', function () {
    els.rateValue.textContent = Number(els.speechRate.value).toFixed(1) + 'x';
  });

  els.clock24hToggle.addEventListener('change', function () {
    updateLiveClock();
    updateUI();
  });

  els.notifyToggle.addEventListener('change', function () {
    if (!els.notifyToggle.checked) return;
    if (!('Notification' in window)) {
      els.notifyToggle.checked = false;
      els.speechStatus.textContent = 'Browser notifications are unavailable here.';
      return;
    }
    if (Notification.permission === 'default') {
      Notification.requestPermission().then(function (perm) {
        if (perm !== 'granted') {
          els.notifyToggle.checked = false;
        }
      });
    } else if (Notification.permission === 'denied') {
      els.notifyToggle.checked = false;
      els.speechStatus.textContent = 'Notifications are blocked in browser settings.';
    }
  });

  els.clearLogBtn.addEventListener('click', function () {
    els.intervalLog.innerHTML =
      '<li class="log-empty">No intervals triggered yet. Press Start Loop to begin.</li>';
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.status === 'running') {
      tick();
      requestWakeLock();
    }
  });

  if ('speechSynthesis' in window) {
    populateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', populateVoices);
  } else {
    els.speechStatus.textContent = 'Speech synthesis is not supported in this browser.';
  }

  updateLiveClock();
  setInterval(updateLiveClock, 500);
  applyCustomInputs();
})();
