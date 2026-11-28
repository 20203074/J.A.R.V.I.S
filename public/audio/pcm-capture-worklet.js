/**
 * AudioWorkletProcessor that resamples browser microphone audio (e.g. 48kHz Float32)
 * down to exact 16kHz Int16 mono PCM chunks for Gemini 3.8 Live API streaming.
 */
class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetSampleRate = options?.processorOptions?.targetSampleRate || 16000;
    this.chunkSamples = options?.processorOptions?.chunkSamples || 1024; // ~64ms at 16kHz
    this.ratio = sampleRate / this.targetSampleRate;
    this.buffer = new Int16Array(this.chunkSamples);
    this.writeOffset = 0;
    this.phase = 0;
    this.lastSample = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];

    // Linear resampling from native sampleRate -> 16kHz
    while (this.phase < channel.length) {
      const idx = Math.floor(this.phase);
      const frac = this.phase - idx;
      const s0 = idx === 0 ? this.lastSample : channel[idx - 1];
      const s1 = channel[idx];
      const sample = s0 + (s1 - s0) * frac;
      this.sumSq += sample * sample;

      const clamped = Math.max(-1, Math.min(1, sample));
      this.buffer[this.writeOffset++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

      if (this.writeOffset >= this.chunkSamples) {
        const out = this.buffer.slice(0);
        const rms = Math.sqrt(this.sumSq / this.chunkSamples);
        this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
        this.writeOffset = 0;
        this.sumSq = 0;
      }

      this.phase += this.ratio;
    }

    this.phase -= channel.length;
    this.lastSample = channel[channel.length - 1];
    return true;
  }
}

registerProcessor('pcm16-capture-processor', Pcm16CaptureProcessor);
