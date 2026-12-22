/**
 * Lightweight Web Audio API mastering chain targeting -14 LUFS integrated
 * loudness with true peak strictly below -1.0 dBTP.
 */

export const TARGET_INTEGRATED_LUFS = -14;
export const TRUE_PEAK_CEILING_DBTP = -1.0;
export const TARGET_AUDIO_BITRATE_BPS = 256_000;
export const TRUE_PEAK_LINEAR = Math.pow(10, TRUE_PEAK_CEILING_DBTP / 20); // ~0.89125

/** Create a smooth soft-knee ceiling transfer curve clamped to -1.0 dBTP. */
function buildSoftCeilingCurve(ceiling = TRUE_PEAK_LINEAR, size = 2048): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(size * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  const knee = ceiling * 0.88;
  const headroom = Math.max(0.001, ceiling - knee);
  for (let i = 0; i < size; i++) {
    const x = (i * 2) / (size - 1) - 1;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const shaped = knee + headroom * Math.tanh((ax - knee) / headroom);
      curve[i] = x < 0 ? -Math.min(ceiling, shaped) : Math.min(ceiling, shaped);
    }
  }
  return curve;
}

export interface MasterAudioChain {
  input: GainNode;
  compressor: DynamicsCompressorNode;
  limiter: DynamicsCompressorNode;
  makeupGain: GainNode;
  ceiling: WaveShaperNode;
  output: AudioNode;
  dispose: () => void;
}

/**
 * Attaches a gentle glue compressor + limiter + makeup gain + -1.0 dBTP
 * soft-knee ceiling suitable for live preview or OfflineAudioContext export.
 */
export function createMasterAudioChain(
  ctx: BaseAudioContext,
  makeupGainDb = 0,
): MasterAudioChain {
  const input = ctx.createGain();
  input.gain.value = 1.0;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 12;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.14;

  const makeupGain = ctx.createGain();
  makeupGain.gain.value = Math.pow(10, makeupGainDb / 20);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2.0;
  limiter.knee.value = 3;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;

  const ceiling = ctx.createWaveShaper();
  ceiling.curve = buildSoftCeilingCurve(TRUE_PEAK_LINEAR);
  ceiling.oversample = '4x';

  input.connect(compressor);
  compressor.connect(makeupGain);
  makeupGain.connect(limiter);
  limiter.connect(ceiling);

  return {
    input,
    compressor,
    limiter,
    makeupGain,
    ceiling,
    output: ceiling,
    dispose: () => {
      try {
        input.disconnect();
        compressor.disconnect();
        makeupGain.disconnect();
        limiter.disconnect();
        ceiling.disconnect();
      } catch {
        // ignore disconnected nodes
      }
    },
  };
}

/**
 * Lightweight pure-TS approximation of ITU-R BS.1770 integrated loudness
 * using a 100ms-hop / 400ms-window gated energy average with high-frequency
 * K-weighting pre-emphasis approximation.
 */
export function measureIntegratedLufsApprox(buffer: AudioBuffer): number {
  const channels = buffer.numberOfChannels;
  const len = buffer.length;
  const sr = buffer.sampleRate;
  if (channels === 0 || len === 0 || sr <= 0) return -70;

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  // Approximate BS.1770 K-weighting: simple 1-pole HP (~38 Hz) + gentle shelf boost
  const hpAlpha = Math.exp((-2 * Math.PI * 38) / sr);
  const blockSize = Math.max(256, Math.round(sr * 0.4));
  const hopSize = Math.max(128, Math.round(sr * 0.1));
  const blockEnergies: number[] = [];

  let prevX = new Float64Array(channels);
  let prevHp = new Float64Array(channels);

  for (let start = 0; start < len; start += hopSize) {
    const end = Math.min(len, start + blockSize);
    const count = end - start;
    if (count < hopSize * 0.5) break;

    let sumSq = 0;
    for (let c = 0; c < channels; c++) {
      const data = chData[c];
      let px = prevX[c];
      let ph = prevHp[c];
      let chSum = 0;
      for (let i = start; i < end; i++) {
        const x = data[i];
        const hp = hpAlpha * (ph + x - px);
        // Mild high-frequency presence weighting (~+2dB equivalent diff term)
        const kw = hp + 0.18 * (x - px);
        chSum += kw * kw;
        px = x;
        ph = hp;
      }
      prevX[c] = px;
      prevHp[c] = ph;
      sumSq += chSum / count;
    }

    const blockLufs = -0.691 + 10 * Math.log10(Math.max(1e-12, sumSq));
    if (blockLufs > -70) {
      blockEnergies.push(sumSq);
    }
  }

  if (blockEnergies.length === 0) return -70;

  const ungatedMean =
    blockEnergies.reduce((acc, e) => acc + e, 0) / blockEnergies.length;
  const ungatedLufs = -0.691 + 10 * Math.log10(Math.max(1e-12, ungatedMean));
  const relThreshold = ungatedLufs - 10;

  let gatedSum = 0;
  let gatedCount = 0;
  for (let i = 0; i < blockEnergies.length; i++) {
    const e = blockEnergies[i];
    const bLufs = -0.691 + 10 * Math.log10(Math.max(1e-12, e));
    if (bLufs > relThreshold) {
      gatedSum += e;
      gatedCount++;
    }
  }

  const finalMean = gatedCount > 0 ? gatedSum / gatedCount : ungatedMean;
  return -0.691 + 10 * Math.log10(Math.max(1e-12, finalMean));
}

export interface LoudnessMasterResult {
  inputLufs: number;
  gainDb: number;
  peakDbtp: number;
}

/**
 * Normalizes an AudioBuffer in-place toward -14 LUFS integrated loudness while
 * applying a smooth soft-knee tanh ceiling strictly <= -1.0 dBTP true peak.
 */
export function normalizeBufferToTargetLufs(
  buffer: AudioBuffer,
  targetLufs = TARGET_INTEGRATED_LUFS,
  maxTruePeakDb = TRUE_PEAK_CEILING_DBTP,
): LoudnessMasterResult {
  const inputLufs = measureIntegratedLufsApprox(buffer);
  const peakCeiling = Math.pow(10, maxTruePeakDb / 20);
  const linearKnee = peakCeiling * 0.88;
  const headroom = Math.max(0.001, peakCeiling - linearKnee);

  // Clamp boost/cut to [-12 dB, +12 dB] so near-silent clips never amplify noise floor
  const rawGainDb = inputLufs <= -65 ? 0 : targetLufs - inputLufs;
  const gainDb = Math.max(-12, Math.min(12, rawGainDb));
  const gainLin = Math.pow(10, gainDb / 20);

  let maxAbs = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const x = data[i] * gainLin;
      const ax = Math.abs(x);
      let out: number;
      if (ax <= linearKnee) {
        out = x;
      } else {
        const shaped = linearKnee + headroom * Math.tanh((ax - linearKnee) / headroom);
        const clamped = Math.min(peakCeiling, shaped);
        out = x < 0 ? -clamped : clamped;
      }
      data[i] = out;
      const ao = Math.abs(out);
      if (ao > maxAbs) maxAbs = ao;
    }
  }

  const peakDbtp = 20 * Math.log10(Math.max(1e-9, maxAbs));
  return { inputLufs, gainDb, peakDbtp };
}
