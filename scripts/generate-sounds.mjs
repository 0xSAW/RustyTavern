// SPDX-License-Identifier: AGPL-3.0-or-later
// Original RustyTavern notification synthesis. Run with node scripts/generate-sounds.mjs.
// No recordings, samples, network access or dependencies.
import { writeFileSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const rate = 48000;
const tau = Math.PI * 2;
// Start, frequency Hz, attack and decay in seconds, gain, initial pitch
// offset Hz, glide time. Integrate the exponential glide for continuous phase.
const cues = {
    drop: [
        [0, 715, .009, .054, 1, -390, .023],
        [.003, 1430, .006, .028, .13, -780, .023],
    ],
    wood: [
        [0, 423, .004, .046, 1, 36, .008],
        [0, 1136, .003, .023, .44],
        [0, 2012, .002, .012, .15],
    ],
    crystal: [
        [0, 794, .013, .119, .85],
        [0, 798, .014, .099, .32],
        [0, 1927, .006, .048, .18],
        [0, 2932, .007, .032, .045],
    ],
    bubbles: [
        [0, 493, .007, .036, .8, -200, .017],
        [.108, 739, .009, .052, 1, -260, .021],
    ],
    velvet: [
        [0, 349, .032, .105, 1],
        [.017, 523, .038, .096, .66],
        [.032, 698, .043, .075, .24],
    ],
    feather: [
        [0, 880, .014, .052, .65, 65, .029],
        [.092, 659, .022, .081, 1, 42, .031],
        [.092, 1318, .016, .049, .12, 84, .031],
    ],
};

for (const [name, voices] of Object.entries(cues)) {
    const length = Math.ceil(rate * Math.max(...voices.map(([s,,a,d]) => s+a+6*d)));
    const samples = new Float64Array(length);
    for (const [start, hz, attack, decay, gain, bend=0, glide=.01] of voices) {
        for (let i = Math.round(start*rate); i < length; i++) {
            const t = i/rate-start;
            const phase = hz*t - bend*glide*Math.expm1(-t/glide);
            const envelope = Math.sin(Math.min(1,t/attack)*tau/4)**2
                * Math.exp(-Math.max(0,t-attack)/decay);
            samples[i] += gain*envelope*Math.sin(tau*phase);
        }
    }
    let energy = 0, peak = 0;
    for (let i=0; i<length; i++) {
        samples[i] *= Math.min(1,(length-1-i)/(.025*rate));
        energy += samples[i]**2;
        peak = Math.max(peak,Math.abs(samples[i]));
    }
    // Match short-term energy with a conservative peak ceiling.
    const scale = Math.min(.32/peak, .105*Math.sqrt(.1*rate/energy));
    const wav = Buffer.alloc(44+2*length);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4);
    wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
    wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
    wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2,28);
    wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
    wav.write('data',36); wav.writeUInt32LE(length*2,40);
    samples.forEach((x,i)=>wav.writeInt16LE(Math.round(x*scale*32767),44+i*2));
    assert(peak*scale > .1 && peak*scale <= .321);
    assert(wav.readInt16LE(44) === 0 && wav.readInt16LE(wav.length-2) === 0);
    const file = new URL('../crates/st-desktop/ui/sounds/' + name + '.wav', import.meta.url);
    if (process.argv.includes('--write')) writeFileSync(file, wav);
    else assert.ok(readFileSync(file).equals(wav), name + ' differs from the bundled sound');
    console.log(name, Math.round(length/rate*1000),'ms');
}
