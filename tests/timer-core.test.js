const test = require('node:test');
const assert = require('node:assert/strict');
const {
  durationToMs,
  msToParts,
  formatCountdown,
  formatSpokenTime,
  formatSpokenReminder,
  advanceIntervalState,
  reconcileTimerSnapshot
} = require('../timer-core.js');

test('durationToMs converts hours, minutes, seconds and clamps negatives', () => {
  assert.equal(durationToMs(0, 5, 0), 300000);
  assert.equal(durationToMs(1, 2, 3), 3723000);
  assert.equal(durationToMs(-2, 0, 10), 10000);
  assert.equal(durationToMs('0', '0', '45'), 45000);
});

test('msToParts and formatCountdown format durations accurately', () => {
  assert.deepEqual(msToParts(65001), { hours: 0, minutes: 1, seconds: 6, totalSeconds: 66 });
  assert.equal(formatCountdown(300000, false), '00:05:00');
  assert.equal(formatCountdown(300000, true), '05:00');
  assert.equal(formatCountdown(3661000, true), '01:01:01');
  assert.equal(formatCountdown(0, false), '00:00:00');
});

test('formatSpokenTime produces clear 12-hour and 24-hour spoken phrases', () => {
  const topOfHour = new Date(2026, 11, 1, 14, 0, 5);
  assert.equal(formatSpokenTime(topOfHour, false).spoken, "The current time is 2 o'clock PM");
  assert.equal(formatSpokenTime(topOfHour, true).spoken, 'The current time is 14 hundred hours');

  const singleDigitMinute = new Date(2026, 11, 1, 9, 5, 0);
  assert.equal(formatSpokenTime(singleDigitMinute, false).spoken, 'The current time is 9 oh 5 AM');
  assert.equal(formatSpokenTime(singleDigitMinute, true).spoken, 'The current time is 9 oh 5');

  const midnight = new Date(2026, 11, 1, 0, 30, 0);
  assert.equal(formatSpokenTime(midnight, false).spoken, 'The current time is 12:30 AM');
});

test('advanceIntervalState rolls over seamlessly for repeating intervals', () => {
  // Not yet reached
  assert.deepEqual(advanceIntervalState(10000, 5000, 7500), {
    completedIntervals: 0,
    nextTargetEndMs: 10000,
    remainingMs: 2500
  });

  // Exact deadline hit: 1 interval completed, next deadline aligned
  assert.deepEqual(advanceIntervalState(10000, 5000, 10000), {
    completedIntervals: 1,
    nextTargetEndMs: 15000,
    remainingMs: 5000
  });

  // Multiple intervals elapsed while tab was throttled
  assert.deepEqual(advanceIntervalState(10000, 5000, 21200), {
    completedIntervals: 3,
    nextTargetEndMs: 25000,
    remainingMs: 3800
  });
});

test('formatSpokenReminder announces current time and "Time to <title>" cleanly', () => {
  const sampleDate = new Date(2026, 11, 2, 14, 15, 0);

  const basic = formatSpokenReminder(sampleDate, 'drink water', false);
  assert.equal(basic.reminderClause, 'Time to drink water');
  assert.equal(basic.spoken, 'The current time is 2:15 PM. Time to drink water');

  const alreadyPrefixed = formatSpokenReminder(sampleDate, 'time to stretch', true);
  assert.equal(alreadyPrefixed.reminderClause, 'Time to stretch');
  assert.equal(alreadyPrefixed.spoken, 'The current time is 14 15. Time to stretch');

  const emptyTitle = formatSpokenReminder(sampleDate, '   ', false);
  assert.equal(emptyTitle.spoken, 'The current time is 2:15 PM');
});

test('reconcileTimerSnapshot resumes running, paused, and expired timers across page reload', () => {
  // Running repeating timer refreshed mid-countdown
  assert.deepEqual(
    reconcileTimerSnapshot(
      { status: 'running', durationMs: 60000, targetEndMs: 100000, repeat: true, completedCount: 2 },
      75000
    ),
    {
      status: 'running',
      durationMs: 60000,
      remainingMs: 25000,
      targetEndMs: 100000,
      completedCount: 2,
      newlyCompleted: 0
    }
  );

  // Running repeating timer refreshed after crossing 2 intervals
  assert.deepEqual(
    reconcileTimerSnapshot(
      { status: 'running', durationMs: 10000, targetEndMs: 50000, repeat: true, completedCount: 1 },
      62000
    ),
    {
      status: 'running',
      durationMs: 10000,
      remainingMs: 8000,
      targetEndMs: 70000,
      completedCount: 3,
      newlyCompleted: 2
    }
  );

  // Paused timer stays paused with exact remaining time
  assert.deepEqual(
    reconcileTimerSnapshot(
      { status: 'paused', durationMs: 60000, remainingMs: 18400, repeat: true, completedCount: 4 },
      999999
    ),
    {
      status: 'paused',
      durationMs: 60000,
      remainingMs: 18400,
      targetEndMs: 0,
      completedCount: 4,
      newlyCompleted: 0
    }
  );

  // One-shot timer that expired while page was closed transitions to completed
  assert.deepEqual(
    reconcileTimerSnapshot(
      { status: 'running', durationMs: 30000, targetEndMs: 50000, repeat: false, completedCount: 0 },
      55000
    ),
    {
      status: 'completed',
      durationMs: 30000,
      remainingMs: 0,
      targetEndMs: 0,
      completedCount: 1,
      newlyCompleted: 1
    }
  );
});
