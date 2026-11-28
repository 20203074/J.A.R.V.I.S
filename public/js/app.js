import { JarvisAudioEngine } from './audio-engine.js';
import { ArcReactorRenderer } from './reactor-canvas.js';

const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 32; // r=32 -> ~201.06

const els = {
  connectionPill: document.getElementById('connection-pill'),
  connectionLabel: document.getElementById('connection-label'),
  hudClock: document.getElementById('hud-clock'),
  hudDate: document.getElementById('hud-date'),
  weatherPill: document.getElementById('weather-pill'),
  weatherText: document.getElementById('weather-text'),
  protoBtns: document.querySelectorAll('.proto-btn'),
  btnSfx: document.getElementById('btn-sfx'),
  btnSettings: document.getElementById('btn-settings'),
  apikeyBadge: document.getElementById('apikey-badge'),

  hostLabel: document.getElementById('host-label'),
  gaugeCpu: document.getElementById('gauge-cpu'),
  valCpu: document.getElementById('val-cpu'),
  gaugeRam: document.getElementById('gauge-ram'),
  valRam: document.getElementById('val-ram'),
  subRam: document.getElementById('sub-ram'),
  gaugeDisk: document.getElementById('gauge-disk'),
  valDisk: document.getElementById('val-disk'),
  subDisk: document.getElementById('sub-disk'),
  gaugeBat: document.getElementById('gauge-bat'),
  valBat: document.getElementById('val-bat'),
  subBat: document.getElementById('sub-bat'),
  coreBars: document.getElementById('core-bars'),
  netSpeed: document.getElementById('net-speed'),
  specCpu: document.getElementById('spec-cpu'),
  specGpu: document.getElementById('spec-gpu'),
  specUptime: document.getElementById('spec-uptime'),

  visionPanel: document.getElementById('vision-panel'),
  visionModeTag: document.getElementById('vision-mode-tag'),
  visionVideo: document.getElementById('vision-video'),
  visionCanvas: document.getElementById('vision-capture-canvas'),
  btnStopVision: document.getElementById('btn-stop-vision'),

  modelTag: document.getElementById('model-tag'),
  voiceTag: document.getElementById('voice-tag'),
  reactorContainer: document.getElementById('reactor-container'),
  reactorCanvas: document.getElementById('reactor-canvas'),
  reactorStateCode: document.getElementById('reactor-state-code'),
  reactorStateSub: document.getElementById('reactor-state-sub'),
  subtitleRole: document.getElementById('subtitle-role'),
  subtitleText: document.getElementById('subtitle-text'),

  btnPower: document.getElementById('btn-power'),
  btnPowerLabel: document.getElementById('btn-power-label'),
  btnMic: document.getElementById('btn-mic'),
  btnCamera: document.getElementById('btn-camera'),
  btnScreen: document.getElementById('btn-screen'),
  btnWake: document.getElementById('btn-wake'),
  btnInterrupt: document.getElementById('btn-interrupt'),

  commandForm: document.getElementById('command-form'),
  commandInput: document.getElementById('command-input'),
  commsLog: document.getElementById('comms-log'),
  btnClearLog: document.getElementById('btn-clear-log'),

  timersPanel: document.getElementById('timers-panel'),
  timersList: document.getElementById('timers-list'),
  taskForm: document.getElementById('task-form'),
  taskInput: document.getElementById('task-input'),
  taskList: document.getElementById('task-list'),
  taskCountTag: document.getElementById('task-count-tag'),

  settingsModal: document.getElementById('settings-modal'),
  settingsForm: document.getElementById('settings-form'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  btnCancelSettings: document.getElementById('btn-cancel-settings'),
  cfgApikey: document.getElementById('cfg-apikey'),
  btnClearKey: document.getElementById('btn-clear-key'),
  cfgApikeyStatus: document.getElementById('cfg-apikey-status'),
  cfgModel: document.getElementById('cfg-model'),
  cfgVoice: document.getElementById('cfg-voice'),
  cfgUsername: document.getElementById('cfg-username'),
  cfgCity: document.getElementById('cfg-city'),
  cfgThinking: document.getElementById('cfg-thinking'),
  thinkingRow: document.getElementById('thinking-row'),
  cfgSearch: document.getElementById('cfg-search'),
};

const appState = {
  ws: null,
  wsReady: false,
  config: null,
  liveConnected: false,
  localVoiceMode: false,
  micMuted: false,
  visionStream: null,
  visionInterval: null,
  visionKind: null, // 'camera' | 'screen'
  timers: [],
  pendingClearKey: false,
  transcriptBuf: { role: null, text: '' },
};

// --- Utilities ---

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nowTimeStr() {
  return new Date().toLocaleTimeString('ko-KR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function wsSend(payload) {
  if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
    appState.ws.send(JSON.stringify(payload));
  }
}

// --- Audio Engine & Arc Reactor Visualizer ---

const audioEngine = new JarvisAudioEngine({
  onAudioChunk: (base64Pcm) => {
    if (appState.liveConnected) {
      wsSend({ type: 'audio_chunk', data: base64Pcm });
    }
  },
  onSpeakingChange: (speaking) => {
    if (speaking) {
      setReactorUI('speaking', 'SPEAKING', '자비스 응답 출력 중');
    } else if (appState.liveConnected) {
      setReactorUI('listening', 'LIVE LISTENING', '음성 스트림 수신 중 — 자유롭게 말씀하세요');
    } else if (appState.localVoiceMode) {
      if (appState.micMuted) {
        setReactorUI('local', 'TEXT READY', '텍스트 명령 대기 중 (마이크 버튼으로 음성 재시도)');
      } else {
        setReactorUI('local', 'LOCAL VOICE', '로컬 음성 명령 대기 중');
      }
    } else {
      setReactorUI('standby', 'STANDBY', '아크 리액터를 클릭하여 기동');
    }
  },
});

const reactor = new ArcReactorRenderer(els.reactorCanvas, () => audioEngine.getSpectrumData());

function setReactorUI(state, codeText, subText) {
  reactor.setState(state);
  els.reactorStateCode.textContent = codeText;
  els.reactorStateSub.textContent = subText;
}

function setSubtitle(roleLabel, text) {
  els.subtitleRole.textContent = roleLabel;
  els.subtitleText.textContent = text;
}

function appendLog(kind, title, body, extraClass = '') {
  const div = document.createElement('div');
  div.className = `log-entry ${kind} ${extraClass}`.trim();
  div.innerHTML = `
    <div class="log-meta">
      <span>${escapeHtml(title)}</span>
      <span>${nowTimeStr()}</span>
    </div>
    <div class="log-body">${escapeHtml(body)}</div>
  `;
  els.commsLog.appendChild(div);
  els.commsLog.scrollTop = els.commsLog.scrollHeight;
}

function flushTranscriptBuffer() {
  const { role, text } = appState.transcriptBuf;
  const clean = text.trim();
  if (role && clean) {
    appendLog(role, role === 'user' ? 'USER (VOICE)' : 'J.A.R.V.I.S.', clean);
  }
  appState.transcriptBuf = { role: null, text: '' };
}

function handleLiveTranscript(role, chunk, finished) {
  if (appState.transcriptBuf.role && appState.transcriptBuf.role !== role) {
    flushTranscriptBuffer();
  }
  appState.transcriptBuf.role = role;
  appState.transcriptBuf.text += chunk;
  setSubtitle(role === 'user' ? 'USER (LIVE MIC)' : 'J.A.R.V.I.S.', appState.transcriptBuf.text.trim());
  if (finished) {
    flushTranscriptBuffer();
  }
}

// --- HUD Protocol Switcher ---

function applyProtocol(protocol, notifyServer = false) {
  const valid = ['standard', 'combat', 'stealth'].includes(protocol) ? protocol : 'standard';
  document.documentElement.setAttribute('data-protocol', valid);
  for (const btn of els.protoBtns) {
    btn.classList.toggle('active', btn.dataset.protocol === valid);
  }
  if (notifyServer) {
    audioEngine.playSfx('protocol');
    fetch('/api/protocol', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocol: valid }),
    }).catch(() => {});
  }
}

