/**
 * J.A.R.V.I.S. Audio Engine
 * - 16kHz Int16 PCM mic capture via AudioWorklet
 * - 24kHz Int16 PCM gapless playback queue + barge-in interruption flush
 * - Dual FFT Analysers (input & output) for the 60fps Arc Reactor visualizer
 * - Browser SpeechRecognition / SpeechSynthesis for Local Mode & Wake Word
 * - Synthesized Stark HUD Sound Effects (zero external audio files needed)
 */

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToInt16Array(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(len / 2);
  const view = new DataView(bytes.buffer);
  const pcm = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    pcm[i] = view.getInt16(i * 2, true) / 32768;
  }
  return pcm;
}

export class JarvisAudioEngine {
  constructor({ onAudioChunk, onSpeakingChange, onMicLevel } = {}) {
    this.onAudioChunk = onAudioChunk || (() => {});
    this.onSpeakingChange = onSpeakingChange || (() => {});
    this.onMicLevel = onMicLevel || (() => {});

    this.captureCtx = null;
    this.playbackCtx = null;
    this.sfxCtx = null;

    this.micStream = null;
    this.workletNode = null;
    this.inputAnalyser = null;
    this.outputAnalyser = null;

    this.isMicActive = false;
    this.isMuted = false;
    this.isSpeaking = false;
    this.sfxEnabled = true;

    this.nextPlayTime = 0;
    this.activeSources = new Set();

    // Local SpeechRecognition / Wake word
    this.SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.wakeRecognition = null;
    this.localRecognition = null;
    this.wakeEnabled = false;
    this.localListening = false;

    this.freqScratch = new Uint8Array(64);
  }

  async ensurePlaybackContext() {
    if (!this.playbackCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.playbackCtx = new AudioCtx({ sampleRate: 24000 });
      this.outputAnalyser = this.playbackCtx.createAnalyser();
      this.outputAnalyser.fftSize = 128;
      this.outputAnalyser.smoothingTimeConstant = 0.72;
      this.outputAnalyser.connect(this.playbackCtx.destination);
    }
    if (this.playbackCtx.state === 'suspended') {
      await this.playbackCtx.resume();
    }
    return this.playbackCtx;
  }

  async startMic() {
    if (this.isMicActive) return true;
    await this.ensurePlaybackContext();

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.captureCtx = new AudioCtx();
    await this.captureCtx.audioWorklet.addModule('/audio/pcm-capture-worklet.js');

    const source = this.captureCtx.createMediaStreamSource(this.micStream);
    this.inputAnalyser = this.captureCtx.createAnalyser();
    this.inputAnalyser.fftSize = 128;
    this.inputAnalyser.smoothingTimeConstant = 0.75;

    this.workletNode = new AudioWorkletNode(this.captureCtx, 'pcm16-capture-processor', {
      processorOptions: {
        targetSampleRate: 16000,
        chunkSamples: 1024,
      },
    });

    this.workletNode.port.onmessage = (event) => {
      if (!this.isMicActive || this.isMuted) return;
      const { pcm, rms } = event.data;
      this.onMicLevel(rms);
      const b64 = arrayBufferToBase64(pcm);
      this.onAudioChunk(b64);
    };

    // Route through silent gain node so worklet processes without playing mic echo
    const zeroGain = this.captureCtx.createGain();
    zeroGain.gain.value = 0;

    source.connect(this.inputAnalyser);
    source.connect(this.workletNode);
    this.workletNode.connect(zeroGain);
    zeroGain.connect(this.captureCtx.destination);

    this.isMicActive = true;
    this.isMuted = false;
    return true;
  }

  stopMic() {
    this.isMicActive = false;
    this.isMuted = false;
    if (this.workletNode) {
      try { this.workletNode.disconnect(); } catch {}
      this.workletNode = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
    if (this.captureCtx) {
      try { this.captureCtx.close(); } catch {}
      this.captureCtx = null;
    }
    this.inputAnalyser = null;
  }

  setMuted(muted) {
    this.isMuted = Boolean(muted);
  }

  async playPcm24kBase64(base64) {
    const ctx = await this.ensurePlaybackContext();
    const floatSamples = base64ToInt16Array(base64);
    if (!floatSamples.length) return;

    const audioBuffer = ctx.createBuffer(1, floatSamples.length, 24000);
    audioBuffer.copyToChannel(floatSamples, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.outputAnalyser);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    if (!this.isSpeaking) {
      this.isSpeaking = true;
      this.onSpeakingChange(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.isSpeaking) {
        this.isSpeaking = false;
        this.nextPlayTime = 0;
        this.onSpeakingChange(false);
      }
    };

    source.start(startAt);
  }

  clearPlaybackQueue() {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;

    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.onSpeakingChange(false);
    }
  }

  /**
   * Returns 64 normalized frequency bins [0..1] for the Arc Reactor spectrum ring.
   */
  getSpectrumData() {
    const out = new Float32Array(64);
    const activeAnalyser = this.isSpeaking && this.outputAnalyser
      ? this.outputAnalyser
      : (this.isMicActive && !this.isMuted && this.inputAnalyser ? this.inputAnalyser : null);

    if (activeAnalyser) {
      activeAnalyser.getByteFrequencyData(this.freqScratch);
      for (let i = 0; i < 64; i++) {
        out[i] = this.freqScratch[i] / 255;
      }
    } else if (this.isSpeaking) {
      // Synthetic smooth harmonic envelope when local speechSynthesis is speaking
      const t = performance.now() * 0.009;
      for (let i = 0; i < 64; i++) {
        out[i] = Math.max(0.08, 0.35 + 0.35 * Math.sin(t + i * 0.38) * Math.cos(t * 0.6 - i * 0.14));
      }
    }
    return out;
  }

