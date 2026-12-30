export function audioCapturePageInit(maxSamples: number): void {
  const audioCaptureData: number[] = [];
  (window as unknown as { __audioCaptureData: number[] }).__audioCaptureData = audioCaptureData;
  const audioCaptureWarnings: string[] = [];
  (window as unknown as { __audioCaptureWarnings: string[] }).__audioCaptureWarnings = audioCaptureWarnings;
  const audioCaptureCounters = { ctor: 0, setup: 0, taps: 0, proc: 0, connects: 0, factories: 0 };
  (window as unknown as { __audioCaptureCounters: typeof audioCaptureCounters }).__audioCaptureCounters = audioCaptureCounters;
  const OriginalAudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!OriginalAudioContext) return;
  const captureSinks = new WeakMap<BaseAudioContext, ScriptProcessorNode>();
  let owner: ScriptProcessorNode | null = null;
  let ownerSoundSamples = 0;
  let handedOff = false;
  const drains = new WeakSet<AudioNode>();
  const nodeProto = window.AudioNode?.prototype;
  if (nodeProto) {
    const connect = nodeProto.connect;
    const disconnect = nodeProto.disconnect;
    nodeProto.connect = function (target: AudioNode | AudioParam, ...ports: number[]) {
      const result = Reflect.apply(connect, this, [target, ...ports]);
      audioCaptureCounters.connects += 1;
      const sink = captureSinks.get(this.context);
      if (sink && target === this.context.destination && !drains.has(this)) {
        Reflect.apply(connect, this, [sink, ports[0] ?? 0]);
        audioCaptureCounters.taps += 1;
      }
      return result;
    };
    nodeProto.disconnect = function (...args: unknown[]) {
      const result = Reflect.apply(disconnect, this, args);
      const sink = captureSinks.get(this.context);
      if (sink && (args.length === 0 || args[0] === this.context.destination)) {
        try { Reflect.apply(disconnect, this, [sink]); } catch { /* already detached */ }
      }
      return result;
    };
  }
  const captureDestinations: MediaStreamAudioDestinationNode[] = [];
  (window as unknown as { __audioCaptureDestinations: MediaStreamAudioDestinationNode[] }).__audioCaptureDestinations = captureDestinations;
  (window as unknown as { AudioContext: typeof AudioContext }).AudioContext = class extends OriginalAudioContext {
    private _captureDestination: MediaStreamAudioDestinationNode | null = null;
    private _scriptProcessor: ScriptProcessorNode | null = null;
    constructor(contextOptions?: AudioContextOptions) {
      super(contextOptions);
      audioCaptureCounters.ctor += 1;
      this._setupCapture();
    }
    private _setupCapture(): void {
      try {
        this._captureDestination = this.createMediaStreamDestination();
        captureDestinations.push(this._captureDestination);
        audioCaptureCounters.setup += 1;
        this._scriptProcessor = this.createScriptProcessor(4096, 1, 1);
        captureSinks.set(this, this._scriptProcessor);
        audioCaptureCounters.proc += 1;
        const captureData = audioCaptureData;
        const ctxRate = this.sampleRate > 0 ? this.sampleRate : 44100;
        const cap = Math.ceil(maxSamples * ctxRate / 44100);
        this._scriptProcessor.onaudioprocess = (event: AudioProcessingEvent) => {
          const inputData = event.inputBuffer.getChannelData(0);
          const self = this._scriptProcessor;
          if (self !== owner || ownerSoundSamples < 2) {
            let audible = 0;
            for (const sample of inputData) {
              if (sample !== 0 && ++audible === 2) break;
            }
            if (!owner && audible > 0) owner = self;
            if (owner !== self) {
              if (audible === 0) return;
              if (!handedOff && ownerSoundSamples === 1 && audible >= 2) {
                owner = self;
                ownerSoundSamples = 0;
                handedOff = true;
                captureData.length = 0;
              } else {
                (window as unknown as { __audioCaptureIncomplete?: boolean }).__audioCaptureIncomplete = true;
                return;
              }
            }
            ownerSoundSamples += audible;
          }
          let i = 0;
          if (captureData.length === 0) {
            while (i < inputData.length && inputData[i] === 0) i += 1;
            if (i < inputData.length) { (window as unknown as { __audioCaptureRate: number }).__audioCaptureRate = ctxRate; }
          }
          for (; i < inputData.length && captureData.length < cap; i += 1) captureData.push(inputData[i]);
        };
        const tapOut = super.createGain();
        drains.add(tapOut);
        tapOut.gain.value = 0;
        this._scriptProcessor.connect(tapOut);
        tapOut.connect(this.destination);
      } catch (e) {
        audioCaptureWarnings.push(`Audio capture setup failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };
  if ((window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) {
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      = (window as unknown as { AudioContext: typeof AudioContext }).AudioContext;
  }
  let lastRawToneContext: AudioContext | null = null;
  const hookTone = () => {
    const Tone = (window as unknown as { Tone?: { context: { rawContext: AudioContext } } }).Tone;
    if (!Tone?.context) return;
    const raw = Tone.context.rawContext as (AudioContext & { __liminalCapture?: boolean }) | undefined;
    if (!raw || raw.__liminalCapture || raw === lastRawToneContext) return;
    lastRawToneContext = raw;
    try {
      const NewContext = (window as unknown as { AudioContext: typeof AudioContext }).AudioContext;
      const newCtx = new NewContext();
      (newCtx as unknown as { __liminalCapture: boolean }).__liminalCapture = true;
      Tone.context.rawContext = newCtx;
    } catch { /* read-only setter — nothing to steer */ }
  };
  hookTone();
  setInterval(hookTone, 100);
  // Strudel/Tone compatibility (tempo globals, Pattern no-ops, sample
  // banks) lives in the shared music runtime, injected beside this script
  // (#1732). This init only taps audio.
}
