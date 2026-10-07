import { beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({ createChannel:vi.fn(), getPending:vi.fn(), cancel:vi.fn(), schedule:vi.fn(), checkPermissions:vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor:{ isNativePlatform:()=>true } }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications:native }));
vi.mock('@capawesome-team/capacitor-android-foreground-service', () => ({ ForegroundService:{} }));
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); native.getPending.mockResolvedValue({notifications:[]});native.checkPermissions.mockResolvedValue({display:'granted'}); });
describe('native alarm lifecycle', () => {
  it('cancels owned OS alarms after a process restart, leaving unrelated IDs alone', async () => {
    native.getPending.mockResolvedValue({notifications:[{id:710900},{id:1},{id:900001}]});
    const m = await import('./background-gong.js'); await m.cancelBackgroundGongs('restart');
    const ids=native.cancel.mock.calls[0][0].notifications.map(n=>n.id);
    expect(ids).toContain(710900);expect(ids).toContain(1);expect(ids).not.toContain(900001);
  });
  it('serializes a pause arriving during a slow schedule', async () => {
    let release; native.schedule.mockImplementation(() => new Promise(r => { release=r; }));
    const m = await import('./background-gong.js');
    const start = m.scheduleBackgroundGongs(1795);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const pause = m.cancelBackgroundGongs('pause');
    native.getPending.mockResolvedValue({notifications:[{id:711800}]}); release();
    await Promise.all([start,pause]);
    expect(native.cancel.mock.calls.at(-1)[0].notifications.map(n=>n.id)).toContain(711800);
    const cue = native.schedule.mock.calls[0][0].notifications[0];
    expect(cue.sound).toBe('gong_2'); expect(cue.channelId).toBe('gong_v10_2');
  });
  it('retains foreground audio when native notifications are denied', async () => {
    native.checkPermissions.mockResolvedValue({display:'denied'});
    const m=await import('./background-gong.js');await m.scheduleBackgroundGongs(895);
    expect(native.schedule).not.toHaveBeenCalled();expect(m.shouldUseNativeGongs()).toBe(false);
  });
});
