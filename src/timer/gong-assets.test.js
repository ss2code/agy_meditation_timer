import { describe,it,expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SAMPLE_RATE } from '../../scripts/generate-gong.mjs';
describe('packaged Android gong audio', () => {
  it.each([1,2,3,4,5,6])('contains exactly %i audible strike attacks seven seconds apart', count => {
    const wav = readFileSync(new URL(`../../android/app/src/main/res/raw/${count===1 ? 'gong' : `gong_${count}`}.wav`,import.meta.url));
    expect(wav.toString('ascii',0,4)).toBe('RIFF'); expect(wav.readUInt32LE(24)).toBe(SAMPLE_RATE);
    const seconds = wav.readUInt32LE(40)/2/SAMPLE_RATE;
    expect(seconds).toBe(15+(count-1)*7);
    const energy = sec => { let sum=0; for(let i=0;i<SAMPLE_RATE/4;i++) { const x=wav.readInt16LE(44+2*(Math.floor(sec*SAMPLE_RATE)+i));sum+=x*x; } return sum/(SAMPLE_RATE/4); };
    const attacks=[];
    for(let s=1;s<seconds-1;s++) if(energy(s) > energy(s-.5)*4) attacks.push(s);
    // The first attack starts at zero; subsequent attacks have a substantial
    // energy increase over the decaying preceding strike.
    expect(energy(.1)).toBeGreaterThan(1e6);
    expect(attacks).toEqual(Array.from({length:count-1},(_,i)=>(i+1)*7));
  });
});