// --- Clock & Weather ---

function updateClock() {
  const now = new Date();
  els.hudClock.textContent = now.toLocaleTimeString('ko-KR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  els.hudDate.textContent = now.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
}
updateClock();
setInterval(updateClock, 1000);

function renderWeather(w) {
  if (!w || w.error) {
    els.weatherText.textContent = '기상 오프라인';
    return;
  }
  els.weatherText.textContent = `${w.city} ${w.tempC}°C · ${w.condition}`;
}

async function refreshWeather() {
  els.weatherText.textContent = '기상 스캔 중...';
  try {
    const res = await fetch('/api/weather');
    const data = await res.json();
    renderWeather(data);
  } catch {
    els.weatherText.textContent = '기상 연결 실패';
  }
}

// --- Telemetry Renderer ---

function setGauge(circleEl, valEl, percent) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const offset = GAUGE_CIRCUMFERENCE * (1 - clamped / 100);
  circleEl.style.strokeDashoffset = offset.toFixed(2);
  valEl.textContent = String(clamped);
}

function formatUptime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

function renderTelemetry(t) {
  if (!t || !t.cpu) return;
  setGauge(els.gaugeCpu, els.valCpu, t.cpu.percent);
  setGauge(els.gaugeRam, els.valRam, t.memory?.percent || 0);
  setGauge(els.gaugeDisk, els.valDisk, t.disk?.percent || 0);
  setGauge(els.gaugeBat, els.valBat, t.battery?.percent ?? 100);

  if (t.memory) {
    els.subRam.textContent = `${t.memory.usedGb}/${t.memory.totalGb} GB`;
  }
  if (t.disk && t.disk.totalGb) {
    els.subDisk.textContent = `${t.disk.mount} ${t.disk.usedGb}/${t.disk.totalGb}G`;
  }
  if (t.battery) {
    els.subBat.textContent = t.battery.hasBattery
      ? (t.battery.isCharging ? 'CHARGING' : 'BATTERY')
      : 'AC POWER';
  }

  if (Array.isArray(t.cpu.cores) && t.cpu.cores.length) {
    if (els.coreBars.childElementCount !== t.cpu.cores.length) {
      els.coreBars.innerHTML = t.cpu.cores.map(() => '<div class="core-bar"></div>').join('');
    }
    const bars = els.coreBars.children;
    for (let i = 0; i < t.cpu.cores.length; i++) {
      bars[i].style.height = `${Math.max(10, t.cpu.cores[i])}%`;
    }
  }

  if (t.network) {
    els.netSpeed.textContent = `↓ ${t.network.downKbps} KB/s · ↑ ${t.network.upKbps} KB/s`;
  }
  if (t.static) {
    els.hostLabel.textContent = t.static.hostname.toUpperCase();
    els.specCpu.textContent = t.static.cpuBrand;
    els.specGpu.textContent = t.static.gpuModel;
  }
  els.specUptime.textContent = formatUptime(t.uptimeSec);
}

