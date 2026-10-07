import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
let timer;
let memory;
beforeEach(async () => {
  vi.useFakeTimers(); vi.resetModules();
  memory = new Map();
  vi.stubGlobal('localStorage', { getItem: k => memory.get(k) ?? null, setItem: (k,v) => memory.set(k,v), removeItem: k => memory.delete(k) });
  timer = await import('./timer.js');
  timer.gong.init = vi.fn(); timer.gong.play = vi.fn();
});
afterEach(async () => { await timer.discardTimer?.(); vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('session recovery', () => {
  it('restores running wall time after a process restart without replaying past cues', async () => {
    timer.startTimer(); vi.advanceTimersByTime(20_000);
    const persisted = memory.get('meditation_active_session_v1');
    await timer.discardTimer(); memory.set('meditation_active_session_v1', persisted);
    vi.setSystemTime(Date.now() + 60_000);
    expect(timer.restoreTimer()).toBe(true);
    expect(timer.elapsedTime).toBe(80); expect(timer.isRunning()).toBe(true);
    expect(timer.gong.play).toHaveBeenCalledTimes(1);
  });
  it('records separate active intervals and excludes pause time from duration', async () => {
    timer.startTimer(); vi.advanceTimersByTime(20_000); timer.pauseTimer();
    vi.advanceTimersByTime(120_000); timer.startTimer(); vi.advanceTimersByTime(10_000);
    let saved; timer.onSessionSave(s => { saved = s; }); await timer.finishTimer();
    expect(saved.duration).toBe(30); expect(saved.activeIntervals).toHaveLength(2);
    expect(new Date(saved.activeIntervals[1].startTimestamp) - new Date(saved.activeIntervals[0].endTimestamp)).toBe(120_000);
    expect(memory.has('meditation_active_session_v1')).toBe(false);
  });
  it('keeps a paused recovery record when saving fails', async () => {
    timer.startTimer(); vi.advanceTimersByTime(12_000);
    timer.onSessionSave(() => { throw new Error('disk full'); });
    await expect(timer.finishTimer()).rejects.toThrow('disk full');
    expect(timer.elapsedTime).toBe(12); expect(timer.hasActiveSession()).toBe(true);
    expect(memory.has('meditation_active_session_v1')).toBe(true);
  });
  it('restores a paused session without counting time spent closed', async () => {
    timer.startTimer(); vi.advanceTimersByTime(12_000); timer.pauseTimer();
    const persisted = memory.get('meditation_active_session_v1'); await timer.discardTimer();
    memory.set('meditation_active_session_v1', persisted); vi.advanceTimersByTime(60_000);
    timer.restoreTimer(); expect(timer.elapsedTime).toBe(12); expect(timer.isRunning()).toBe(false);
  });
  it('rejects damaged recovery state safely', () => {
    memory.set('meditation_active_session_v1', '{"duration": "oops"}');
    expect(timer.restoreTimer()).toBe(false); expect(timer.elapsedTime).toBe(0);
  });
});
