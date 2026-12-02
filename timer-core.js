(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TimerCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Convert hours, minutes, and seconds into total milliseconds.
   * Clamps negative or invalid values to 0.
   */
  function durationToMs(hours, minutes, seconds) {
    const h = Math.max(0, Math.floor(Number(hours) || 0));
    const m = Math.max(0, Math.floor(Number(minutes) || 0));
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    return (h * 3600 + m * 60 + s) * 1000;
  }

  /**
   * Split milliseconds into { hours, minutes, seconds } rounded up to the nearest second
   * for display while counting down.
   */
  function msToParts(ms) {
    const safeMs = Math.max(0, ms);
    const totalSeconds = Math.ceil(safeMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return { hours, minutes, seconds, totalSeconds };
  }

  /**
   * Format milliseconds as HH:MM:SS (or MM:SS if under 1 hour and compact is true).
   */
  function formatCountdown(ms, compact) {
    const { hours, minutes, seconds } = msToParts(ms);
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    if (compact && hours === 0) {
      return mm + ':' + ss;
    }
    const hh = String(hours).padStart(2, '0');
    return hh + ':' + mm + ':' + ss;
  }

  /**
   * Format a Date object into a clear spoken time phrase and display string.
   */
  function formatSpokenTime(date, use24Hour) {
    const d = date instanceof Date ? date : new Date(date);
    const hours24 = d.getHours();
    const minutes = d.getMinutes();
    const seconds = d.getSeconds();

    if (use24Hour) {
      const hh = String(hours24).padStart(2, '0');
      const mm = String(minutes).padStart(2, '0');
      const ss = String(seconds).padStart(2, '0');
      const spokenMinutes = minutes === 0 ? "hundred hours" : (minutes < 10 ? "oh " + minutes : String(minutes));
      return {
        display: hh + ':' + mm + ':' + ss,
        shortDisplay: hh + ':' + mm,
        spoken: 'The current time is ' + hours24 + ' ' + spokenMinutes
      };
    }

    const period = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');

    let spokenTime;
    if (minutes === 0) {
      spokenTime = hours12 + " o'clock " + period;
    } else if (minutes < 10) {
      spokenTime = hours12 + ' oh ' + minutes + ' ' + period;
    } else {
      spokenTime = hours12 + ':' + mm + ' ' + period;
    }

    return {
      display: hours12 + ':' + mm + ':' + ss + ' ' + period,
      shortDisplay: hours12 + ':' + mm + ' ' + period,
      spoken: 'The current time is ' + spokenTime
    };
  }

  /**
   * Build a spoken reminder phrase combining the current time and "Time to <title>".
   * Avoids duplicating "time to" if the user already included it in the title.
   */
  function formatSpokenReminder(date, title, use24Hour) {
    const timeInfo = formatSpokenTime(date, use24Hour);
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
      return timeInfo;
    }

    const reminderClause = /^time\s+to\b/i.test(cleanTitle)
      ? cleanTitle.replace(/^time\s+to\b/i, 'Time to')
      : 'Time to ' + cleanTitle;

    return {
      display: timeInfo.display,
      shortDisplay: timeInfo.shortDisplay,
      reminderClause,
      spoken: timeInfo.spoken + '. ' + reminderClause
    };
  }

  /**
   * Advance a repeating interval timer based on the current timestamp `now`.
   * Returns { completedIntervals, nextTargetEndMs, remainingMs } so missed ticks
   * (e.g. from background tab throttling) still compute the exact interval count
   * and next aligned deadline.
   */
  function advanceIntervalState(targetEndMs, durationMs, now) {
    if (durationMs <= 0) {
      return { completedIntervals: 0, nextTargetEndMs: now, remainingMs: 0 };
    }
    if (now < targetEndMs) {
      return {
        completedIntervals: 0,
        nextTargetEndMs: targetEndMs,
        remainingMs: targetEndMs - now
      };
    }
    const elapsedPastEnd = now - targetEndMs;
    const completedIntervals = Math.floor(elapsedPastEnd / durationMs) + 1;
    const nextTargetEndMs = targetEndMs + completedIntervals * durationMs;
    return {
      completedIntervals,
      nextTargetEndMs,
      remainingMs: nextTargetEndMs - now
    };
  }

  /**
   * Reconcile a persisted timer snapshot against the current wall-clock timestamp `now`
   * so timers resume seamlessly after a page refresh.
   */
  function reconcileTimerSnapshot(snapshot, now) {
    const durationMs = Math.max(0, Math.floor(Number(snapshot && snapshot.durationMs) || 0));
    const repeat = Boolean(snapshot && snapshot.repeat);
    const savedStatus = snapshot && snapshot.status;
    const savedCompleted = Math.max(0, Math.floor(Number(snapshot && snapshot.completedCount) || 0));

    if (durationMs <= 0) {
      return {
        status: 'stopped',
        durationMs: 0,
        remainingMs: 0,
        targetEndMs: 0,
        completedCount: savedCompleted,
        newlyCompleted: 0
      };
    }

    if (savedStatus === 'paused') {
      const savedRemaining = Math.max(0, Math.min(durationMs, Math.floor(Number(snapshot.remainingMs) || 0)));
      return {
        status: 'paused',
        durationMs,
        remainingMs: savedRemaining,
        targetEndMs: 0,
        completedCount: savedCompleted,
        newlyCompleted: 0
      };
    }

    if (savedStatus === 'completed' && !repeat) {
      return {
        status: 'completed',
        durationMs,
        remainingMs: 0,
        targetEndMs: 0,
        completedCount: savedCompleted,
        newlyCompleted: 0
      };
    }

    if (savedStatus === 'running') {
      const targetEndMs = Number(snapshot.targetEndMs) || 0;
      if (repeat) {
        const res = advanceIntervalState(targetEndMs, durationMs, now);
        return {
          status: 'running',
          durationMs,
          remainingMs: res.remainingMs,
          targetEndMs: res.nextTargetEndMs,
          completedCount: savedCompleted + res.completedIntervals,
          newlyCompleted: res.completedIntervals
        };
      }

      if (now >= targetEndMs) {
        return {
          status: 'completed',
          durationMs,
          remainingMs: 0,
          targetEndMs: 0,
          completedCount: savedCompleted + 1,
          newlyCompleted: 1
        };
      }

      return {
        status: 'running',
        durationMs,
        remainingMs: targetEndMs - now,
        targetEndMs,
        completedCount: savedCompleted,
        newlyCompleted: 0
      };
    }

    return {
      status: 'stopped',
      durationMs,
      remainingMs: durationMs,
      targetEndMs: 0,
      completedCount: savedCompleted,
      newlyCompleted: 0
    };
  }

  return {
    durationToMs,
    msToParts,
    formatCountdown,
    formatSpokenTime,
    formatSpokenReminder,
    advanceIntervalState,
    reconcileTimerSnapshot
  };
});
