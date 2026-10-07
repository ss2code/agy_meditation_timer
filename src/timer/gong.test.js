import {describe,it,expect,vi} from 'vitest';
import {Gong} from './gong.js';
describe('gong cancellation',()=>{
 it('does not schedule strikes after Pause while audio is resuming',async()=>{
  const gong=new Gong();let resume;
  gong.ctx={state:'suspended',resume:()=>new Promise(r=>{resume=r;}),currentTime:0};
  gong.init=()=>{};gong._playOnce=vi.fn();
  const playing=gong.play(3);gong.stop();resume();await playing;
  expect(gong._playOnce).not.toHaveBeenCalled();
 });
 it('stops all already scheduled strike sources',()=>{
  const gong=new Gong();const a={stop:vi.fn()},b={stop:vi.fn()};gong.sources.add(a);gong.sources.add(b);gong.stop();
  expect(a.stop).toHaveBeenCalledOnce();expect(b.stop).toHaveBeenCalledOnce();expect(gong.sources.size).toBe(0);
 });
});
