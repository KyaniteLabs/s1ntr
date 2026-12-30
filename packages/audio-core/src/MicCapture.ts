import { spawn, ChildProcess } from 'child_process';
const GRACE_PERIOD_MS = 5_000;
function getFfmpegArgs(platform: string): string[] {
  const deviceOverride = process.env.LIMINAL_MIC_DEVICE;
  if (platform === 'darwin') { return ['-f', 'avfoundation', '-i', deviceOverride || ':0']; }
  if (platform === 'linux') { return ['-f', 'alsa', '-i', deviceOverride || 'default']; }
  throw new Error(
    `--voice is not supported on platform "${platform}". Supported platforms: macOS, Linux.`
  );
}
function pcmToFloat32(pcmBuffer: Buffer): Float32Array {
  const samples = Math.floor(pcmBuffer.length / 2);
  const float32 = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const int16 = pcmBuffer.readInt16LE(i * 2);
    float32[i] = int16 / 32768;
  }
  return float32;
}
export async function captureMicAudio(): Promise<Float32Array> {
  const platform = process.platform;
  if (!process.stdin.isTTY) { throw new Error('--voice requires an interactive terminal (cannot use with piped input)'); }
  const ffmpegArgs = [...getFfmpegArgs(platform), '-f', 's16le', '-ac', '1', '-ar', '44100', '-v', 'quiet', 'pipe:1',];
  process.stdout.write('Recording... Press ENTER to stop.\n');
  const ffmpegProcess: ChildProcess = spawn('ffmpeg', ffmpegArgs, { stdio: ['ignore', 'pipe', 'pipe'], });
  const chunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  ffmpegProcess.stdout?.on('data', (chunk: Buffer) => { chunks.push(chunk); });
  ffmpegProcess.stderr?.on('data', (chunk: Buffer) => { stderrChunks.push(chunk); });
  return new Promise<Float32Array>((resolve, reject) => {
    let stoppedByUser = false;
    let forcedSigkill = false;
    let killTimer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      clearTimeout(timeoutId);
      if (killTimer) clearTimeout(killTimer);
      process.stdin.removeListener('data', onEnter);
      if (typeof process.stdin.pause === 'function') process.stdin.pause();
    };
    const killWithSigkill = () => {
      forcedSigkill = true;
      try {
        ffmpegProcess.kill('SIGKILL');
      } catch {
        // Process may already have exited
      }
    };
    const timeoutId = setTimeout(() => {
      cleanup();
      ffmpegProcess.kill('SIGTERM');
      killTimer = setTimeout(killWithSigkill, GRACE_PERIOD_MS);
      killTimer.unref?.();
      reject(new Error('Microphone recording timed out after 60 seconds'));
    }, 60_000);
    const onEnter = (data: Buffer) => {
      const str = data.toString();
      if (str.includes('\n') || str.includes('\r')) {
        if (stoppedByUser) return;
        stoppedByUser = true;
        clearTimeout(timeoutId);
        if (killTimer) clearTimeout(killTimer);
        process.stdin.removeListener('data', onEnter);
        ffmpegProcess.kill('SIGTERM');
        killTimer = setTimeout(killWithSigkill, GRACE_PERIOD_MS);
        killTimer.unref?.();
      }
    };
    process.stdin.on('data', onEnter);
    ffmpegProcess.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup();
      try {
        const expectedSignal = signal === 'SIGTERM' || (forcedSigkill && signal === 'SIGKILL');
        if (code === 0 || (stoppedByUser && (code === 255 || (code === null && expectedSignal)))) {
          const audio = pcmToFloat32(Buffer.concat(chunks));
          resolve(audio);
          return;
        }
        const stderrLine = Buffer.concat(stderrChunks).toString('utf8').split('\n')[0] ?? '';
        const stderrSuffix = stderrLine ? ` ${stderrLine}.` : '';
        const reason = code === null ? `signal ${signal ?? 'unknown'}` : `code ${code}`;
        reject(
          new Error(
            `ffmpeg exited with ${reason}.${stderrSuffix} Check that your microphone is connected and accessible.`
          )
        );
      } catch (err) { reject(err instanceof Error ? err : new Error(String(err))); }
    });
    ffmpegProcess.on('error', (err: Error) => { cleanup(); reject(err); });
  });
}