// --- Memory / Tasks Renderer ---

function renderMemory(memory) {
  if (!memory) return;
  if (memory.protocol) {
    applyProtocol(memory.protocol, false);
  }

  const tasks = Array.isArray(memory.tasks) ? memory.tasks : [];
  const activeCount = tasks.filter((t) => !t.done).length;
  els.taskCountTag.textContent = `${activeCount} ACTIVE`;

  if (!tasks.length) {
    els.taskList.innerHTML = '<div class="log-entry system">대기 중인 임무가 없습니다.</div>';
    return;
  }

  els.taskList.innerHTML = tasks
    .map(
      (t) => `
      <div class="task-item ${t.done ? 'done' : ''}" data-id="${escapeHtml(t.id)}">
        <button class="task-check" data-action="toggle" title="완료 전환">${t.done ? '✓' : ''}</button>
        <span class="task-title">${escapeHtml(t.title)}</span>
        <button class="task-del" data-action="delete" title="삭제">✕</button>
      </div>`
    )
    .join('');
}

// --- Live Countdown Timers ---

function addTimer(timerPayload) {
  appState.timers.push({
    ...timerPayload,
    fired: false,
  });
  renderTimers();
}

function renderTimers() {
  const now = Date.now();
  if (!appState.timers.length) {
    els.timersPanel.classList.add('hidden');
    return;
  }
  els.timersPanel.classList.remove('hidden');

  els.timersList.innerHTML = appState.timers
    .map((tmr) => {
      const remMs = Math.max(0, tmr.endsAt - now);
      const remSec = Math.ceil(remMs / 1000);
      const mins = Math.floor(remSec / 60);
      const secs = remSec % 60;
      const clock = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      const pct = Math.max(0, Math.min(100, (remMs / (tmr.durationSec * 1000)) * 100));

      if (remMs <= 0 && !tmr.fired) {
        tmr.fired = true;
        audioEngine.playSfx('alarm');
        const msg = `${tmr.label} 타이머가 완료되었습니다!`;
        appendLog('system', 'TIMER ALERT', msg);
        setSubtitle('TIMER COMPLETE', msg);
        if (!appState.liveConnected) {
          audioEngine.speakLocalText(msg);
        }
      }

      return `
        <div class="timer-card" data-timer-id="${escapeHtml(tmr.id)}">
          <div class="timer-top">
            <span>${escapeHtml(tmr.label)}</span>
            <div>
              <span class="timer-countdown">${remMs <= 0 ? 'DONE' : clock}</span>
              <button class="task-del" data-dismiss-timer="${escapeHtml(tmr.id)}" title="닫기">✕</button>
            </div>
          </div>
          <div class="timer-progress">
            <div class="timer-progress-fill" style="width:${pct.toFixed(1)}%"></div>
          </div>
        </div>
      `;
    })
    .join('');
}
setInterval(renderTimers, 500);

