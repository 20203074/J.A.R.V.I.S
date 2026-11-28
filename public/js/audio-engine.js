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

    // Local SpeechRecognition / Wake word state
    this.SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.wakeRecognition = null;
    this.localRecognition = null;
    this.wakeEnabled = false;
    this.localListening = false;
    this.localMuted = false;

    this._localRecToken = 0;
    this._localRestartTimer = null;
    this._localCallbacks = null;
    this._localNetworkErrors = 0;
    this._localSessionStartedAt = 0;
    this._localPausedForTts = false;
    this._ttsActive = false;
    this._ttsResumeTimer = null;
    this._ttsStartCheckTimer = null;
    this._ttsWatchdogTimer = null;

    this._wakeRecToken = 0;
    this._wakeRestartTimer = null;
    this._wakeNetworkErrors = 0;
    this._wakeSessionStartedAt = 0;

    this.freqScratch = new Uint8Array(64);
  }

  _describeSpeechError(errorCode) {
    switch (errorCode) {
      case 'not-allowed':
        return {
          fatal: true,
          message: '마이크 권한이 거부되었습니다. 브라우저 주소창 왼쪽 아이콘에서 마이크 권한을 허용한 뒤 다시 시도해 주세요.',
        };
      case 'service-not-allowed':
        return {
          fatal: true,
          message: '이 브라우저에서 Web Speech 음성 인식 서비스가 차단되어 있습니다. Chrome에서 실행하거나 ⚙ 설정에서 Gemini API 키를 연결해 주세요.',
        };
      case 'audio-capture':
        return {
          fatal: true,
          message: '사용 가능한 마이크를 찾지 못했습니다. Windows 마이크 연결 및 개인정보 설정을 확인해 주세요.',
        };
      case 'language-not-supported':
        return {
          fatal: true,
          message: '현재 브라우저가 한국어(ko-KR) 음성 인식을 지원하지 않습니다.',
        };
      case 'network':
        return {
          fatal: false,
          message: '브라우저 내장 음성 인식(Web Speech API) 서버에 연결할 수 없습니다. (Edge/Brave 또는 네트워크 제한 환경에서 자주 발생합니다.) Chrome에서 실행하거나, ⚙ 설정에서 Gemini API 키를 연결하면 브라우저 음성 인식 없이 직접 음성 대화가 가능합니다. 아래 텍스트 명령창은 바로 사용할 수 있습니다.',
        };
      default:
        return {
          fatal: false,
          message: `음성 인식 오류(${errorCode})가 발생했습니다.`,
        };
    }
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
    try {
      this.captureCtx = new AudioCtx();
      if (this.captureCtx.state === 'suspended') {
        await this.captureCtx.resume();
      }
      await this.captureCtx.audioWorklet.addModule('/audio/pcm-capture-worklet.js');
    } catch (err) {
      this.stopMic();
      throw err;
    }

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

    clearTimeout(this._ttsStartCheckTimer);
    clearTimeout(this._ttsWatchdogTimer);
    this._ttsActive = false;

    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.onSpeakingChange(false);
    }

    if (this._localPausedForTts) {
      this._finishTtsPause(180);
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
   * Automatically pauses local SpeechRecognition while speaking to prevent echo loops
   * and Windows audio-device switching errors.
   */
  speakLocalText(text) {
    if (!window.speechSynthesis || !text) return;

    this._ttsActive = true;
    this._pauseLocalForTts();
    clearTimeout(this._ttsStartCheckTimer);
    clearTimeout(this._ttsWatchdogTimer);
    clearTimeout(this._ttsResumeTimer);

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

    let started = false;
    let done = false;
    const onSpeechDone = () => {
      if (done) return;
      done = true;
      this._ttsActive = false;
      clearTimeout(this._ttsStartCheckTimer);
      clearTimeout(this._ttsWatchdogTimer);
      this.isSpeaking = false;
      this.onSpeakingChange(false);
      this._finishTtsPause(380);
    };

    utter.onstart = () => {
      started = true;
      clearTimeout(this._ttsStartCheckTimer);
      this.isSpeaking = true;
      this.onSpeakingChange(true);
    };
    utter.onend = onSpeechDone;
    utter.onerror = onSpeechDone;

    // If browser blocks TTS or no voice starts within 2s, release mic pause promptly
    this._ttsStartCheckTimer = setTimeout(() => {
      if (!started && !done && !window.speechSynthesis.speaking) {
        onSpeechDone();
      }
    }, 2000);

    // Watchdog in case Chromium drops SpeechSynthesisUtterance.onend
    const watchdogMs = Math.min(25000, Math.max(4500, text.length * 160 + 2500));
    this._ttsWatchdogTimer = setTimeout(() => {
      if (!done && !window.speechSynthesis.speaking) {
        onSpeechDone();
      }
    }, watchdogMs);

    window.speechSynthesis.speak(utter);
  }

  _pauseLocalForTts() {
    this._localPausedForTts = true;
    clearTimeout(this._ttsResumeTimer);
    clearTimeout(this._localRestartTimer);
    this._teardownLocalRecognitionInstance();
  }

  _finishTtsPause(delayMs = 380) {
    clearTimeout(this._ttsResumeTimer);
    this._ttsResumeTimer = setTimeout(() => {
      this._localPausedForTts = false;
      if (this.localListening && !this.localMuted) {
        this._spawnLocalRecognition();
      }
    }, delayMs);
  }

  _teardownLocalRecognitionInstance() {
    this._localRecToken += 1;
    if (this.localRecognition) {
      const old = this.localRecognition;
      this.localRecognition = null;
      old.onstart = null;
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
      try { old.abort(); } catch {}
    }
  }

  _scheduleLocalRestart(delayMs) {
    clearTimeout(this._localRestartTimer);
    if (!this.localListening || this.localMuted || this._localPausedForTts) return;
    this._localRestartTimer = setTimeout(() => {
      if (this.localListening && !this.localMuted && !this._localPausedForTts) {
        this._spawnLocalRecognition();
      }
    }, delayMs);
  }

  _spawnLocalRecognition() {
    if (!this.SpeechRec || !this.localListening || this.localMuted || this._localPausedForTts) {
      return false;
    }

    this._teardownLocalRecognitionInstance();
    const token = this._localRecToken;
    const callbacks = this._localCallbacks || {};

    const rec = new this.SpeechRec();
    rec.lang = 'ko-KR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let sessionErrored = false;
    let shouldStopAfterEnd = false;
    let restartDelayMs = 400;

    rec.onstart = () => {
      if (token !== this._localRecToken) return;
      this._localSessionStartedAt = Date.now();
      callbacks.onStateChange?.('listening');
    };

    rec.onresult = (event) => {
      if (token !== this._localRecToken || this._localPausedForTts || this.localMuted) return;
      this._localNetworkErrors = 0;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          const clean = transcript.trim();
          if (clean) callbacks.onFinal?.(clean);
        } else {
          interim += transcript;
        }
      }
      if (interim.trim()) callbacks.onInterim?.(interim.trim());
    };

    rec.onerror = (event) => {
      if (token !== this._localRecToken) return;
      const errCode = event?.error || 'unknown';

      // Normal silence or intentional pause/abort — never spam error logs
      if (errCode === 'no-speech' || errCode === 'aborted') {
        return;
      }

      sessionErrored = true;
      const info = this._describeSpeechError(errCode);

      if (info.fatal) {
        shouldStopAfterEnd = true;
        this.localListening = false;
        callbacks.onError?.(info.message, { code: errCode, fatal: true });
        return;
      }

      if (errCode === 'network') {
        // Only reset count if previous session stayed healthy for >5s
        if (this._localSessionStartedAt && Date.now() - this._localSessionStartedAt > 5000) {
          this._localNetworkErrors = 0;
        }
        this._localNetworkErrors += 1;

        if (this._localNetworkErrors <= 2) {
          restartDelayMs = this._localNetworkErrors * 1500;
          callbacks.onStateChange?.('reconnecting', `음성 인식 재연결 시도 중 (${this._localNetworkErrors}/2)...`);
        } else {
          shouldStopAfterEnd = true;
          this.localListening = false;
          callbacks.onError?.(info.message, { code: errCode, fatal: true });
        }
        return;
      }

      // Unknown transient error: retry once with backoff, then stop cleanly
      this._localNetworkErrors += 1;
      if (this._localNetworkErrors <= 2) {
        restartDelayMs = 1500;
      } else {
        shouldStopAfterEnd = true;
        this.localListening = false;
        callbacks.onError?.(info.message, { code: errCode, fatal: true });
      }
    };

    rec.onend = () => {
      if (token !== this._localRecToken) return;
      this.localRecognition = null;

      if (this._localSessionStartedAt && !sessionErrored && Date.now() - this._localSessionStartedAt > 5000) {
        this._localNetworkErrors = 0;
      }

      if (this.localListening && !shouldStopAfterEnd && !this.localMuted && !this._localPausedForTts) {
        this._scheduleLocalRestart(restartDelayMs);
      } else if (!this.localListening) {
        callbacks.onEnd?.();
      }
    };

    this.localRecognition = rec;
    try {
      rec.start();
      return true;
    } catch (err) {
      if (token !== this._localRecToken) return false;
      this.localRecognition = null;
      this._localNetworkErrors += 1;
      if (this._localNetworkErrors <= 2) {
        this._scheduleLocalRestart(600);
        return true;
      }
      this.localListening = false;
      callbacks.onError?.(`음성 인식을 시작하지 못했습니다: ${err.message}`, { code: 'start-failed', fatal: true });
      return false;
    }
  }

  /**
   * Local continuous Korean SpeechRecognition for Local Fallback Mode
   */
  startLocalSpeechRecognition({ onInterim, onFinal, onEnd, onError, onStateChange } = {}) {
    if (!this.SpeechRec) {
      onError?.('이 브라우저는 Web Speech API 음성 인식을 지원하지 않습니다. Chrome에서 실행하거나 텍스트 입력창을 사용해 주세요.', {
        code: 'unsupported',
        fatal: true,
      });
      return false;
    }
    this.stopLocalSpeechRecognition();
    this.localListening = true;
    this.localMuted = false;
    this._localNetworkErrors = 0;
    this._localCallbacks = { onInterim, onFinal, onEnd, onError, onStateChange };

    // If Jarvis greeting TTS is already active, stay armed and open mic cleanly right after TTS finishes
    if (this._ttsActive) {
      this._localPausedForTts = true;
      return true;
    }

    return this._spawnLocalRecognition();
  }

  setLocalMuted(muted) {
    this.localMuted = Boolean(muted);
    if (this.localMuted) {
      clearTimeout(this._localRestartTimer);
      this._teardownLocalRecognitionInstance();
    } else if (this.localListening && !this._localPausedForTts) {
      this._localNetworkErrors = 0;
      this._spawnLocalRecognition();
    }
  }

  stopLocalSpeechRecognition() {
    this.localListening = false;
    this.localMuted = false;
    this._localPausedForTts = false;
    clearTimeout(this._localRestartTimer);
    clearTimeout(this._ttsResumeTimer);
    this._teardownLocalRecognitionInstance();
  }

  _teardownWakeRecognitionInstance() {
    this._wakeRecToken += 1;
    if (this.wakeRecognition) {
      const old = this.wakeRecognition;
      this.wakeRecognition = null;
      old.onstart = null;
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
      try { old.abort(); } catch {}
    }
  }

  /**
   * Continuous Wake-Word listener ("자비스" / "jarvis")
   */
  startWakeWord(onWake, { onError } = {}) {
    if (!this.SpeechRec) return false;
    this.stopWakeWord();
    this.wakeEnabled = true;
    this._wakeNetworkErrors = 0;

    const spawnWake = () => {
      if (!this.wakeEnabled) return false;
      this._teardownWakeRecognitionInstance();
      const token = this._wakeRecToken;

      const rec = new this.SpeechRec();
      rec.lang = 'ko-KR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      let sessionErrored = false;
      let shouldStopAfterEnd = false;
      let restartDelayMs = 450;

      rec.onstart = () => {
        if (token !== this._wakeRecToken) return;
        this._wakeSessionStartedAt = Date.now();
      };

      rec.onresult = (event) => {
        if (token !== this._wakeRecToken || !this.wakeEnabled) return;
        this._wakeNetworkErrors = 0;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const text = (event.results[i][0]?.transcript || '').toLowerCase();
          if (/(자비스|자비|jarvis|헤이\s*자비스|hey\s*jarvis)/i.test(text)) {
            this.stopWakeWord();
            // Let browser finish releasing the recognition slot before starting active voice session
            setTimeout(() => onWake?.(), 260);
            return;
          }
        }
      };

      rec.onerror = (event) => {
        if (token !== this._wakeRecToken) return;
        const errCode = event?.error || 'unknown';
        if (errCode === 'no-speech' || errCode === 'aborted') return;

        sessionErrored = true;
        const info = this._describeSpeechError(errCode);

        if (info.fatal) {
          shouldStopAfterEnd = true;
          this.wakeEnabled = false;
          onError?.(info.message, { code: errCode, fatal: true });
          return;
        }

        if (this._wakeSessionStartedAt && Date.now() - this._wakeSessionStartedAt > 5000) {
          this._wakeNetworkErrors = 0;
        }
        this._wakeNetworkErrors += 1;

        if (this._wakeNetworkErrors <= 2) {
          restartDelayMs = this._wakeNetworkErrors * 1500;
        } else {
          shouldStopAfterEnd = true;
          this.wakeEnabled = false;
          onError?.(info.message, { code: errCode, fatal: true });
        }
      };

      rec.onend = () => {
        if (token !== this._wakeRecToken) return;
        this.wakeRecognition = null;

        if (this._wakeSessionStartedAt && !sessionErrored && Date.now() - this._wakeSessionStartedAt > 5000) {
          this._wakeNetworkErrors = 0;
        }

        if (this.wakeEnabled && !shouldStopAfterEnd) {
          clearTimeout(this._wakeRestartTimer);
          this._wakeRestartTimer = setTimeout(() => {
            if (this.wakeEnabled) spawnWake();
          }, restartDelayMs);
        }
      };

      this.wakeRecognition = rec;
      try {
        rec.start();
        return true;
      } catch (err) {
        if (token !== this._wakeRecToken) return false;
        this.wakeRecognition = null;
        this.wakeEnabled = false;
        onError?.(`호출어 대기 시작 실패: ${err.message}`, { code: 'start-failed', fatal: true });
        return false;
      }
    };

    return spawnWake();
  }

  stopWakeWord() {
    this.wakeEnabled = false;
    clearTimeout(this._wakeRestartTimer);
    this._teardownWakeRecognitionInstance();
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