  /**
   * Local TTS fallback via Web Speech API (used in Local Mode)
   */
  speakLocalText(text) {
    if (!window.speechSynthesis || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'ko-KR';
    utter.rate = 1.04;
    utter.pitch = 0.88;

    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => /ko/i.test(v.lang) && /InJoon|Google|Hyunsu|Male/i.test(v.name)) ||
      voices.find((v) => /ko/i.test(v.lang));
    if (preferred) utter.voice = preferred;

    utter.onstart = () => {
      this.isSpeaking = true;
      this.onSpeakingChange(true);
    };
    utter.onend = () => {
      this.isSpeaking = false;
      this.onSpeakingChange(false);
    };
    utter.onerror = () => {
      this.isSpeaking = false;
      this.onSpeakingChange(false);
    };
    window.speechSynthesis.speak(utter);
  }

  /**
   * Local single/continuous Korean SpeechRecognition for Local Fallback Mode
   */
  startLocalSpeechRecognition({ onInterim, onFinal, onEnd, onError }) {
    if (!this.SpeechRec) {
      onError?.('이 브라우저는 Web Speech API 음성 인식을 지원하지 않습니다.');
      return false;
    }
    this.stopLocalSpeechRecognition();
    this.localListening = true;

    const rec = new this.SpeechRec();
    rec.lang = 'ko-KR';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          onFinal?.(transcript.trim());
        } else {
          interim += transcript;
        }
      }
      if (interim) onInterim?.(interim.trim());
    };

    rec.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        onError?.(`음성 인식 오류: ${event.error}`);
      }
    };

    rec.onend = () => {
      if (this.localListening) {
        try { rec.start(); } catch {}
      } else {
        onEnd?.();
      }
    };

    this.localRecognition = rec;
    try {
      rec.start();
      return true;
    } catch (err) {
      this.localListening = false;
      onError?.(err.message);
      return false;
    }
  }

  stopLocalSpeechRecognition() {
    this.localListening = false;
    if (this.localRecognition) {
      try { this.localRecognition.stop(); } catch {}
      this.localRecognition = null;
    }
  }

  /**
   * Continuous Wake-Word listener ("자비스" / "jarvis")
   */
  startWakeWord(onWake) {
    if (!this.SpeechRec) return false;
    this.stopWakeWord();
    this.wakeEnabled = true;

    const rec = new this.SpeechRec();
    rec.lang = 'ko-KR';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const text = event.results[i][0].transcript.toLowerCase();
        if (/(자비스|자비|jarvis|헤이\s*자비스|hey\s*jarvis)/i.test(text)) {
          this.stopWakeWord();
          onWake?.();
          return;
        }
      }
    };

    rec.onend = () => {
      if (this.wakeEnabled) {
        setTimeout(() => {
          if (this.wakeEnabled) {
            try { rec.start(); } catch {}
          }
        }, 350);
      }
    };

    this.wakeRecognition = rec;
    try {
      rec.start();
      return true;
    } catch {
      this.wakeEnabled = false;
      return false;
    }
  }

  stopWakeWord() {
    this.wakeEnabled = false;
    if (this.wakeRecognition) {
      try { this.wakeRecognition.stop(); } catch {}
      this.wakeRecognition = null;
    }
  }

  /**
   * Subtle synthesized Stark HUD UI sound effects
   */
  playSfx(kind = 'connect') {
    if (!this.sfxEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!this.sfxCtx) this.sfxCtx = new AudioCtx();
      if (this.sfxCtx.state === 'suspended') this.sfxCtx.resume();
      const ctx = this.sfxCtx;
      const now = ctx.currentTime;

      const beep = (freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.08, delay = 0) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freqStart, now + delay);
        osc.frequency.exponentialRampToValueAtTime(freqEnd, now + delay + duration);
        gain.gain.setValueAtTime(0.0001, now + delay);
        gain.gain.exponentialRampToValueAtTime(gainPeak, now + delay + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + duration + 0.02);
      };

      if (kind === 'connect') {
        beep(320, 640, 0.16, 'sine', 0.07, 0);
        beep(640, 960, 0.22, 'triangle', 0.06, 0.11);
      } else if (kind === 'disconnect') {
        beep(620, 260, 0.24, 'sine', 0.06, 0);
      } else if (kind === 'tool') {
        beep(880, 1320, 0.09, 'sine', 0.045, 0);
        beep(1320, 1560, 0.09, 'sine', 0.035, 0.07);
      } else if (kind === 'protocol') {
        beep(220, 880, 0.28, 'sawtooth', 0.04, 0);
        beep(440, 660, 0.22, 'sine', 0.05, 0.12);
      } else if (kind === 'alarm') {
        beep(880, 880, 0.16, 'sine', 0.09, 0);
        beep(1174, 1174, 0.18, 'sine', 0.09, 0.2);
        beep(1318, 1318, 0.26, 'sine', 0.09, 0.42);
      }
    } catch {
      // ignore audio context restrictions before gesture
    }
  }
}