// --- Config & Settings Modal ---

function applyPublicConfig(cfg) {
  appState.config = cfg;
  els.apikeyBadge.className = `apikey-dot ${cfg.hasApiKey ? 'ok' : 'warn'}`;
  els.apikeyBadge.title = cfg.hasApiKey ? 'Gemini API 키 연결됨' : 'API 키 미설정 (로컬 모드)';
  els.modelTag.textContent = cfg.hasApiKey
    ? `ENGINE: ${cfg.model.toUpperCase()}`
    : 'ENGINE: LOCAL VOICE FALLBACK';
  els.voiceTag.textContent = `VOICE: ${(cfg.voice || 'CHARON').toUpperCase()}`;

  // Populate select options
  if (Array.isArray(cfg.availableModels)) {
    els.cfgModel.innerHTML = cfg.availableModels
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
      .join('');
    els.cfgModel.value = cfg.model;
  }
  if (Array.isArray(cfg.availableVoices)) {
    els.cfgVoice.innerHTML = cfg.availableVoices
      .map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.label)}</option>`)
      .join('');
    els.cfgVoice.value = cfg.voice;
  }

  els.cfgUsername.value = cfg.userName || '사장님';
  els.cfgCity.value = cfg.city || 'Seoul';
  els.cfgThinking.value = cfg.thinkingLevel || 'low';
  els.cfgSearch.checked = Boolean(cfg.enableGoogleSearch);
  els.cfgApikeyStatus.textContent = cfg.hasApiKey
    ? `저장된 키: ${cfg.apiKeyMasked} (Gemini 3.8 Live 사용 가능)`
    : '현재 API 키가 없습니다. Google AI Studio에서 키를 발급받아 입력하세요.';
  els.thinkingRow.style.opacity = cfg.model === 'gemini-3.8-live-extended-thinking' ? '1' : '0.65';
}

function openSettingsModal() {
  appState.pendingClearKey = false;
  els.cfgApikey.value = '';
  if (appState.config) applyPublicConfig(appState.config);
  els.settingsModal.classList.remove('hidden');
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

// --- Connection & Voice Lifecycle ---

function updatePowerControls() {
  const active = appState.liveConnected || appState.localVoiceMode;
  els.btnPower.classList.toggle('active', active);
  els.btnPowerLabel.textContent = active ? '연결 해제' : '자비스 기동';
  els.btnMic.disabled = !active;
  els.btnMic.classList.toggle('muted', appState.micMuted);
  els.btnMic.querySelector('span').textContent = appState.micMuted ? '음소거됨' : '마이크';

  if (appState.liveConnected) {
    els.connectionPill.className = 'status-pill live';
    els.connectionLabel.textContent = 'GEMINI 3.8 LIVE';
  } else if (appState.localVoiceMode) {
    els.connectionPill.className = 'status-pill local';
    els.connectionLabel.textContent = 'LOCAL VOICE';
  } else {
    els.connectionPill.className = 'status-pill standby';
    els.connectionLabel.textContent = 'STANDBY';
  }
}

function startLocalVoiceChannel() {
  return audioEngine.startLocalSpeechRecognition({
    onInterim: (txt) => setSubtitle('USER (LISTENING...)', txt),
    onFinal: (txt) => {
      if (!txt) return;
      setSubtitle('USER', txt);
      appendLog('user', 'USER (VOICE)', txt);
      wsSend({ type: 'text_input', text: txt });
    },
    onStateChange: (state, detail) => {
      if (!appState.localVoiceMode || audioEngine.isSpeaking) return;
      if (state === 'reconnecting') {
        setReactorUI('local', 'RECONNECTING', detail || '음성 인식 재연결 중...');
      } else if (state === 'listening') {
        appState.micMuted = false;
        updatePowerControls();
        setReactorUI('local', 'LOCAL VOICE', '로컬 음성 명령 수신 중 — "시스템 진단", "날씨", "전투 모드" 등을 말해보세요');
      }
    },
    onError: (msg, meta = {}) => {
      appendLog('system', 'VOICE NOTICE', msg);
      if (meta.fatal && appState.localVoiceMode) {
        appState.micMuted = true;
        updatePowerControls();
        setSubtitle('LOCAL TEXT MODE', msg);
        setReactorUI('local', 'TEXT READY', '음성 인식 일시 중단 — 마이크 버튼으로 재시도하거나 아래에 입력');
      }
    },
  });
}

async function powerOnJarvis() {
  audioEngine.stopWakeWord();
  els.btnWake.classList.remove('active');

  if (appState.config?.hasApiKey) {
    // Full Gemini 3.8 Live real-time bidirectional voice mode
    setReactorUI('connecting', 'INITIALIZING', 'Gemini 3.8 Live 신경망 연결 중...');
    audioEngine.playSfx('connect');
    try {
      await audioEngine.startMic();
    } catch (err) {
      appendLog('system', 'MIC ERROR', `마이크 권한을 허용해 주세요: ${err.message}`);
      setSubtitle('MIC ERROR', '브라우저에서 마이크 권한이 필요합니다.');
      setReactorUI('standby', 'MIC BLOCKED', '마이크 권한을 허용 후 다시 시도하세요');
      return;
    }
    wsSend({ type: 'live_connect' });
  } else {
    // Instant Local Fallback Voice Mode (works out of the box with 0 API key!)
    appState.localVoiceMode = true;
    appState.micMuted = false;
    audioEngine.playSfx('connect');
    updatePowerControls();
    setReactorUI('local', 'LOCAL VOICE', '로컬 음성 명령 수신 중 — "시스템 진단", "날씨", "전투 모드" 등을 말해보세요');
    appendLog(
      'system',
      'LOCAL MODE ACTIVE',
      'Gemini API 키가 미설정되어 로컬 음성 비서 모드로 기동했습니다. 설정(⚙)에서 API 키를 등록하면 Gemini 3.8 Live 초저지연 대화와 비전이 활성화됩니다.'
    );
    // Start greeting TTS first; local speech recognition automatically waits until TTS ends to prevent echo
    audioEngine.speakLocalText(`자비스 로컬 시스템 기동 완료. 말씀하십시오, ${appState.config?.userName || '사장님'}.`);

    const started = startLocalVoiceChannel();
    if (!started) {
      appState.micMuted = true;
      updatePowerControls();
      setSubtitle('LOCAL TEXT MODE', '음성 인식이 지원되지 않아 텍스트 명령 모드로 대기합니다.');
    }
  }
}

function powerOffJarvis() {
  audioEngine.stopMic();
  audioEngine.stopLocalSpeechRecognition();
  audioEngine.clearPlaybackQueue();
  stopVisionStream();

  if (appState.liveConnected) {
    wsSend({ type: 'live_disconnect' });
  }
  appState.liveConnected = false;
  appState.localVoiceMode = false;
  appState.micMuted = false;

  audioEngine.playSfx('disconnect');
  updatePowerControls();
  setReactorUI('standby', 'STANDBY', '아크 리액터를 클릭하여 기동');
  setSubtitle('J.A.R.V.I.S.', '대기 모드로 전환되었습니다.');
}

// --- Optical Vision (Webcam / Screen Share -> 1 FPS JPEG to Gemini Live) ---

async function startVisionStream(kind) {
  if (!appState.config?.hasApiKey) {
    appendLog('system', 'VISION REQUIRES LIVE API', '웹캠 및 화면 공유 분석은 Gemini API 키 연결 후 사용할 수 있습니다.');
    openSettingsModal();
    return;
  }

  // Toggle off if already active with the same kind
  if (appState.visionKind === kind) {
    stopVisionStream();
    return;
  }
  stopVisionStream();

  try {
    const stream =
      kind === 'camera'
        ? await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 } })
        : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 } });

    appState.visionStream = stream;
    appState.visionKind = kind;

    els.visionVideo.srcObject = stream;
    els.visionPanel.classList.remove('hidden');
    els.visionModeTag.textContent = kind === 'camera' ? 'WEBCAM · 1 FPS' : 'SCREEN · 1 FPS';
    els.btnCamera.classList.toggle('active', kind === 'camera');
    els.btnScreen.classList.toggle('active', kind === 'screen');

    // Auto-connect Live API if not yet connected
    if (!appState.liveConnected) {
      await powerOnJarvis();
    }

    stream.getVideoTracks()[0].onended = () => stopVisionStream();

    const ctx = els.visionCanvas.getContext('2d');
    appState.visionInterval = setInterval(() => {
      if (!appState.liveConnected || !els.visionVideo.videoWidth) return;
      const targetW = Math.min(768, els.visionVideo.videoWidth);
      const scale = targetW / els.visionVideo.videoWidth;
      const targetH = Math.round(els.visionVideo.videoHeight * scale);
      els.visionCanvas.width = targetW;
      els.visionCanvas.height = targetH;
      ctx.drawImage(els.visionVideo, 0, 0, targetW, targetH);
      const dataUrl = els.visionCanvas.toDataURL('image/jpeg', 0.72);
      const b64 = dataUrl.split(',')[1];
      wsSend({ type: 'video_frame', data: b64 });
    }, 1000);

    appendLog('system', 'OPTICAL SENSOR', kind === 'camera' ? '웹캠 영상 분석 스트림을 시작했습니다.' : 'PC 화면 공유 분석 스트림을 시작했습니다.');
  } catch (err) {
    appendLog('system', 'OPTICAL ERROR', `영상 입력 시작 실패: ${err.message}`);
  }
}

function stopVisionStream() {
  if (appState.visionInterval) {
    clearInterval(appState.visionInterval);
    appState.visionInterval = null;
  }
  if (appState.visionStream) {
    for (const track of appState.visionStream.getTracks()) track.stop();
    appState.visionStream = null;
  }
  appState.visionKind = null;
  els.visionVideo.srcObject = null;
  els.visionPanel.classList.add('hidden');
  els.btnCamera.classList.remove('active');
  els.btnScreen.classList.remove('active');
}

// --- HUD Events from Server / Tools ---

function handleHudEvent(event) {
  if (!event) return;
  if (event.type === 'protocol_change') {
    applyProtocol(event.payload?.protocol, false);
    audioEngine.playSfx('protocol');
  } else if (event.type === 'timer_start') {
    addTimer(event.payload);
    audioEngine.playSfx('tool');
  } else if (event.type === 'weather_update') {
    renderWeather(event.payload);
  } else if (event.type === 'memory_update') {
    renderMemory(event.payload);
  }
}

// --- WebSocket Connection ---

function connectWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  appState.ws = ws;

  ws.onopen = () => {
    appState.wsReady = true;
  };

  ws.onclose = () => {
    appState.wsReady = false;
    if (appState.liveConnected) {
      audioEngine.stopMic();
    }
    appState.liveConnected = false;
    updatePowerControls();
    setTimeout(connectWebSocket, 1500);
  };

  ws.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'init':
        if (msg.config) applyPublicConfig(msg.config);
        if (msg.memory) renderMemory(msg.memory);
        if (msg.telemetry) renderTelemetry(msg.telemetry);
        break;

      case 'config_update':
        applyPublicConfig(msg.payload);
        break;

      case 'telemetry':
        renderTelemetry(msg.payload);
        break;

      case 'memory_update':
        renderMemory(msg.payload);
        break;

      case 'hud_event':
        handleHudEvent(msg.event);
        break;

      case 'live_status':
        if (msg.status === 'connected') {
          appState.liveConnected = true;
          appState.localVoiceMode = false;
          updatePowerControls();
          setReactorUI('listening', 'LIVE LISTENING', 'Gemini 3.8 Live 연결 완료 — 자유롭게 말씀하세요');
          appendLog('system', 'GEMINI LIVE ONLINE', `${msg.model} (${msg.voice}) 실시간 음성 채널이 열렸습니다.`);
        } else if (msg.status === 'connecting' || msg.status === 'reconnecting') {
          setReactorUI('connecting', 'LINKING...', msg.message || '신경망 동기화 중...');
        } else if (msg.status === 'no_api_key' || msg.status === 'error') {
          appState.liveConnected = false;
          audioEngine.stopMic();
          updatePowerControls();
          els.connectionPill.className = 'status-pill error';
          els.connectionLabel.textContent = 'LINK ERROR';
          setReactorUI('standby', 'LINK ERROR', '설정에서 API 키를 확인하세요');
          appendLog('system', 'CONNECTION NOTICE', msg.message || '연결에 실패했습니다.');
          setSubtitle('SYSTEM ALERT', msg.message || '연결에 실패했습니다.');
        } else if (msg.status === 'disconnected') {
          flushTranscriptBuffer();
          appState.liveConnected = false;
          audioEngine.stopMic();
          updatePowerControls();
          setReactorUI('standby', 'STANDBY', '아크 리액터를 클릭하여 기동');
        }
        break;

      case 'live_audio':
        audioEngine.playPcm24kBase64(msg.data);
        break;

      case 'live_transcript':
        handleLiveTranscript(msg.role, msg.text, msg.finished);
        break;

      case 'live_interrupted':
        flushTranscriptBuffer();
        audioEngine.clearPlaybackQueue();
        break;

      case 'live_turn_complete':
        flushTranscriptBuffer();
        break;

      case 'live_interaction_status':
        if (msg.status === 'IN_PROGRESS' && !audioEngine.isSpeaking) {
          setReactorUI('thinking', 'DEEP THINKING', '백그라운드 심층 추론 및 연산 중...');
        } else if (msg.status === 'IDLE' && appState.liveConnected && !audioEngine.isSpeaking) {
          setReactorUI('listening', 'LIVE LISTENING', '음성 스트림 수신 중 — 자유롭게 말씀하세요');
        }
        break;

      case 'live_error':
        appendLog('system', 'LIVE API ERROR', msg.message);
        break;

      case 'live_notice':
        appendLog('system', 'SESSION NOTICE', msg.message);
        break;

      case 'tool_start':
        audioEngine.playSfx('tool');
        setReactorUI('thinking', 'EXECUTING TOOL', `PC 명령 실행 중: ${msg.name}`);
        appendLog('tool', `⚡ RUNNING: ${msg.name}`, JSON.stringify(msg.args || {}));
        break;

      case 'tool_result':
        audioEngine.playSfx('tool');
        appendLog(
          'tool',
          `${msg.ok ? '✓' : '✕'} TOOL: ${msg.name}`,
          msg.summary,
          msg.ok ? '' : 'fail'
        );
        break;

      case 'local_reply':
        setSubtitle('J.A.R.V.I.S.', msg.text);
        appendLog('assistant', 'J.A.R.V.I.S. (LOCAL)', msg.text);
        audioEngine.speakLocalText(msg.text);
        break;

      default:
        break;
    }
  };
}

// --- Event Bindings ---

function togglePower() {
  if (appState.liveConnected || appState.localVoiceMode) {
    powerOffJarvis();
  } else {
    powerOnJarvis();
  }
}

els.btnPower.addEventListener('click', togglePower);
els.reactorContainer.addEventListener('click', togglePower);
els.reactorContainer.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    togglePower();
  }
});

els.btnMic.addEventListener('click', () => {
  if (appState.liveConnected) {
    appState.micMuted = !appState.micMuted;
    audioEngine.setMuted(appState.micMuted);
    if (appState.micMuted) {
      wsSend({ type: 'audio_end' });
    }
    updatePowerControls();
    return;
  }

  if (appState.localVoiceMode) {
    if (!audioEngine.localListening) {
      // Retry local speech recognition cleanly after a previous error
      appState.micMuted = false;
      updatePowerControls();
      setReactorUI('local', 'LOCAL VOICE', '로컬 음성 인식 다시 연결 중...');
      startLocalVoiceChannel();
      return;
    }
    appState.micMuted = !appState.micMuted;
    audioEngine.setLocalMuted(appState.micMuted);
    updatePowerControls();
    setReactorUI(
      'local',
      appState.micMuted ? 'MIC MUTED' : 'LOCAL VOICE',
      appState.micMuted ? '마이크 음소거됨 — 텍스트 명령은 계속 사용 가능' : '로컬 음성 명령 수신 중'
    );
  }
});

els.btnCamera.addEventListener('click', () => startVisionStream('camera'));
els.btnScreen.addEventListener('click', () => startVisionStream('screen'));
els.btnStopVision.addEventListener('click', stopVisionStream);

els.btnWake.addEventListener('click', () => {
  if (audioEngine.wakeEnabled) {
    audioEngine.stopWakeWord();
    els.btnWake.classList.remove('active');
    setReactorUI('standby', 'STANDBY', '아크 리액터를 클릭하여 기동');
    appendLog('system', 'WAKE WORD', '"자비스" 호출어 대기 모드를 해제했습니다.');
  } else {
    if (appState.liveConnected || appState.localVoiceMode) {
      powerOffJarvis();
    }
    const ok = audioEngine.startWakeWord(
      () => {
        els.btnWake.classList.remove('active');
        appendLog('system', 'WAKE TRIGGERED', '"자비스" 호출어 감지! 즉시 기동합니다.');
        powerOnJarvis();
      },
      {
        onError: (msg) => {
          els.btnWake.classList.remove('active');
          setReactorUI('standby', 'STANDBY', '아크 리액터를 클릭하여 기동');
          setSubtitle('WAKE WORD NOTICE', msg);
          appendLog('system', 'WAKE NOTICE', msg);
        },
      }
    );
    if (ok) {
      els.btnWake.classList.add('active');
      setReactorUI('standby', 'WAKE STANDBY', '"자비스"라고 부르면 자동 기동합니다');
      appendLog('system', 'WAKE WORD ARMED', '"자비스"라고 말씀하시면 자동으로 기동됩니다.');
    } else {
      appendLog('system', 'WAKE ERROR', '이 브라우저에서는 음성 호출어 대기를 지원하지 않습니다.');
    }
  }
});

els.btnInterrupt.addEventListener('click', () => {
  audioEngine.clearPlaybackQueue();
  flushTranscriptBuffer();
});

// Text command bar
els.commandForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.commandInput.value.trim();
  if (!text) return;
  els.commandInput.value = '';
  setSubtitle('USER (COMMAND)', text);
  appendLog('user', 'USER', text);
  wsSend({ type: 'text_input', text });
});

// Quick PC Control Matrix
document.querySelectorAll('.quick-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const name = btn.dataset.tool;
    const args = {};
    if (btn.dataset.argApp) args.app = btn.dataset.argApp;
    if (btn.dataset.argAction) args.action = btn.dataset.argAction;
    audioEngine.playSfx('tool');
    try {
      const res = await fetch('/api/tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, args }),
      });
      const data = await res.json();
      appendLog('tool', `${data.ok ? '✓' : '✕'} DIRECT: ${name}`, data.summary, data.ok ? '' : 'fail');
      setSubtitle('J.A.R.V.I.S.', data.summary);
    } catch (err) {
      appendLog('tool', `✕ DIRECT: ${name}`, err.message, 'fail');
    }
  });
});

// Protocol switcher
els.protoBtns.forEach((btn) => {
  btn.addEventListener('click', () => applyProtocol(btn.dataset.protocol, true));
});

// SFX Toggle
els.btnSfx.addEventListener('click', () => {
  audioEngine.sfxEnabled = !audioEngine.sfxEnabled;
  els.btnSfx.classList.toggle('active', audioEngine.sfxEnabled);
});

// Weather click refresh
els.weatherPill.addEventListener('click', refreshWeather);

// Clear Comms Log
els.btnClearLog.addEventListener('click', () => {
  els.commsLog.innerHTML = '';
});

// Timers dismiss click delegation
els.timersList.addEventListener('click', (e) => {
  const dismissId = e.target?.dataset?.dismissTimer;
  if (!dismissId) return;
  appState.timers = appState.timers.filter((t) => t.id !== dismissId);
  renderTimers();
});

// Tasks add / toggle / delete
els.taskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = els.taskInput.value.trim();
  if (!title) return;
  els.taskInput.value = '';
  await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
});

els.taskList.addEventListener('click', async (e) => {
  const action = e.target?.dataset?.action;
  if (!action) return;
  const item = e.target.closest('.task-item');
  const id = item?.dataset?.id;
  if (!id) return;

  if (action === 'toggle') {
    await fetch(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  } else if (action === 'delete') {
    await fetch(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
});

// Settings Modal
els.btnSettings.addEventListener('click', openSettingsModal);
els.btnCloseSettings.addEventListener('click', closeSettingsModal);
els.btnCancelSettings.addEventListener('click', closeSettingsModal);
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) closeSettingsModal();
});

els.cfgModel.addEventListener('change', () => {
  els.thinkingRow.style.opacity = els.cfgModel.value === 'gemini-3.8-live-extended-thinking' ? '1' : '0.65';
});

els.btnClearKey.addEventListener('click', () => {
  appState.pendingClearKey = true;
  els.cfgApikey.value = '';
  els.cfgApikeyStatus.textContent = '저장 버튼을 누르면 저장된 API 키가 삭제됩니다.';
});

els.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    model: els.cfgModel.value,
    voice: els.cfgVoice.value,
    thinkingLevel: els.cfgThinking.value,
    userName: els.cfgUsername.value.trim(),
    city: els.cfgCity.value.trim(),
    enableGoogleSearch: els.cfgSearch.checked,
  };
  if (appState.pendingClearKey) {
    payload.apiKey = '__CLEAR__';
  } else if (els.cfgApikey.value.trim()) {
    payload.apiKey = els.cfgApikey.value.trim();
  }

  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const updated = await res.json();
  applyPublicConfig(updated);
  closeSettingsModal();
  refreshWeather();
  audioEngine.playSfx('connect');
  appendLog('system', 'CORE UPDATED', `설정이 저장되었습니다. (엔진: ${updated.hasApiKey ? updated.model : 'LOCAL MODE'}, 음성: ${updated.voice})`);

  // If currently live-connected, reconnect cleanly with new voice/model settings
  if (appState.liveConnected) {
    wsSend({ type: 'live_disconnect' });
    setTimeout(() => wsSend({ type: 'live_connect' }), 450);
  }
});

// --- Boot Sequence ---

appendLog('system', 'SYSTEM BOOT', 'J.A.R.V.I.S. Mark VIII Tactical Core 온라인. 실시간 하드웨어 텔레메트리를 동기화했습니다.');
connectWebSocket();
refreshWeather();
