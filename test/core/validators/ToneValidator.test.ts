import { describe, it, expect } from 'vitest';
import { ToneValidator } from '../../../src/core/validators/ToneValidator.js';

describe('ToneValidator', () => {
  describe('validate', () => {
    it('should validate valid Tone.js code with Synth', () => {
      const code = `
const synth = new Tone.Synth().toDestination();
synth.triggerAttackRelease("C4", "8n");
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should validate valid Tone.js code with multiple synths', () => {
      const code = `
const synth = new Tone.PolySynth(Tone.Synth).toDestination();
const membrane = new Tone.MembraneSynth().toDestination();
const metal = new Tone.MetalSynth().toDestination();

synth.triggerAttackRelease(["C4", "E4", "G4"], "4n");
membrane.triggerAttackRelease("C2", "8n");
metal.triggerAttackRelease("32n");
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should validate Tone.js code with effects', () => {
      const code = `
const reverb = new Tone.Reverb(2).toDestination();
const delay = new Tone.FeedbackDelay("8n", 0.5).connect(reverb);
const synth = new Tone.Synth().connect(delay);

synth.triggerAttackRelease("A4", "4n");
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should validate Tone.js code with Transport', () => {
      const code = `
const synth = new Tone.Synth().toDestination();

const loop = new Tone.Loop(time => {
  synth.triggerAttackRelease("C4", "8n", time);
}, "4n").start(0);

Tone.Transport.start();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('rejects an import statement: the shell runs the piece in a classic script', () => {
      const code = `
import * as Tone from 'tone';

const synth = new Tone.AMSynth().toDestination();
synth.triggerAttackRelease("C4", "4n");
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors.join(' ')).toMatch(/invalid JavaScript syntax/);
    });

    it('rejects a top-level return (a truncated-repair tail, ds1017/v16-rain-drone)', () => {
      const code = `if (!started) return;
const synth = new Tone.Synth().toDestination();
stopBtn.disabled = true;`;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors.join(' ')).toMatch(/return/i);
    });

    it('accepts return inside a function', () => {
      const code = `function tick() { if (!started) return; synth.triggerAttackRelease('C4', '8n'); }
const synth = new Tone.Synth().toDestination();`;

      expect(ToneValidator.validate(code).errors.join(' ')).not.toMatch(/invalid JavaScript syntax/);
    });

    it('should reject code without Tone reference', () => {
      const code = `
const synth = { triggerAttackRelease: () => {} };
synth.triggerAttackRelease("C4", "4n");
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Tone.js code must reference Tone object or import from "tone"');
    });

    it('should reject empty code', () => {
      const result = ToneValidator.validate('');
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Code is empty');
    });

    it('should reject invalid Tone.js classes', () => {
      const code = `
const synth = new Tone.InvalidSynth();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain("Tone.js: Invalid class 'Tone.InvalidSynth'");
    });

    it('should detect Tone.Reverberator hallucination', () => {
      const code = `
const reverb = new Tone.Reverberator();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain("Tone.js: Invalid API - did you mean 'Tone.Reverb'?");
    });

    it('should detect Tone.DrivingPattern hallucination', () => {
      const code = `
const pattern = new Tone.DrivingPattern();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain("Tone.js: Invalid API - did you mean 'Tone.Pattern or Tone.Loop'?");
    });

    it('should validate code with Transport reference and connected output', () => {
      const code = `
const synth = new Tone.Synth().toDestination();
Tone.Transport.start();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
    });

    it('should validate FM Synthesis', () => {
      const code = `
const fmSynth = new Tone.FMSynth().toDestination();
fmSynth.triggerAttackRelease("C4", "2n");
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
    });

    it('should validate complex Tone.js composition', () => {
      const code = `
const reverb = new Tone.Reverb({ decay: 4, wet: 0.5 }).toDestination();
const filter = new Tone.Filter(800, "lowpass").connect(reverb);
const chorus = new Tone.Chorus(4, 2.5, 0.5).connect(filter);
const synth = new Tone.PolySynth(Tone.Synth).connect(chorus);

const sequence = new Tone.Sequence((time, note) => {
  synth.triggerAttackRelease(note, "8n", time);
}, ["C4", "E4", "G4", "B4"], "4n").start(0);

Tone.Transport.bpm.value = 120;
Tone.Transport.start();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should reject scheduled Tone parts that are never started', () => {
      const code = `
const synth = new Tone.PolySynth(Tone.Synth).toDestination();
const melody = new Tone.Part((time, note) => {
  synth.triggerAttackRelease(note, "16n", time);
}, [{ time: "0:0", note: "C3" }]);
melody.loop = true;
Tone.Transport.start();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Tone.js: Scheduled Tone.Part "melody" is never started; call melody.start(0) before Tone.Transport.start()');
    });

    it('should accept started scheduled events with dollar signs in variable names', () => {
      const code = `
const synth = new Tone.Synth().toDestination();
const seq$ = new Tone.Sequence((time, note) => {
  synth.triggerAttackRelease(note, "8n", time);
}, ["C4", "E4"], "4n").start(0);
Tone.Transport.start();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should accept long generated inline scheduled events that start after a large config block', () => {
      const longConfig = Array.from({ length: 90 }, (_, index) => `{ time: "0:${index % 4}", note: "C4" }`).join(',\n');
      const code = `
const synth = new Tone.Synth().toDestination();
const sequence = new Tone.Sequence((time, note) => {
  synth.triggerAttackRelease(note.note, "8n", time);
}, [
${longConfig}
], "4n").start(0);
Tone.Transport.start();
      `;

      const result = ToneValidator.validate(code);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });
  });

  describe('getMinSize', () => {
    it('should return 100 bytes as minimum size', () => {
      expect(ToneValidator.getMinSize()).toBe(100);
    });
  });

  describe('singletons and bad arguments that threw at runtime (v2r1: 26 tone runs)', () => {
    it.each([
      ['new Tone.Transport()', 'const t = new Tone.Transport();\nt.start();'],
      ['new Tone.Destination()', 'const d = new Tone.Destination();'],
      ['Tone.Transport() as a function', 'Tone.Transport();'],
      ['Tone.Destination() as a function', 'const d = Tone.Destination();'],
    ])('rejects %s and points at the singleton', (_name, body) => {
      const result = ToneValidator.validate(`const s = new Tone.Synth().toDestination();\n${body}`);
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toMatch(/singleton/i);
    });

    it('rejects a waveform name passed to setValueAtTime', () => {
      const result = ToneValidator.validate(
        'const o = new Tone.Oscillator().toDestination();\no.frequency.setValueAtTime("sine", 0);');
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toMatch(/setValueAtTime/);
    });

    it('still accepts the singletons used as the docs show', () => {
      const result = ToneValidator.validate(
        'const s = new Tone.Synth().toDestination();\nTone.Transport.scheduleRepeat((t) => s.triggerAttackRelease("C4", "8n", t), "4n");\nTone.Transport.start();\nTone.Destination.volume.value = -6;\no.frequency.setValueAtTime(440, 0);'.replace('o.frequency', 's.frequency'));
      expect(result.errors).toEqual([]);
    });
  });
});
