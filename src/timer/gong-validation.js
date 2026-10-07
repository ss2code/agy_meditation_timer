// Included only in dev / validation builds. Advances elapsed time without waiting
// 90 minutes and verifies actual Web Audio scheduling or native alarm delivery.
import { Capacitor } from '@capacitor/core';
import { startTimer, setElapsedTime, discardTimer, hasActiveSession, gong } from './timer.js';
import { observeNativeCues, logGongDiagnostic } from './background-gong.js';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function runAcceleratedGongCheck(report) {
    if(hasActiveSession()) throw new Error('Finish the current session first.');
    const native=Capacitor.isNativePlatform(),received=[];
    const unsubscribe=native ? observeNativeCues(c=>received.push(c)) : ()=>{};
    const oldHook=gong.onStrikeScheduled;
    let strikes=[];
    if(!native) gong.onStrikeScheduled=t=>strikes.push(t);
    startTimer();
    try {
        for(const expected of [1,2,3,4,5,6]) {
            const seconds=expected*900;
            strikes=[];
            setElapsedTime(seconds-5);
            report(`Checking ${seconds/60} minutes · expecting ${expected} ${expected===1?'strike':'strikes'}…`);
            const deadline=Date.now()+20_000;
            while(Date.now()<deadline && !(native ? received.some(c=>c.elapsedSec===seconds) : strikes.length===expected)) await delay(100);
            if(native) {
                const delivered=received.find(c=>c.elapsedSec===seconds);
                if(!delivered || delivered.strikes!==expected) throw new Error(`Native cue ${seconds/60} min was not delivered correctly.`);
            } else {
                if(strikes.length!==expected || strikes.some((t,i)=>i && Math.abs(t-strikes[0]-i*7)>.01)) throw new Error(`Audio cue ${seconds/60} min has incorrect strikes.`);
            }
            logGongDiagnostic(`VALIDATED ${native?'native':'Web Audio'} ${seconds/60}min: ${expected} strikes`);
            report(`${seconds/60} minutes: ${expected} strikes verified. Letting the sound finish…`);
            await delay((15+(expected-1)*7)*1000+500);
        }
        report('PASS · 15m: 1 strike · 30m: 2 · 45m: 3 · 60m: 4 · 75m: 5 · 90m: 6. No diagnostic session saved.');
    } finally { unsubscribe();gong.onStrikeScheduled=oldHook;await discardTimer(); }
}
