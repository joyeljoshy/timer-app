(function () {
  'use strict';

  const {
    durationToMs,
    formatCountdown,
    formatSpokenTime,
    formatSpokenReminder,
    advanceIntervalState,
    reconcileTimerSnapshot
  } = window.TimerCore;

  const RING_RADIUS = 112;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const INTERVAL_STATE_STORAGE_KEY = 'pulsechime_interval_state_v1';
  const REMINDERS_STORAGE_KEY = 'pulsechime_reminders_v1';
  const ACTIVITY_LOG_STORAGE_KEY = 'pulsechime_activity_log_v1';
  const SETTINGS_STORAGE_KEY = 'pulsechime_settings_v1';
  const ACTIVE_TAB_STORAGE_KEY = 'pulsechime_active_tab_v1';
  const TITLE_SPEECH_DELAY_MS = 1000;

  const els = {
    tabButtons: Array.from(document.querySelectorAll('.mode-tab')),
    tabPanels: {
      interval: document.getElementById('panel-interval'),
      reminders: document.getElementById('panel-reminders')
    },
    tabIntervalPill: document.getElementById('tab-interval-pill'),
    tabRemindersPill: document.getElementById('tab-reminders-pill'),
    openSettingsBtn: document.getElementById('open-settings-btn'),
    openLogBtn: document.getElementById('open-log-btn'),
    logCountPill: document.getElementById('log-count-pill'),
    audioSummaryBtn: document.getElementById('audio-summary-btn'),
    audioSummaryText: document.getElementById('audio-summary-text'),
    drawerBackdrop: document.getElementById('drawer-backdrop'),
    utilityDrawer: document.getElementById('utility-drawer'),
    closeDrawerBtn: document.getElementById('close-drawer-btn'),
    drawerTabs: Array.from(document.querySelectorAll('.drawer-tab')),
    drawerViews: {
      settings: document.getElementById('drawer-view-settings'),
      log: document.getElementById('drawer-view-log')
    },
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
    clearLogBtn: document.getElementById('clear-log-btn'),
    reminderCountBadge: document.getElementById('reminder-count-badge'),
    reminderForm: document.getElementById('reminder-form'),
    reminderTitleInput: document.getElementById('reminder-title-input'),
    remHoursInput: document.getElementById('rem-hours-input'),
    remMinutesInput: document.getElementById('rem-minutes-input'),
    remSecondsInput: document.getElementById('rem-seconds-input'),
    reminderRepeatToggle: document.getElementById('reminder-repeat-toggle'),
    reminderFormError: document.getElementById('reminder-form-error'),
    remindersList: document.getElementById('reminders-list'),
    titleChipButtons: Array.from(document.querySelectorAll('.chip-btn')),
    miniPresetButtons: Array.from(document.querySelectorAll('.mini-preset-btn'))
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
    speakDelayTimer: null,
    pendingSpeechTimers: new Set(),
    speechSessionId: 0,
    reminders: [],
    reminderTickHandle: null,
    reminderCardRefs: new Map(),
    nextReminderId: 1,
    logEntries: [],
    logCount: 0,
    savedVoiceKey: '',
    drawerOpen: false,
    drawerView: 'settings',
    lastDrawerTrigger: null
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

    if (state.status === 'running') {
      els.tabIntervalPill.className = 'mode-tab-pill is-running';
      els.tabIntervalPill.textContent = formatCountdown(displayMs, true);
    } else if (state.status === 'paused') {
      els.tabIntervalPill.className = 'mode-tab-pill is-paused';
      els.tabIntervalPill.textContent = 'Paused';
    } else {
      els.tabIntervalPill.className = 'mode-tab-pill';
      els.tabIntervalPill.textContent = 'Ready';
    }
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

    let savedMatchIndex = '';
    voices.forEach(function (voice, index) {
      const opt = document.createElement('option');
      opt.value = String(index);
      opt.textContent = voice.name + ' (' + voice.lang + ')';
      els.voiceSelect.appendChild(opt);
      if (state.savedVoiceKey && voice.name + '|' + voice.lang === state.savedVoiceKey) {
        savedMatchIndex = String(index);
      }
    });

    if (previous) {
      els.voiceSelect.value = previous;
    } else if (savedMatchIndex) {
      els.voiceSelect.value = savedMatchIndex;
    }
    els.speechStatus.textContent = voices.length + ' speech voices ready.';
  }

  function clearPendingSpeechTimers() {
    state.speechSessionId += 1;
    state.pendingSpeechTimers.forEach(function (timerId) {
      clearTimeout(timerId);
    });
    state.pendingSpeechTimers.clear();
  }

  function speakText(text, interrupt, onComplete) {
    if (!text || !('speechSynthesis' in window)) {
      if (typeof onComplete === 'function') onComplete();
      return null;
    }

    if (interrupt) {
      clearPendingSpeechTimers();
      window.speechSynthesis.cancel();
    }

    const utterance = new SpeechSynthesisUtterance(text);
    const rate = Number(els.speechRate.value) || 1.0;
    utterance.volume = Number(els.volumeRange.value) / 100;
    utterance.rate = rate;
    utterance.pitch = 1.0;

    const selectedIndex = els.voiceSelect.value;
    if (selectedIndex !== '' && state.voices[Number(selectedIndex)]) {
      utterance.voice = state.voices[Number(selectedIndex)];
    }

    if (typeof onComplete === 'function') {
      let completed = false;
      let fallbackTimer = null;
      const finish = function () {
        if (completed) return;
        completed = true;
        clearTimeout(fallbackTimer);
        state.pendingSpeechTimers.delete(fallbackTimer);
        onComplete();
      };
      const fallbackMs = Math.ceil(6500 / rate);
      fallbackTimer = setTimeout(finish, fallbackMs);
      state.pendingSpeechTimers.add(fallbackTimer);

      utterance.onend = finish;
      utterance.onerror = finish;
    }

    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
    return utterance;
  }

  function speakCurrentTime(nowDate, interrupt) {
    if (!els.speakTimeToggle.checked) return;
    const info = formatSpokenTime(nowDate, els.clock24hToggle.checked);
    speakText(info.spoken, interrupt);
  }

  function speakReminderAnnouncement(nowDate, title, interrupt) {
    const timeInfo = formatSpokenTime(nowDate, els.clock24hToggle.checked);
    const reminderInfo = formatSpokenReminder(nowDate, title, els.clock24hToggle.checked);

    if (!els.speakTimeToggle.checked || !reminderInfo.reminderClause) {
      speakText(reminderInfo.reminderClause || timeInfo.spoken, interrupt);
      return;
    }

    const sessionId = interrupt ? state.speechSessionId + 1 : state.speechSessionId;
    speakText(timeInfo.spoken, interrupt, function () {
      if (state.speechSessionId !== sessionId) return;
      const delayTimer = setTimeout(function () {
        state.pendingSpeechTimers.delete(delayTimer);
        if (state.speechSessionId !== sessionId) return;
        speakText(reminderInfo.reminderClause, false);
      }, TITLE_SPEECH_DELAY_MS);
      state.pendingSpeechTimers.add(delayTimer);
    });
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

  function sendBrowserNotification(title, bodyText) {
    if (!els.notifyToggle.checked) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    try {
      new Notification(title, { body: bodyText });
    } catch (_) {
      // Ignore notification construction errors in restricted environments.
    }
  }

  function updateLogCountPill() {
    els.logCountPill.textContent = String(state.logCount);
  }

  function updateAudioSummary() {
    const toneLabels = {
      chime: 'Crisp Chime',
      bell: 'Double Bell',
      alert: 'Urgent Alert',
      none: 'Voice Only'
    };
    const toneLabel = toneLabels[els.alarmToneSelect.value] || 'Crisp Chime';
    const vol = els.volumeRange.value + '%';
    const voiceState = els.speakTimeToggle.checked ? 'Voice On' : 'Voice Off';
    els.audioSummaryText.textContent = toneLabel + ' · ' + vol + ' · ' + voiceState;
  }

  function setDrawerView(viewName) {
    const targetView = viewName === 'log' ? 'log' : 'settings';
    state.drawerView = targetView;

    els.drawerTabs.forEach(function (tabBtn) {
      const isSelected = tabBtn.getAttribute('data-drawer-view') === targetView;
      tabBtn.classList.toggle('active', isSelected);
      tabBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });

    Object.keys(els.drawerViews).forEach(function (key) {
      const panel = els.drawerViews[key];
      if (!panel) return;
      panel.hidden = key !== targetView;
    });

    els.openSettingsBtn.setAttribute(
      'aria-expanded',
      state.drawerOpen && targetView === 'settings' ? 'true' : 'false'
    );
    els.openLogBtn.setAttribute(
      'aria-expanded',
      state.drawerOpen && targetView === 'log' ? 'true' : 'false'
    );
  }

  function openDrawer(viewName, triggerEl) {
    state.lastDrawerTrigger = triggerEl || null;
    state.drawerOpen = true;
    els.drawerBackdrop.hidden = false;
    els.utilityDrawer.hidden = false;
    setDrawerView(viewName);
    els.closeDrawerBtn.focus();
  }

  function closeDrawer() {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    els.drawerBackdrop.hidden = true;
    els.utilityDrawer.hidden = true;
    els.openSettingsBtn.setAttribute('aria-expanded', 'false');
    els.openLogBtn.setAttribute('aria-expanded', 'false');
    if (state.lastDrawerTrigger && typeof state.lastDrawerTrigger.focus === 'function') {
      state.lastDrawerTrigger.focus();
    }
    state.lastDrawerTrigger = null;
  }

  function saveSettings() {
    try {
      const selectedIdx = els.voiceSelect.value;
      const selectedVoice = selectedIdx !== '' ? state.voices[Number(selectedIdx)] : null;
      const voiceKey = selectedVoice ? selectedVoice.name + '|' + selectedVoice.lang : '';
      if (voiceKey || selectedIdx === '') {
        state.savedVoiceKey = voiceKey;
      }

      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({
          alarmTone: els.alarmToneSelect.value,
          volume: Number(els.volumeRange.value),
          speechRate: Number(els.speechRate.value),
          speakTime: els.speakTimeToggle.checked,
          clock24h: els.clock24hToggle.checked,
          notify: els.notifyToggle.checked,
          voiceKey: state.savedVoiceKey
        })
      );
    } catch (_) {
      // Ignore storage errors when disabled or full.
    }
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;

      if (typeof saved.alarmTone === 'string') {
        els.alarmToneSelect.value = saved.alarmTone;
      }
      if (Number.isFinite(Number(saved.volume))) {
        const vol = Math.max(10, Math.min(100, Number(saved.volume)));
        els.volumeRange.value = String(vol);
        els.volumeValue.textContent = vol + '%';
      }
      if (Number.isFinite(Number(saved.speechRate))) {
        const rate = Math.max(0.7, Math.min(1.4, Number(saved.speechRate)));
        els.speechRate.value = String(rate);
        els.rateValue.textContent = rate.toFixed(1) + 'x';
      }
      if (typeof saved.speakTime === 'boolean') {
        els.speakTimeToggle.checked = saved.speakTime;
      }
      if (typeof saved.clock24h === 'boolean') {
        els.clock24hToggle.checked = saved.clock24h;
      }
      if (saved.notify && 'Notification' in window && Notification.permission === 'granted') {
        els.notifyToggle.checked = true;
      }
      if (typeof saved.voiceKey === 'string') {
        state.savedVoiceKey = saved.voiceKey;
      }
    } catch (_) {
      // Ignore malformed stored settings.
    }
  }

  function saveActivityLog() {
    try {
      localStorage.setItem(ACTIVITY_LOG_STORAGE_KEY, JSON.stringify(state.logEntries));
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function renderActivityLog() {
    els.intervalLog.innerHTML = '';
    if (state.logEntries.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'log-empty';
      emptyLi.textContent = 'No alarms triggered yet. Start either timer to log events here.';
      els.intervalLog.appendChild(emptyLi);
      state.logCount = 0;
      updateLogCountPill();
      return;
    }

    state.logEntries.forEach(function (entry) {
      const info = formatSpokenTime(new Date(entry.timestamp), els.clock24hToggle.checked);
      const li = document.createElement('li');

      const labelSpan = document.createElement('span');
      labelSpan.textContent = entry.label;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'log-time';
      timeSpan.textContent = info.display;

      li.appendChild(labelSpan);
      li.appendChild(timeSpan);
      els.intervalLog.appendChild(li);
    });

    state.logCount = state.logEntries.length;
    updateLogCountPill();
  }

  function loadActivityLog() {
    try {
      const raw = localStorage.getItem(ACTIVITY_LOG_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      state.logEntries = parsed
        .filter(function (item) {
          return item && typeof item.label === 'string' && Number.isFinite(Number(item.timestamp));
        })
        .slice(0, 50)
        .map(function (item) {
          return {
            label: item.label,
            timestamp: Number(item.timestamp)
          };
        });
      renderActivityLog();
    } catch (_) {
      state.logEntries = [];
    }
  }

  function appendLogEntry(labelText, date) {
    const timestamp = date instanceof Date ? date.getTime() : Number(date) || Date.now();
    state.logEntries.unshift({ label: labelText, timestamp: timestamp });
    if (state.logEntries.length > 50) {
      state.logEntries.length = 50;
    }
    saveActivityLog();
    renderActivityLog();
  }

  function triggerAlarmAndVoice(intervalNumber, nowDate, isTest) {
    flashAlarmCard();
    const alarmDurationMs = playAlarmSound(els.alarmToneSelect.value);

    if (state.speakDelayTimer) {
      clearTimeout(state.speakDelayTimer);
    }

    const speakDelay = alarmDurationMs > 0 ? alarmDurationMs + 100 : 0;
    if (speakDelay === 0) {
      speakCurrentTime(nowDate, isTest);
    } else {
      state.speakDelayTimer = setTimeout(function () {
        speakCurrentTime(nowDate, isTest);
      }, speakDelay);
    }

    if (!isTest) {
      const info = formatSpokenTime(nowDate, els.clock24hToggle.checked);
      appendLogEntry('Interval #' + intervalNumber, nowDate);
      sendBrowserNotification('PulseChime — Interval #' + intervalNumber, info.spoken);
    }
  }

  function hasAnyRunningTimer() {
    if (state.status === 'running') return true;
    return state.reminders.some(function (rem) {
      return rem.status === 'running';
    });
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || state.wakeLock) return;
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) {
      state.wakeLock = null;
    }
  }

  function releaseWakeLockIfIdle() {
    if (hasAnyRunningTimer()) return;
    if (state.wakeLock) {
      state.wakeLock.release().catch(function () {});
      state.wakeLock = null;
    }
  }

  function saveIntervalState() {
    try {
      localStorage.setItem(
        INTERVAL_STATE_STORAGE_KEY,
        JSON.stringify({
          status: state.status,
          durationMs: state.durationMs,
          remainingMs: state.remainingMs,
          targetEndMs: state.targetEndMs,
          completedIntervals: state.completedIntervals
        })
      );
    } catch (_) {
      // Ignore storage errors when disabled or full.
    }
  }

  function loadIntervalState() {
    try {
      const raw = localStorage.getItem(INTERVAL_STATE_STORAGE_KEY);
      if (!raw) {
        applyCustomInputs();
        return;
      }
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') {
        applyCustomInputs();
        return;
      }

      const reconciled = reconcileTimerSnapshot(
        {
          status: saved.status,
          durationMs: saved.durationMs,
          remainingMs: saved.remainingMs,
          targetEndMs: saved.targetEndMs,
          repeat: true,
          completedCount: saved.completedIntervals
        },
        Date.now()
      );

      if (reconciled.durationMs <= 0) {
        applyCustomInputs();
        return;
      }

      setInputsFromSeconds(
        els.hoursInput,
        els.minutesInput,
        els.secondsInput,
        Math.floor(reconciled.durationMs / 1000)
      );
      syncActivePreset(Math.floor(reconciled.durationMs / 1000));

      state.durationMs = reconciled.durationMs;
      state.remainingMs = reconciled.remainingMs;
      state.targetEndMs = reconciled.targetEndMs;
      state.completedIntervals = reconciled.completedCount;
      state.status = reconciled.status;

      if (reconciled.newlyCompleted > 0) {
        appendLogEntry('Interval #' + state.completedIntervals + ' (resumed)', new Date());
        saveIntervalState();
      }

      if (state.status === 'running') {
        if (state.tickHandle) clearInterval(state.tickHandle);
        state.tickHandle = setInterval(tick, 100);
        requestWakeLock();
      }
      updateUI();
    } catch (_) {
      applyCustomInputs();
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
      saveIntervalState();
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
    saveIntervalState();

    if (state.tickHandle) clearInterval(state.tickHandle);
    state.tickHandle = setInterval(tick, 100);
    requestWakeLock();
    updateUI();
  }

  function pauseLoop() {
    if (state.status !== 'running') return;
    state.remainingMs = Math.max(0, state.targetEndMs - Date.now());
    state.status = 'paused';
    saveIntervalState();
    if (state.tickHandle) {
      clearInterval(state.tickHandle);
      state.tickHandle = null;
    }
    releaseWakeLockIfIdle();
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
    clearPendingSpeechTimers();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    releaseWakeLockIfIdle();
    state.durationMs = getSelectedDurationMs();
    state.remainingMs = state.durationMs;
    state.targetEndMs = 0;
    state.completedIntervals = 0;
    saveIntervalState();
    updateUI();
  }

  function clampDurationInputs(hEl, mEl, sEl) {
    const h = Math.max(0, Math.min(99, Math.floor(Number(hEl.value) || 0)));
    const m = Math.max(0, Math.min(59, Math.floor(Number(mEl.value) || 0)));
    const s = Math.max(0, Math.min(59, Math.floor(Number(sEl.value) || 0)));
    hEl.value = String(h);
    mEl.value = String(m);
    sEl.value = String(s);
    return durationToMs(h, m, s);
  }

  function setInputsFromSeconds(hEl, mEl, sEl, totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    hEl.value = String(h);
    mEl.value = String(m);
    sEl.value = String(s);
  }

  function applyCustomInputs() {
    state.durationMs = clampDurationInputs(els.hoursInput, els.minutesInput, els.secondsInput);
    state.remainingMs = state.durationMs;
    syncActivePreset(Math.floor(state.durationMs / 1000));
    saveIntervalState();
    updateUI();
  }

  function selectPresetSeconds(totalSeconds) {
    if (state.status !== 'stopped') return;
    setInputsFromSeconds(els.hoursInput, els.minutesInput, els.secondsInput, totalSeconds);
    applyCustomInputs();
  }

  // --- Named Reminder Timers ---
  function saveReminders() {
    try {
      const serializable = state.reminders.map(function (rem) {
        return {
          id: rem.id,
          title: rem.title,
          durationMs: rem.durationMs,
          remainingMs: rem.remainingMs,
          targetEndMs: rem.targetEndMs,
          repeat: rem.repeat,
          status: rem.status,
          triggeredCount: rem.triggeredCount
        };
      });
      localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(serializable));
    } catch (_) {
      // Ignore storage errors when disabled or full.
    }
  }

  function loadReminders() {
    try {
      const raw = localStorage.getItem(REMINDERS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      const now = Date.now();
      let maxId = 0;
      let needsSave = false;

      state.reminders = parsed
        .filter(function (item) {
          return item && typeof item.title === 'string' && Number(item.durationMs) > 0;
        })
        .map(function (item) {
          const id = Number(item.id) || ++maxId;
          maxId = Math.max(maxId, id);
          const durationMs = Math.max(1000, Math.floor(Number(item.durationMs)));
          const repeat = Boolean(item.repeat);
          const title = item.title.trim() || 'Reminder';

          const reconciled = reconcileTimerSnapshot(
            {
              status: item.status || 'stopped',
              durationMs: durationMs,
              remainingMs: item.remainingMs,
              targetEndMs: item.targetEndMs,
              repeat: repeat,
              completedCount: item.triggeredCount
            },
            now
          );

          if (reconciled.newlyCompleted > 0) {
            needsSave = true;
            appendLogEntry('Reminder: ' + title + ' (while away)', new Date(now));
          }

          return {
            id: id,
            title: title,
            durationMs: reconciled.durationMs,
            remainingMs: reconciled.remainingMs,
            targetEndMs: reconciled.targetEndMs,
            repeat: repeat,
            status: reconciled.status,
            triggeredCount: reconciled.completedCount,
            flashTimer: null
          };
        });
      state.nextReminderId = maxId + 1;
      if (needsSave) saveReminders();
    } catch (_) {
      state.reminders = [];
    }
  }

  function syncActiveMiniPreset(totalSec) {
    els.miniPresetButtons.forEach(function (btn) {
      const presetSec = Number(btn.getAttribute('data-seconds'));
      btn.classList.toggle('active', presetSec === totalSec);
    });
  }

  function updateReminderCountBadge() {
    const runningCount = state.reminders.filter(function (rem) {
      return rem.status === 'running';
    }).length;
    const totalCount = state.reminders.length;
    els.reminderCountBadge.textContent = 'Active: ' + runningCount + ' / ' + totalCount;

    if (runningCount > 0) {
      els.tabRemindersPill.className = 'mode-tab-pill is-running';
      els.tabRemindersPill.textContent = runningCount + ' active';
    } else {
      els.tabRemindersPill.className = 'mode-tab-pill';
      els.tabRemindersPill.textContent = totalCount + (totalCount === 1 ? ' timer' : ' timers');
    }
  }

  function setActiveTab(tabName) {
    const targetTab = tabName === 'reminders' ? 'reminders' : 'interval';

    els.tabButtons.forEach(function (btn) {
      const isSelected = btn.getAttribute('data-tab') === targetTab;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      btn.setAttribute('tabindex', isSelected ? '0' : '-1');
    });

    Object.keys(els.tabPanels).forEach(function (key) {
      const panel = els.tabPanels[key];
      if (!panel) return;
      panel.hidden = key !== targetTab;
    });

    try {
      localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, targetTab);
    } catch (_) {
      // Ignore storage errors when unavailable.
    }
  }

  function loadSavedTab() {
    try {
      const saved = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
      if (saved === 'reminders' || saved === 'interval') {
        setActiveTab(saved);
        return;
      }
    } catch (_) {
      // Ignore storage errors.
    }
    setActiveTab('interval');
  }

  function syncReminderTicker() {
    const anyRunning = state.reminders.some(function (rem) {
      return rem.status === 'running';
    });

    if (anyRunning && !state.reminderTickHandle) {
      state.reminderTickHandle = setInterval(tickReminders, 100);
      requestWakeLock();
    } else if (!anyRunning && state.reminderTickHandle) {
      clearInterval(state.reminderTickHandle);
      state.reminderTickHandle = null;
      releaseWakeLockIfIdle();
    }
    updateReminderCountBadge();
  }

  function flashReminderCard(remId) {
    const refs = state.reminderCardRefs.get(remId);
    if (!refs) return;
    refs.card.classList.add('is-alarming');
    const rem = state.reminders.find(function (r) {
      return r.id === remId;
    });
    if (!rem) return;
    if (rem.flashTimer) clearTimeout(rem.flashTimer);
    rem.flashTimer = setTimeout(function () {
      const currentRefs = state.reminderCardRefs.get(remId);
      if (currentRefs) currentRefs.card.classList.remove('is-alarming');
    }, 2800);
  }

  function triggerReminderAlarm(rem, nowDate, isTest) {
    flashReminderCard(rem.id);
    const alarmDurationMs = playAlarmSound(els.alarmToneSelect.value);
    const delay = alarmDurationMs > 0 ? alarmDurationMs + 100 : 0;

    setTimeout(function () {
      speakReminderAnnouncement(nowDate, rem.title, isTest);
    }, delay);

    if (!isTest) {
      const info = formatSpokenReminder(nowDate, rem.title, els.clock24hToggle.checked);
      appendLogEntry('Reminder: ' + rem.title, nowDate);
      sendBrowserNotification('PulseChime — ' + (info.reminderClause || rem.title), info.spoken);
    }
  }

  function updateReminderCardTick(rem) {
    const refs = state.reminderCardRefs.get(rem.id);
    if (!refs) return;

    const displayMs = rem.status === 'stopped' ? rem.durationMs : rem.remainingMs;
    refs.countdown.textContent = formatCountdown(displayMs, false);

    const ratio = rem.durationMs > 0
      ? Math.max(0, Math.min(1, displayMs / rem.durationMs))
      : 0;
    refs.progressFill.style.width = (ratio * 100).toFixed(1) + '%';

    refs.statusBadge.className = 'status-badge status-' + rem.status;
    if (rem.status === 'running') {
      refs.statusBadge.textContent = 'Running';
      const targetInfo = formatSpokenTime(new Date(rem.targetEndMs), els.clock24hToggle.checked);
      refs.meta.textContent = 'Rings at ' + targetInfo.display;
    } else if (rem.status === 'paused') {
      refs.statusBadge.textContent = 'Paused';
      refs.meta.textContent = 'Paused';
    } else if (rem.status === 'completed') {
      refs.statusBadge.textContent = 'Done';
      refs.meta.textContent = 'Rang ' + rem.triggeredCount + 'x';
    } else {
      refs.statusBadge.textContent = 'Ready';
      refs.meta.textContent = rem.triggeredCount > 0 ? 'Rang ' + rem.triggeredCount + 'x' : 'Not started';
    }
  }

  function tickReminders() {
    const now = Date.now();
    let statusChanged = false;

    state.reminders.forEach(function (rem) {
      if (rem.status !== 'running') return;

      if (rem.repeat) {
        const result = advanceIntervalState(rem.targetEndMs, rem.durationMs, now);
        if (result.completedIntervals > 0) {
          rem.triggeredCount += result.completedIntervals;
          rem.targetEndMs = result.nextTargetEndMs;
          rem.remainingMs = result.remainingMs;
          triggerReminderAlarm(rem, new Date(now), false);
          saveReminders();
        } else {
          rem.remainingMs = result.remainingMs;
        }
      } else if (now >= rem.targetEndMs) {
        rem.remainingMs = 0;
        rem.status = 'completed';
        rem.triggeredCount += 1;
        statusChanged = true;
        triggerReminderAlarm(rem, new Date(now), false);
        saveReminders();
      } else {
        rem.remainingMs = rem.targetEndMs - now;
      }

      updateReminderCardTick(rem);
    });

    if (statusChanged) {
      renderRemindersList();
      syncReminderTicker();
    }
  }

  function startReminder(remId) {
    ensureAudioContext();
    const rem = state.reminders.find(function (r) {
      return r.id === remId;
    });
    if (!rem) return;

    if (rem.status === 'completed' || rem.status === 'stopped' || rem.remainingMs <= 0) {
      rem.remainingMs = rem.durationMs;
    }
    rem.targetEndMs = Date.now() + rem.remainingMs;
    rem.status = 'running';
    saveReminders();
    renderRemindersList();
    syncReminderTicker();
  }

  function pauseReminder(remId) {
    const rem = state.reminders.find(function (r) {
      return r.id === remId;
    });
    if (!rem || rem.status !== 'running') return;
    rem.remainingMs = Math.max(0, rem.targetEndMs - Date.now());
    rem.status = 'paused';
    rem.targetEndMs = 0;
    saveReminders();
    renderRemindersList();
    syncReminderTicker();
  }

  function resetReminder(remId) {
    const rem = state.reminders.find(function (r) {
      return r.id === remId;
    });
    if (!rem) return;
    rem.status = 'stopped';
    rem.remainingMs = rem.durationMs;
    rem.targetEndMs = 0;
    saveReminders();
    renderRemindersList();
    syncReminderTicker();
  }

  function deleteReminder(remId) {
    const idx = state.reminders.findIndex(function (r) {
      return r.id === remId;
    });
    if (idx === -1) return;
    const rem = state.reminders[idx];
    if (rem.flashTimer) clearTimeout(rem.flashTimer);
    state.reminders.splice(idx, 1);
    saveReminders();
    renderRemindersList();
    syncReminderTicker();
  }

  function renderRemindersList() {
    els.remindersList.innerHTML = '';
    state.reminderCardRefs.clear();

    if (state.reminders.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'reminder-empty';
      empty.textContent =
        'No reminder timers added yet. Create one above to hear "The current time is ... Time to ..." when it rings.';
      els.remindersList.appendChild(empty);
      updateReminderCountBadge();
      return;
    }

    state.reminders.forEach(function (rem) {
      const card = document.createElement('article');
      card.className = 'reminder-item';

      const head = document.createElement('div');
      head.className = 'reminder-item-head';

      const titleWrap = document.createElement('div');
      const titleEl = document.createElement('h3');
      titleEl.className = 'reminder-item-title';
      titleEl.textContent = rem.title;

      const phraseEl = document.createElement('p');
      phraseEl.className = 'reminder-item-phrase';
      const preview = formatSpokenReminder(new Date(), rem.title, els.clock24hToggle.checked);
      phraseEl.textContent = '"' + (preview.reminderClause || rem.title) + '"';

      titleWrap.appendChild(titleEl);
      titleWrap.appendChild(phraseEl);

      const badges = document.createElement('div');
      badges.className = 'reminder-badges';

      const modeBadge = document.createElement('span');
      modeBadge.className = 'mode-badge';
      modeBadge.textContent = rem.repeat ? 'Loop' : 'Once';

      const statusBadge = document.createElement('span');
      statusBadge.className = 'status-badge';

      badges.appendChild(modeBadge);
      badges.appendChild(statusBadge);
      head.appendChild(titleWrap);
      head.appendChild(badges);

      const clockRow = document.createElement('div');
      clockRow.className = 'reminder-clock-row';

      const countdown = document.createElement('div');
      countdown.className = 'reminder-countdown';

      const meta = document.createElement('div');
      meta.className = 'reminder-meta';

      clockRow.appendChild(countdown);
      clockRow.appendChild(meta);

      const track = document.createElement('div');
      track.className = 'reminder-progress-track';
      const fill = document.createElement('div');
      fill.className = 'reminder-progress-fill';
      track.appendChild(fill);

      const actions = document.createElement('div');
      actions.className = 'reminder-actions';

      const primaryBtn = document.createElement('button');
      primaryBtn.type = 'button';
      if (rem.status === 'running') {
        primaryBtn.className = 'btn btn-secondary btn-sm';
        primaryBtn.textContent = 'Pause';
        primaryBtn.addEventListener('click', function () {
          pauseReminder(rem.id);
        });
      } else {
        primaryBtn.className = 'btn btn-primary btn-sm';
        primaryBtn.textContent =
          rem.status === 'paused' ? 'Resume' : (rem.status === 'completed' ? 'Restart' : 'Start');
        primaryBtn.addEventListener('click', function () {
          startReminder(rem.id);
        });
      }

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-ghost btn-sm';
      resetBtn.textContent = 'Reset';
      resetBtn.disabled = rem.status === 'stopped';
      resetBtn.addEventListener('click', function () {
        resetReminder(rem.id);
      });

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'btn btn-ghost btn-sm';
      testBtn.textContent = 'Test';
      testBtn.addEventListener('click', function () {
        ensureAudioContext();
        triggerReminderAlarm(rem, new Date(), true);
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger btn-sm';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', function () {
        deleteReminder(rem.id);
      });

      actions.appendChild(primaryBtn);
      actions.appendChild(resetBtn);
      actions.appendChild(testBtn);
      actions.appendChild(deleteBtn);

      card.appendChild(head);
      card.appendChild(clockRow);
      card.appendChild(track);
      card.appendChild(actions);

      els.remindersList.appendChild(card);
      state.reminderCardRefs.set(rem.id, {
        card: card,
        statusBadge: statusBadge,
        countdown: countdown,
        meta: meta,
        progressFill: fill
      });

      updateReminderCardTick(rem);
    });

    updateReminderCountBadge();
  }

  function handleReminderSubmit(event) {
    event.preventDefault();
    els.reminderFormError.textContent = '';

    const title = els.reminderTitleInput.value.trim();
    const durationMs = clampDurationInputs(
      els.remHoursInput,
      els.remMinutesInput,
      els.remSecondsInput
    );

    if (!title) {
      els.reminderFormError.textContent = 'Please enter a reminder title (for example: Drink water).';
      els.reminderTitleInput.focus();
      return;
    }

    if (durationMs <= 0) {
      els.reminderFormError.textContent = 'Please set a duration greater than 0 seconds.';
      return;
    }

    ensureAudioContext();
    const now = Date.now();
    const reminder = {
      id: state.nextReminderId++,
      title: title,
      durationMs: durationMs,
      remainingMs: durationMs,
      targetEndMs: now + durationMs,
      repeat: els.reminderRepeatToggle.checked,
      status: 'running',
      triggeredCount: 0,
      flashTimer: null
    };

    state.reminders.unshift(reminder);
    els.reminderTitleInput.value = '';
    saveReminders();
    renderRemindersList();
    syncReminderTicker();
  }

  // Event bindings
  els.tabButtons.forEach(function (btn, index) {
    btn.addEventListener('click', function () {
      setActiveTab(btn.getAttribute('data-tab'));
    });

    btn.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const nextIndex = (index + (event.key === 'ArrowRight' ? 1 : -1) + els.tabButtons.length) % els.tabButtons.length;
      const nextBtn = els.tabButtons[nextIndex];
      setActiveTab(nextBtn.getAttribute('data-tab'));
      nextBtn.focus();
    });
  });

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
      saveIntervalState();
      updateUI();
    });
  });

  els.titleChipButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      els.reminderTitleInput.value = btn.getAttribute('data-title') || '';
      els.reminderFormError.textContent = '';
      els.reminderTitleInput.focus();
    });
  });

  els.miniPresetButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      const sec = Number(btn.getAttribute('data-seconds'));
      setInputsFromSeconds(els.remHoursInput, els.remMinutesInput, els.remSecondsInput, sec);
      syncActiveMiniPreset(sec);
    });
  });

  [els.remHoursInput, els.remMinutesInput, els.remSecondsInput].forEach(function (input) {
    input.addEventListener('change', function () {
      const ms = clampDurationInputs(els.remHoursInput, els.remMinutesInput, els.remSecondsInput);
      syncActiveMiniPreset(Math.floor(ms / 1000));
    });
  });

  els.reminderForm.addEventListener('submit', handleReminderSubmit);

  els.openSettingsBtn.addEventListener('click', function () {
    if (state.drawerOpen && state.drawerView === 'settings') {
      closeDrawer();
    } else {
      openDrawer('settings', els.openSettingsBtn);
    }
  });

  els.openLogBtn.addEventListener('click', function () {
    if (state.drawerOpen && state.drawerView === 'log') {
      closeDrawer();
    } else {
      openDrawer('log', els.openLogBtn);
    }
  });

  els.audioSummaryBtn.addEventListener('click', function () {
    openDrawer('settings', els.audioSummaryBtn);
  });

  els.closeDrawerBtn.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);

  els.drawerTabs.forEach(function (tabBtn) {
    tabBtn.addEventListener('click', function () {
      setDrawerView(tabBtn.getAttribute('data-drawer-view'));
    });
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && state.drawerOpen) {
      closeDrawer();
    }
  });

  els.testBtn.addEventListener('click', function () {
    ensureAudioContext();
    triggerAlarmAndVoice(state.completedIntervals, new Date(), true);
  });

  els.alarmToneSelect.addEventListener('change', function () {
    updateAudioSummary();
    saveSettings();
  });

  els.voiceSelect.addEventListener('change', saveSettings);

  els.volumeRange.addEventListener('input', function () {
    els.volumeValue.textContent = els.volumeRange.value + '%';
    updateAudioSummary();
    saveSettings();
  });

  els.speakTimeToggle.addEventListener('change', function () {
    updateAudioSummary();
    saveSettings();
  });

  els.speechRate.addEventListener('input', function () {
    els.rateValue.textContent = Number(els.speechRate.value).toFixed(1) + 'x';
    saveSettings();
  });

  els.clock24hToggle.addEventListener('change', function () {
    updateLiveClock();
    updateUI();
    renderActivityLog();
    state.reminders.forEach(updateReminderCardTick);
    saveSettings();
  });

  els.notifyToggle.addEventListener('change', function () {
    if (!els.notifyToggle.checked) {
      saveSettings();
      return;
    }
    if (!('Notification' in window)) {
      els.notifyToggle.checked = false;
      els.speechStatus.textContent = 'Browser notifications are unavailable here.';
      saveSettings();
      return;
    }
    if (Notification.permission === 'default') {
      Notification.requestPermission().then(function (perm) {
        if (perm !== 'granted') {
          els.notifyToggle.checked = false;
        }
        saveSettings();
      });
    } else if (Notification.permission === 'denied') {
      els.notifyToggle.checked = false;
      els.speechStatus.textContent = 'Notifications are blocked in browser settings.';
      saveSettings();
    } else {
      saveSettings();
    }
  });

  els.clearLogBtn.addEventListener('click', function () {
    state.logEntries = [];
    saveActivityLog();
    renderActivityLog();
  });

  function unlockAudioOnFirstGesture() {
    ensureAudioContext();
    document.removeEventListener('pointerdown', unlockAudioOnFirstGesture);
    document.removeEventListener('keydown', unlockAudioOnFirstGesture);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      if (state.status === 'running') {
        tick();
      }
      if (state.reminders.some(function (r) { return r.status === 'running'; })) {
        tickReminders();
      }
      if (hasAnyRunningTimer()) {
        requestWakeLock();
      }
    }
  });

  if ('speechSynthesis' in window) {
    populateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', populateVoices);
  } else {
    els.speechStatus.textContent = 'Speech synthesis is not supported in this browser.';
  }

  loadSettings();
  updateLiveClock();
  setInterval(updateLiveClock, 500);
  loadActivityLog();
  loadIntervalState();
  loadReminders();
  renderRemindersList();
  syncReminderTicker();
  loadSavedTab();
  updateAudioSummary();
  updateLogCountPill();
  if (hasAnyRunningTimer()) {
    document.addEventListener('pointerdown', unlockAudioOnFirstGesture, { passive: true });
    document.addEventListener('keydown', unlockAudioOnFirstGesture, { passive: true });
  }
})();
