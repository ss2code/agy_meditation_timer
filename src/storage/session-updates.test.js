import {describe,it,expect} from 'vitest';
import {updateStoredSession} from './session-updates.js';
describe('concurrent session field updates',()=>{
 it('retains saved reflections during a slow telemetry read-modify-write',async()=>{
  let record={id:'s',duration:30};let unblock,entered;
  const readStarted=new Promise(resolve=>{entered=resolve;});
  const storage={getSession:async()=>{const snapshot={...record};if(!unblock)await new Promise(r=>{unblock=r;entered();});return snapshot;},saveSession:async next=>{record=next;}};
  const sync=updateStoredSession(storage,'s',{insights:{avgHRV:40}});
  await readStarted;const reflection=updateStoredSession(storage,'s',{reflection:{feeling:'calm',note:'Keep me'}});
  unblock();await Promise.all([sync,reflection]);
  expect(record.reflection.note).toBe('Keep me');expect(record.insights.avgHRV).toBe(40);
 });
 it('does not resurrect a deleted session',async()=>{const storage={getSession:async()=>null,saveSession:()=>{throw new Error('must not save');}};expect(await updateStoredSession(storage,'missing',{duration:5})).toBeNull();});
});
