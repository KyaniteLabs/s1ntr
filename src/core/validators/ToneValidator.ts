import { isAlreadyWrapped, parseJsFast } from './types.js';
export interface ToneValidationResult { valid: boolean; errors: string[]; }
export class ToneValidator {
  private static readonly VALID_TONE_CLASSES = new Set([
    'Transport', 'Destination', 'Master', 'Listener', 'Context', 'Draw', 'Tone',
    'Oscillator', 'PulseOscillator', 'PWMOscillator', 'FatOscillator', 'AMOscillator', 'FMOscillator',
    'OmniOscillator', 'LFO',
    'AMSynth', 'FMSynth', 'MonoSynth', 'PolySynth', 'Synth', 'MembraneSynth',
    'MetalSynth', 'NoiseSynth', 'DuoSynth', 'PluckSynth', 'GrainSynth', 'Sampler', 'Player', 'GrainPlayer',
    'Noise', 'Microphone', 'UserMedia',
    'Reverb', 'Delay', 'FeedbackDelay', 'PingPongDelay',
    'Distortion', 'Chebyshev', 'BitCrusher', 'WaveShaper',
    'Chorus', 'Phaser', 'Tremolo', 'Vibrato', 'Tremolo', 'AutoPanner',
    'Filter', 'EQ3', 'AutoFilter', 'LowpassCombFilter', 'HighpassCombFilter',
    'Compressor', 'Limiter', 'Gate', 'MultibandCompressor', 'MidSideCompressor',
    'Panner', 'Panner3D', 'StereoWidener', 'JCReverb', 'Convolver',
    'PitchShift', 'FrequencyShifter',
    'Gain', 'Volume', 'CrossFade', 'StereoFeedbackEffect', 'StereoEffect', 'Effect',
    'Envelope', 'AmplitudeEnvelope', 'FrequencyEnvelope', 'ScaledEnvelope',
    'Analyser', 'Meter', 'FFT', 'Waveform', 'DCMeter',
    'Signal', 'Multiply', 'Add', 'Subtract', 'Abs', 'Negate', 'Pow', 'Divide', 'Modulo', 'Max', 'Min', 'Clip', 'Scale', 'Pow',
    'Param', 'Timeline', 'Clock', 'Emitter', 'TimelineState',
    'Instrument', 'Monophonic', 'Polyphonic',
    'Loop', 'Part', 'Pattern', 'Sequence', 'Event', 'ToneEvent',
    'Pattern',
    'Transport', 'TransportTime', 'Ticks', 'Time', 'Frequency', 'Midi', 'BarsBeatsSixteenths',
    'PanVol', 'Panner', 'Panner3D', 'Merge', 'Split', 'Mono', 'Solo', 'Channel', 'Master',
    'ToneAudioBuffer', 'ToneAudioBuffers', 'Buffer', 'Buffers',
    'Interval', 'Timeout', 'Draw', 'Context', 'OfflineContext',
    'TimeBase', 'FrequencyClass', 'TransportTimeClass',
  ]);
  private static readonly HALLUCINATIONS = [
    { pattern: /Tone\.Reverberator/, suggestion: 'Tone.Reverb' },
    { pattern: /Tone\.DrivingPattern/, suggestion: 'Tone.Pattern or Tone.Loop' },
    { pattern: /Tone\.ReverbNode/, suggestion: 'Tone.Reverb' },
    { pattern: /Tone\.Echo/, suggestion: 'Tone.FeedbackDelay or Tone.PingPongDelay' },
    { pattern: /Tone\.Sound/, suggestion: 'Tone.Player or Tone.Synth' },
    { pattern: /Tone\.Play/, suggestion: 'Tone.Transport.start() or synth.triggerAttackRelease()' },
    { pattern: /Tone\.Lfo\b/, suggestion: 'Tone.LFO' },
    { pattern: /\.startAttack\s*\(/, suggestion: 'lfo.start()' },
    { pattern: /\.setFrequency\s*\(/, suggestion: 'lfo.frequency.value = ...' },
  ];
  private static readonly FILTERLESS_INSTRUMENTS = new Set(['Synth', 'PolySynth', 'AMSynth', 'FMSynth', 'MembraneSynth', 'MetalSynth', 'NoiseSynth', 'DuoSynth', 'PluckSynth', 'Sampler', 'Player', 'GrainPlayer',]);
  static validate(code: string): ToneValidationResult {
    const errors: string[] = [];
    const trimmed = code.trim();
    if (!trimmed) {
      errors.push('Code is empty');
      return { valid: false, errors };
    }
    errors.push(...this.validateJavaScriptSyntax(trimmed));
    errors.push(...this.validateStructure(trimmed));
    errors.push(...this.validateToneReferences(trimmed));
    errors.push(...this.validateHallucinations(trimmed));
    errors.push(...this.validateRuntimeShapes(trimmed));
    errors.push(...this.validateGraphSemantics(trimmed));
    return { valid: errors.length === 0, errors };
  }
  private static validateJavaScriptSyntax(code: string): string[] {
    if (isAlreadyWrapped(code)) return [];
    try {
      parseJsFast(code, { sourceType: 'script' });
      return [];
    } catch (error) {
      return [`Tone.js code has invalid JavaScript syntax: ${error instanceof Error ? error.message : String(error)}`];
    }
  }
  private static validateStructure(code: string): string[] {
    const errors: string[] = [];
    const hasTone = /\bTone\./.test(code) || /import.*['"]tone['"]/.test(code);
    if (!hasTone) { errors.push('Tone.js code must reference Tone object or import from "tone"'); }
    return errors;
  }
  private static validateToneReferences(code: string): string[] {
    const errors: string[] = [];
    const classMatches = code.matchAll(/new\s+Tone\.(\w+)/g);
    for (const match of classMatches) {
      const className = match[1];
      if (!this.VALID_TONE_CLASSES.has(className)) {
        errors.push(`Tone.js: Invalid class 'Tone.${className}'`);
      }
    }
    return errors;
  }
  private static validateRuntimeShapes(code: string): string[] {
    const errors: string[] = [];
    const singletons = /\b(?:new\s+)?Tone\.(Transport|Destination|Draw|Listener)\s*\(/g;
    for (const match of code.matchAll(singletons)) {
      errors.push(`Tone.js: Tone.${match[1]} is a singleton instance, not a class or function — `
        + `use Tone.${match[1]} directly (e.g. Tone.${match[1]}.${match[1] === 'Transport' ? 'start()' : match[1] === 'Destination' ? 'volume.value = -6' : 'schedule(...)'}) or Tone.get${match[1]}()`);
    }
    if (/\.setValueAtTime\s*\(\s*["'`][a-z]+["'`]/i.test(code)) {
      errors.push('Tone.js: setValueAtTime(value, time) needs a number as its value; ' + 'set a waveform with oscillator.type = "sine" instead');
    }
    return errors;
  }
  private static validateHallucinations(code: string): string[] {
    const errors: string[] = [];
    for (const { pattern, suggestion } of this.HALLUCINATIONS) {
      if (pattern.test(code)) {
        errors.push(`Tone.js: Invalid API - did you mean '${suggestion}'?`);
      }
    }
    return errors;
  }
  private static collectInstrumentNames(code: string, classNames: Set<string>): Set<string> {
    const names = new Set<string>();
    for (const match of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+Tone\.(\w+)/g)) {
      if (classNames.has(match[2])) names.add(match[1]);
    }
    return names;
  }
  private static validateGraphSemantics(code: string): string[] {
    const errors: string[] = [];
    const filterless = this.collectInstrumentNames(code, this.FILTERLESS_INSTRUMENTS);
    for (const match of code.matchAll(/([A-Za-z_$][\w$]*)\s*\.\s*filter\b/g)) {
      if (filterless.has(match[1])) {
        errors.push(`Tone.js: "${match[1]}" does not expose .filter; create Tone.Filter and connect through it`);
        break;
      }
    }
    const polySynths = this.collectInstrumentNames(code, new Set(['PolySynth']));
    for (const match of code.matchAll(/([A-Za-z_$][\w$]*)\s*\.\s*detune\s*\.\s*value\b/g)) {
      if (polySynths.has(match[1])) {
        errors.push(`Tone.js: Do not mutate "${match[1]}.detune.value" directly on PolySynth; use set({ detune }) or an explicit LFO target`);
        break;
      }
    }
    if (/\.filter\.lfo\b/.test(code)) { errors.push('Tone.js: Invalid LFO target .filter.lfo; connect LFO to an explicit Tone.Filter frequency parameter'); }
    if (/new\s+Tone\.PolySynth\s*\(\s*["']/.test(code)) { errors.push('Tone.js: Tone.PolySynth constructor should receive a synth class/config object, not an oscillator type string'); }
    for (const match of code.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+Tone\.(Part|Sequence|Loop|Pattern)\b/g)) {
      const name = match[1];
      const escapedName = this.escapeRegExp(name);
      const afterNew = (match.index ?? 0) + match[0].length;
      const openIdx = code.indexOf('(', afterNew);
      let startsInline = false;
      if (openIdx !== -1) {
        let depth = 0;
        for (let i = openIdx; i < code.length; i += 1) {
          const ch = code[i];
          if (ch === '(') depth += 1;
          else if (ch === ')') {
            depth -= 1;
            if (depth === 0) {
              startsInline = /^\s*\.start\s*\(/.test(code.slice(i + 1, i + 24));
              break;
            }
          }
        }
      }
      const startsLater = new RegExp(`\\b${escapedName}\\.start\\s*\\(`).test(code);
      if (!startsInline && !startsLater) {
        const kind = match[0].match(/Tone\.(Part|Sequence|Loop|Pattern)/)?.[1] ?? 'event';
        errors.push(`Tone.js: Scheduled Tone.${kind} "${name}" is never started; call ${name}.start(0) before Tone.Transport.start()`);
      }
    }
    if (!/\.(?:toDestination|connect|chain|fan|toMaster)\s*\(/.test(code)) { errors.push('Tone.js: connect your synth/source to output using .toDestination() or .connect()'); }
    return errors;
  }
  private static escapeRegExp(value: string): string {
    return value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  }
  static getMinSize(): number { return 100; }
}
