#!/usr/bin/env node
// Generate complete 1–6 strike notification cues. One alarm avoids Doze's
// per-app throttle on individual strike alarms. Run: node scripts/generate-gong.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const SAMPLE_RATE = 22050;
export function renderGongWav(strikes) {
  const length = SAMPLE_RATE * (15 + (strikes-1)*7);
  const pcm = new Float32Array(length);
  for (let strike = 0; strike < strikes; strike++) {
    const offset = strike*7*SAMPLE_RATE;
    for (let i=0; i<15*SAMPLE_RATE; i++) {
      const t = i/SAMPLE_RATE;
      let sample = 0;
      [1,2,2.76,5.40].forEach((h,j) => { sample += [1,.45,.25,.08][j]*Math.exp(-.3*t)*Math.sin(2*Math.PI*196*h*t); });
      const envelope = t<.08 ? t/.08 : Math.exp(-.1*(t-.08));
      pcm[offset+i] += sample*envelope*.4;
    }
  }
  const buf = Buffer.alloc(44+length*2);
  buf.write('RIFF',0);buf.writeUInt32LE(36+length*2,4);buf.write('WAVE',8);buf.write('fmt ',12);
  buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);
  buf.writeUInt32LE(SAMPLE_RATE,24);buf.writeUInt32LE(SAMPLE_RATE*2,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);
  buf.write('data',36);buf.writeUInt32LE(length*2,40);
  for(let i=0;i<length;i++) buf.writeInt16LE(Math.round(Math.max(-1,Math.min(1,pcm[i]))*32767),44+i*2);
  return buf;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = join(dirname(fileURLToPath(import.meta.url)), '../android/app/src/main/res/raw');
  mkdirSync(output,{recursive:true});
  for(let strikes=1;strikes<=6;strikes++) {
    const file = join(output,strikes === 1 ? 'gong.wav' : `gong_${strikes}.wav`);
    writeFileSync(file,renderGongWav(strikes)); console.log(`Generated ${file}`);
  }
}
