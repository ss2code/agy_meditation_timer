import { describe,it,expect,vi,beforeEach } from 'vitest';
const hc=vi.hoisted(() => ({checkAvailability:vi.fn(),checkPermissions:vi.fn(),requestPermissions:vi.fn(),querySession:vi.fn()}));
vi.mock('./health-connect-service.js',()=>hc);
import { MockAdapter } from '../storage/mock-adapter.js';
import { refreshSessionTelemetry } from './telemetry-acquisition.js';
let storage;
const session={id:'ses_test',startTimestamp:'2026-10-07T00:00:00Z',endTimestamp:'2026-10-07T00:10:00Z',duration:600,hasTelemetry:false};
beforeEach(async()=>{vi.clearAllMocks(); storage=new MockAdapter(false); await storage.initialize(); await storage.saveSession({...session}); hc.checkAvailability.mockResolvedValue('available');hc.checkPermissions.mockResolvedValue({granted:true});});
describe('real telemetry acquisition',()=>{
 it('keeps a basic saved session pending when no watch data is present, never generates a fallback',async()=>{
  hc.querySession.mockResolvedValue({hr:[],hrv:[],source:'health_connect',readStatus:{hr:'empty'}});
  const result=await refreshSessionTelemetry(storage,session.id);expect(result.telemetryStatus).toBe('pending'); expect(result.hasTelemetry).toBe(false);
  expect(await storage.getTelemetry(session.id)).toEqual([]);
 });
 it('distinguishes failed reads from empty sync results',async()=>{
  hc.querySession.mockResolvedValue({hr:[],readStatus:{hr:'error'},errors:{hr:'Permission denied'}});
  expect((await refreshSessionTelemetry(storage,session.id)).telemetryStatus).toBe('error');
 });
 it('does not prompt during automatic retry',async()=>{
  hc.checkPermissions.mockResolvedValue({granted:false});
  expect((await refreshSessionTelemetry(storage,session.id)).telemetryStatus).toBe('permission_required'); expect(hc.requestPermissions).not.toHaveBeenCalled();
 });
 it('clips data to active intervals, reads RMSSD directly, and preserves concurrent reflection edits',async()=>{
  await storage.saveSession({...session,activeIntervals:[{startTimestamp:session.startTimestamp,endTimestamp:'2026-10-07T00:02:00Z'}]});
  hc.querySession.mockImplementation(async()=>{await storage.saveSession({...await storage.getSession(session.id),reflection:{feeling:'calm',note:'Saved while syncing'}});return {source:'health_connect',hr:[{timestamp:'2026-10-07T00:01:00Z',value:70},{timestamp:'2026-10-07T00:05:00Z',value:100}],hrv:[{timestamp:'2026-10-07T00:01:00Z',value:40}],hrvMetric:'rmssd',readStatus:{hr:'available'}};});
  const result=await refreshSessionTelemetry(storage,session.id); expect(result.insights.avgHRV).toBe(40);expect(result.insights.avgHR).toBe(70);
  expect(result.reflection.note).toBe('Saved while syncing'); expect((await storage.getTelemetry(session.id)).hr).toHaveLength(1);
 });
 it('preserves earlier real data when a later read fails',async()=>{
  await storage.saveSession({...session,hasTelemetry:true,telemetrySource:'health_connect',insights:{avgHR:70}});
  hc.querySession.mockRejectedValue(new Error('Disconnected'));
  const result=await refreshSessionTelemetry(storage,session.id);expect(result.insights.avgHR).toBe(70);expect(result.hasTelemetry).toBe(true);
 });
});
