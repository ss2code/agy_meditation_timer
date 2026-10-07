import { describe, it, expect } from 'vitest';
import { computeGongSchedule } from './background-gong.js';
const NOW = 1_000_000;
describe('Android interval cues', () => {
  it('uses one alarm per cue, including the settling gong', () => {
    const s = computeGongSchedule(0, NOW);
    expect(s).toHaveLength(7); expect(s[0].elapsedSec).toBe(15);
    expect(s[0].fireAt.getTime()).toBe(NOW + 15_000);
  });
  it.each([[900,1],[1800,2],[2700,3],[3600,4],[4500,5],[5400,6]])('bundles %i seconds into %i strikes on a single alarm', (elapsedSec,strikes) => {
    const cues = computeGongSchedule(0, NOW).filter(e => e.elapsedSec === elapsedSec);
    expect(cues).toHaveLength(1); expect(cues[0].strikes).toBe(strikes);
    expect(cues[0].fireAt.getTime()).toBe(NOW + elapsedSec*1000);
    expect(cues[0].sound).toBe(strikes === 1 ? 'gong' : `gong_${strikes}`);
  });
  it('resumes from actual elapsed time and never replays an old cue', () => {
    const s = computeGongSchedule(1800, NOW);
    expect(s[0].elapsedSec).toBe(2700); expect(s[0].fireAt.getTime()).toBe(NOW+900_000);
  });
  it('has stable unique IDs across reschedules', () => {
    const all = computeGongSchedule(0,NOW); const resumed = computeGongSchedule(1200,NOW);
    expect(new Set(all.map(e => e.id)).size).toBe(all.length);
    expect(resumed[0].id).toBe(all.find(e => e.elapsedSec===1800).id);
  });
  it('returns no cues at or past 90 minutes', () => expect(computeGongSchedule(5400,NOW)).toEqual([]));
});
