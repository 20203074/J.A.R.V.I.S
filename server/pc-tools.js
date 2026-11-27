import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { ROOT_DIR, getRuntimeConfig } from './config.js';
import { getFullDiagnostics } from './telemetry.js';
import {
  addNote,
  addTask,
  deleteTask,
  getMemorySnapshot,
  setProtocol,
  toggleTask,
} from './memory.js';

// Strict allowlist of safe Windows applications
const APP_ALLOWLIST = {
  notepad: { label: '메모장 (Notepad)', cmd: 'notepad.exe', args: [] },
  calculator: { label: '계산기 (Calculator)', cmd: 'calc.exe', args: [] },
  explorer: { label: '파일 탐색기 (Explorer)', cmd: 'explorer.exe', args: [] },
  paint: { label: '그림판 (Paint)', cmd: 'mspaint.exe', args: [] },
  taskmgr: { label: '작업 관리자 (Task Manager)', cmd: 'taskmgr.exe', args: [] },
  settings: { label: 'Windows 설정', cmd: 'cmd.exe', args: ['/c', 'start', '', 'ms-settings:'] },
  chrome: { label: 'Google Chrome', cmd: 'cmd.exe', args: ['/c', 'start', '', 'chrome'] },
  edge: { label: 'Microsoft Edge', cmd: 'cmd.exe', args: ['/c', 'start', '', 'msedge'] },
  vscode: { label: 'Visual Studio Code', cmd: 'cmd.exe', args: ['/c', 'start', '', 'code'] },
  terminal: { label: 'Windows Terminal / PowerShell', cmd: 'cmd.exe', args: ['/c', 'start', '', 'powershell.exe'] },
  spotify: { label: 'Spotify', cmd: 'cmd.exe', args: ['/c', 'start', '', 'spotify:'] },
  discord: { label: 'Discord', cmd: 'cmd.exe', args: ['/c', 'start', '', 'discord:'] },
};

const APP_ALIASES = {
  메모장: 'notepad',
  노트패드: 'notepad',
  계산기: 'calculator',
  calc: 'calculator',
  탐색기: 'explorer',
  파일탐색기: 'explorer',
  폴더: 'explorer',
  그림판: 'paint',
  작업관리자: 'taskmgr',
  설정: 'settings',
  크롬: 'chrome',
  브라우저: 'chrome',
  엣지: 'edge',
  코드: 'vscode',
  브이에스코드: 'vscode',
  'vs code': 'vscode',
  터미널: 'terminal',
  파워셸: 'terminal',
  스포티파이: 'spotify',
  디스코드: 'discord',
};

const SITE_SHORTCUTS = {
  youtube: 'https://www.youtube.com',
  유튜브: 'https://www.youtube.com',
  naver: 'https://www.naver.com',
  네이버: 'https://www.naver.com',
  google: 'https://www.google.com',
  구글: 'https://www.google.com',
  github: 'https://github.com',
  깃허브: 'https://github.com',
  gmail: 'https://mail.google.com',
  지메일: 'https://mail.google.com',
  calendar: 'https://calendar.google.com',
  캘린더: 'https://calendar.google.com',
  maps: 'https://maps.google.com',
  지도: 'https://maps.google.com',
  chatgpt: 'https://chatgpt.com',
  gemini: 'https://gemini.google.com',
  제미나이: 'https://gemini.google.com',
  aistudio: 'https://aistudio.google.com',
};

// Gemini 3.8 Live API non-blocking function declarations
export const GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'get_system_diagnostics',
    description:
      'Retrieves real-time PC hardware telemetry and diagnostics from the user computer (CPU load, RAM usage, disk space, battery status, GPU, uptime, and top active processes). Call this whenever the user asks about computer status, performance, battery, CPU, or diagnostics.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'launch_application',
    description:
      'Launches a desktop application on the user Windows PC. Supported apps: notepad, calculator, explorer, paint, taskmgr, settings, chrome, edge, vscode, terminal, spotify, discord.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        app: {
          type: 'STRING',
          description: 'Application identifier (e.g., notepad, calculator, chrome, edge, explorer, vscode, taskmgr, settings, paint, terminal, spotify, discord).',
        },
      },
      required: ['app'],
    },
  },
  {
    name: 'open_website',
    description:
      'Opens a website URL or executes a browser search in the user default web browser. Use for opening YouTube, Naver, Google, GitHub, or searching the web on screen.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: {
          type: 'STRING',
          description: 'Full https:// URL or site shortcut name (youtube, naver, google, github, gmail, maps, calendar).',
        },
        searchQuery: {
          type: 'STRING',
          description: 'Optional search query to look up on Google or YouTube.',
        },
      },
    },
  },
  {
    name: 'get_weather',
    description:
      'Gets live current weather conditions (temperature, feels-like, humidity, wind, forecast) for any city.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        city: {
          type: 'STRING',
          description: 'City name in English or Korean (e.g., Seoul, Busan, Tokyo, New York). Defaults to configured home city.',
        },
      },
    },
  },
  {
    name: 'get_current_datetime',
    description: 'Returns the exact current local date, time, and day of the week on the user PC.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'manage_tasks',
    description:
      'Manages the user Mission Queue (tasks, reminders, and quick notes) displayed on the JARVIS HUD.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'One of: list, add_task, complete_task, delete_task, add_note.',
        },
        text: {
          type: 'STRING',
          description: 'Task title, task search keyword, or note content.',
        },
        priority: {
          type: 'STRING',
          description: 'Task priority: low, normal, or high.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'set_timer',
    description:
      'Starts a live countdown timer on the JARVIS HUD with an audible chime alert when finished.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        seconds: {
          type: 'INTEGER',
          description: 'Total duration of the timer in seconds (e.g., 180 for 3 minutes).',
        },
        label: {
          type: 'STRING',
          description: 'Short label describing what the timer is for (e.g., 라면 타이머, 회의 알림).',
        },
      },
      required: ['seconds'],
    },
  },
  {
    name: 'control_volume',
    description: 'Controls the Windows PC master audio volume or media playback.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'One of: up, down, mute, play_pause, next_track, prev_track.',
        },
        steps: {
          type: 'INTEGER',
          description: 'Number of volume steps for up/down (1 to 15, default 5).',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'list_workspace_files',
    description:
      'Lists files and folders inside the JARVIS workspace, Desktop, or Documents folder (read-only).',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        location: {
          type: 'STRING',
          description: 'One of: workspace, desktop, documents.',
        },
      },
    },
  },
  {
    name: 'switch_hud_protocol',
    description:
      'Switches the JARVIS holographic HUD visual theme and operational protocol. Use when the user asks for combat mode, red protocol, stealth mode, or standard mode.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        protocol: {
          type: 'STRING',
          description: 'One of: standard (Arc Cyan), combat (Mark Red/Gold), stealth (Tactical Emerald).',
        },
      },
      required: ['protocol'],
    },
  },
];

function spawnDetached(cmd, args) {
  const child = spawn(cmd, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  child.unref();
}

function sendWindowsMediaKey(vkCode, count = 1) {
  return new Promise((resolve) => {
    const safeCount = Math.max(1, Math.min(15, Number(count) || 1));
    const safeCode = Number(vkCode);
    // Fixed PowerShell script with validated numeric constants only (no user string interpolation)
    const psScript = `
      $wsh = New-Object -ComObject WScript.Shell
      for ($i = 0; $i -lt ${safeCount}; $i++) {
        $wsh.SendKeys([char]${safeCode})
      }
    `;
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      windowsHide: true,
      shell: false,
    });
    proc.on('close', () => resolve(true));
    proc.on('error', () => resolve(false));
  });
}

export async function fetchWeather(cityInput) {
  const cfg = getRuntimeConfig();
  const city = (cityInput || cfg.city || 'Seoul').trim();
  const encoded = encodeURIComponent(city);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://wttr.in/${encoded}?format=j1`, {
      headers: { 'User-Agent': 'JARVIS-HUD/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const cur = json.current_condition?.[0];
    const area = json.nearest_area?.[0];
    const today = json.weather?.[0];
    if (!cur) throw new Error('No weather data');
    return {
      city: area?.areaName?.[0]?.value || city,
      country: area?.country?.[0]?.value || '',
      tempC: cur.temp_C,
      feelsLikeC: cur.FeelsLikeC,
      humidity: cur.humidity,
      windKmph: cur.windspeedKmph,
      condition: cur.weatherDesc?.[0]?.value || 'Clear',
      minC: today?.mintempC ?? cur.temp_C,
      maxC: today?.maxtempC ?? cur.temp_C,
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      city,
      error: `기상 데이터를 불러오지 못했습니다 (${err.message})`,
    };
  }
}

export async function executeTool(name, args = {}, context = {}) {
  const safeArgs = args && typeof args === 'object' ? args : {};

  switch (name) {
    case 'get_system_diagnostics': {
      const diag = await getFullDiagnostics();
      const hrs = Math.floor(diag.uptimeSec / 3600);
      const mins = Math.floor((diag.uptimeSec % 3600) / 60);
      const summary = `CPU ${diag.cpu.percent}%, RAM ${diag.memory.usedGb}/${diag.memory.totalGb}GB (${diag.memory.percent}%), 디스크 ${diag.disk.percent}%, ${
        diag.battery.hasBattery
          ? `배터리 ${diag.battery.percent}% (${diag.battery.isCharging ? '충전 중' : '배터리 사용'})`
          : '전원 어댑터 연결됨'
      }, 가동 시간 ${hrs}시간 ${mins}분`;
      return { ok: true, summary, data: diag };
    }

    case 'launch_application': {
      const raw = String(safeArgs.app || '').trim().toLowerCase();
      const normalized = APP_ALIASES[raw] || raw;
      const entry = APP_ALLOWLIST[normalized];
      if (!entry) {
        return {
          ok: false,
          summary: `지원하지 않는 앱입니다: "${raw}". 실행 가능: ${Object.keys(APP_ALLOWLIST).join(', ')}`,
          data: { allowed: Object.keys(APP_ALLOWLIST) },
        };
      }
      spawnDetached(entry.cmd, entry.args);
      return {
        ok: true,
        summary: `${entry.label}을(를) 실행했습니다.`,
        data: { app: normalized, label: entry.label },
      };
    }

    case 'open_website': {
      const targetRaw = String(safeArgs.target || '').trim();
      const searchQuery = String(safeArgs.searchQuery || '').trim();
      let url = '';

      if (searchQuery) {
        if (/youtube|유튜브/i.test(targetRaw)) {
          url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}`;
        } else if (/naver|네이버/i.test(targetRaw)) {
          url = `https://search.naver.com/search.naver?query=${encodeURIComponent(searchQuery)}`;
        } else {
          url = `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}`;
        }
      } else {
        const shortcut = SITE_SHORTCUTS[targetRaw.toLowerCase()];
        if (shortcut) {
          url = shortcut;
        } else if (/^https?:\/\//i.test(targetRaw)) {
          url = targetRaw;
        } else if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(targetRaw)) {
          url = `https://${targetRaw}`;
        }
      }

      if (!url) {
        return { ok: false, summary: '유효한 웹사이트 주소나 검색어를 지정해 주세요.' };
      }

      // Validate strict http/https URL before launching
      let parsed;
      try {
        parsed = new URL(url);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new Error('Only http/https URLs allowed');
        }
      } catch {
        return { ok: false, summary: '허용되지 않는 URL 형식입니다.' };
      }

      // On Windows, `explorer.exe <url>` opens the default browser safely without cmd metacharacter parsing
      spawnDetached('explorer.exe', [parsed.toString()]);
      return {
        ok: true,
        summary: `브라우저에서 ${parsed.hostname}${searchQuery ? ` ("${searchQuery}" 검색)` : ''} 페이지를 열었습니다.`,
        data: { url: parsed.toString() },
      };
    }

    case 'get_weather': {
      const w = await fetchWeather(safeArgs.city);
      if (w.error) {
        return { ok: false, summary: w.error, data: w };
      }
      const summary = `${w.city} 현재 기온 ${w.tempC}°C (체감 ${w.feelsLikeC}°C), 상태 ${w.condition}, 습도 ${w.humidity}%, 풍속 ${w.windKmph}km/h (최저 ${w.minC}°C / 최고 ${w.maxC}°C)`;
      return {
        ok: true,
        summary,
        data: w,
        hudEvent: { type: 'weather_update', payload: w },
      };
    }

    case 'get_current_datetime': {
      const now = new Date();
      const formatted = now.toLocaleString('ko-KR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      return {
        ok: true,
        summary: `현재 시각은 ${formatted}입니다.`,
        data: { iso: now.toISOString(), formatted },
      };
    }

    case 'manage_tasks': {
      const action = String(safeArgs.action || 'list').toLowerCase();
      const text = String(safeArgs.text || '').trim();

      if (action === 'add_task') {
        const created = addTask(text, safeArgs.priority || 'normal');
        if (!created) return { ok: false, summary: '추가할 할 일 내용을 알려주세요.' };
        return {
          ok: true,
          summary: `임무 목록에 "${created.title}"을(를) 추가했습니다.`,
          data: created,
          hudEvent: { type: 'memory_update', payload: getMemorySnapshot() },
        };
      }
      if (action === 'complete_task') {
        const updated = toggleTask(text, true);
        if (!updated) return { ok: false, summary: `"${text}"에 해당하는 할 일을 찾지 못했습니다.` };
        return {
          ok: true,
          summary: `"${updated.title}" 임무를 완료 처리했습니다.`,
          data: updated,
          hudEvent: { type: 'memory_update', payload: getMemorySnapshot() },
        };
      }
      if (action === 'delete_task') {
        const removed = deleteTask(text);
        if (!removed) return { ok: false, summary: `"${text}"에 해당하는 할 일을 찾지 못했습니다.` };
        return {
          ok: true,
          summary: `"${removed.title}" 임무를 삭제했습니다.`,
          data: removed,
          hudEvent: { type: 'memory_update', payload: getMemorySnapshot() },
        };
      }
      if (action === 'add_note') {
        const note = addNote(text);
        if (!note) return { ok: false, summary: '기록할 메모 내용을 알려주세요.' };
        return {
          ok: true,
          summary: `메모를 저장했습니다: "${note.content}"`,
          data: note,
          hudEvent: { type: 'memory_update', payload: getMemorySnapshot() },
        };
      }

      const snap = getMemorySnapshot();
      const activeTasks = snap.tasks.filter((t) => !t.done);
      return {
        ok: true,
        summary: activeTasks.length
          ? `진행 중인 임무 ${activeTasks.length}건: ${activeTasks.map((t) => t.title).join(', ')}`
          : '현재 대기 중인 임무가 없습니다.',
        data: snap,
      };
    }

    case 'set_timer': {
      const seconds = Math.max(1, Math.min(86400, Number(safeArgs.seconds) || 0));
      const label = String(safeArgs.label || '자비스 타이머').trim().slice(0, 48);
      if (!seconds) return { ok: false, summary: '타이머 시간을 초 단위로 알려주세요.' };
      const timerPayload = {
        id: `tmr-${Date.now()}`,
        label,
        durationSec: seconds,
        endsAt: Date.now() + seconds * 1000,
      };
      const mins = Math.floor(seconds / 60);
      const remSec = seconds % 60;
      const pretty = mins > 0 ? `${mins}분${remSec ? ` ${remSec}초` : ''}` : `${remSec}초`;
      return {
        ok: true,
        summary: `${label} (${pretty}) 타이머를 시작했습니다.`,
        data: timerPayload,
        hudEvent: { type: 'timer_start', payload: timerPayload },
      };
    }

    case 'control_volume': {
      const action = String(safeArgs.action || '').toLowerCase();
      const steps = Math.max(1, Math.min(15, Number(safeArgs.steps) || 5));
      // WScript.Shell SendKeys character codes for Windows media keys
      const keyMap = {
        mute: { code: 173, label: '음소거를 전환했습니다.' },
        down: { code: 174, label: `시스템 볼륨을 ${steps}단계 낮췄습니다.` },
        up: { code: 175, label: `시스템 볼륨을 ${steps}단계 높였습니다.` },
        next_track: { code: 176, label: '다음 트랙으로 넘겼습니다.' },
        prev_track: { code: 177, label: '이전 트랙으로 이동했습니다.' },
        play_pause: { code: 179, label: '미디어 재생/일시정지를 전환했습니다.' },
      };
      const chosen = keyMap[action];
      if (!chosen) {
        return { ok: false, summary: '지원하지 않는 볼륨/미디어 명령입니다.' };
      }
      await sendWindowsMediaKey(chosen.code, action === 'up' || action === 'down' ? steps : 1);
      return { ok: true, summary: chosen.label, data: { action, steps } };
    }

    case 'list_workspace_files': {
      const loc = String(safeArgs.location || 'workspace').toLowerCase();
      const home = os.homedir();
      const roots = {
        workspace: ROOT_DIR,
        desktop: path.join(home, 'Desktop'),
        documents: path.join(home, 'Documents'),
      };
      let targetDir = roots[loc] || ROOT_DIR;
      if (!fs.existsSync(targetDir)) {
        // Fallback to OneDrive Desktop/Documents on Korean Windows setups
        const oneDriveDesk = path.join(home, 'OneDrive', '바탕 화면');
        const oneDriveDocs = path.join(home, 'OneDrive', '문서');
        if (loc === 'desktop' && fs.existsSync(oneDriveDesk)) targetDir = oneDriveDesk;
        else if (loc === 'documents' && fs.existsSync(oneDriveDocs)) targetDir = oneDriveDocs;
      }
      try {
        const entries = fs
          .readdirSync(targetDir, { withFileTypes: true })
          .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
          .slice(0, 25)
          .map((e) => ({ name: e.name, type: e.isDirectory() ? 'folder' : 'file' }));
        return {
          ok: true,
          summary: `${loc} 폴더에 항목 ${entries.length}개가 있습니다: ${entries
            .slice(0, 8)
            .map((e) => e.name)
            .join(', ')}`,
          data: { location: loc, directory: targetDir, entries },
        };
      } catch (err) {
        return { ok: false, summary: `폴더를 읽지 못했습니다: ${err.message}` };
      }
    }

    case 'switch_hud_protocol': {
      const raw = String(safeArgs.protocol || 'standard').toLowerCase();
      let protocol = 'standard';
      if (/combat|red|전투|레드|공격|위험|마크/.test(raw)) protocol = 'combat';
      else if (/stealth|green|스텔스|은신|야간/.test(raw)) protocol = 'stealth';
      setProtocol(protocol);
      const names = {
        standard: '표준 아크 리액터 프로토콜 (Standard Cyan)',
        combat: '마크 전투 프로토콜 (Combat Crimson-Gold)',
        stealth: '스텔스 전술 프로토콜 (Stealth Emerald)',
      };
      return {
        ok: true,
        summary: `HUD를 ${names[protocol]} 모드로 전환했습니다.`,
        data: { protocol },
        hudEvent: { type: 'protocol_change', payload: { protocol } },
      };
    }

    default:
      return { ok: false, summary: `알 수 없는 도구입니다: ${name}` };
  }
}

/**
 * Local offline command router (used when Gemini API key is not configured yet
 * or when user selects Local Fallback Mode).
 */
export async function handleLocalCommand(rawText) {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();
  const cfg = getRuntimeConfig();
  const sir = cfg.userName || '사장님';

  if (!text) {
    return { reply: `말씀하십시오, ${sir}.`, toolResults: [] };
  }

  // 1. HUD Protocol switch
  if (/(전투|레드|컴뱃|combat|red)\s*(모드|프로토콜)?/i.test(text)) {
    const res = await executeTool('switch_hud_protocol', { protocol: 'combat' });
    return {
      reply: `알겠습니다, ${sir}. 전투 프로토콜을 가동합니다. 모든 전술 시스템을 활성화했습니다.`,
      toolResults: [{ name: 'switch_hud_protocol', args: { protocol: 'combat' }, result: res }],
    };
  }
  if (/(스텔스|은신|야간|stealth)\s*(모드|프로토콜)?/i.test(text)) {
    const res = await executeTool('switch_hud_protocol', { protocol: 'stealth' });
    return {
      reply: `스텔스 프로토콜로 전환했습니다, ${sir}. 저전력 감시 모드로 작동합니다.`,
      toolResults: [{ name: 'switch_hud_protocol', args: { protocol: 'stealth' }, result: res }],
    };
  }
  if (/(기본|표준|블루|시안|standard|normal)\s*(모드|프로토콜)/i.test(text)) {
    const res = await executeTool('switch_hud_protocol', { protocol: 'standard' });
    return {
      reply: `표준 아크 리액터 프로토콜로 복귀했습니다, ${sir}.`,
      toolResults: [{ name: 'switch_hud_protocol', args: { protocol: 'standard' }, result: res }],
    };
  }

  // 2. System diagnostics
  if (/(시스템|컴퓨터|pc|상태|진단|cpu|메모리|램|배터리|성능|리포트|보고)/i.test(text)) {
    const res = await executeTool('get_system_diagnostics');
    return {
      reply: `${sir}, 시스템 진단 보고드립니다. ${res.summary}. 모든 코어 모듈은 정상 가동 중입니다.`,
      toolResults: [{ name: 'get_system_diagnostics', args: {}, result: res }],
    };
  }

  // 3. Weather
  if (/(날씨|기온|온도|비\s*오|weather)/i.test(text)) {
    const cityMatch = text.match(/([가-힣a-zA-Z]+)\s*(의\s*)?(날씨|기온|weather)/i);
    let city = cfg.city || 'Seoul';
    if (cityMatch && !['오늘', '지금', '현재', '여기', '내일'].includes(cityMatch[1])) {
      const korToEng = {
        서울: 'Seoul', 부산: 'Busan', 인천: 'Incheon', 대구: 'Daegu',
        대전: 'Daejeon', 광주: 'Gwangju', 제주: 'Jeju', 도쿄: 'Tokyo', 뉴욕: 'New York',
      };
      city = korToEng[cityMatch[1]] || cityMatch[1];
    }
    const res = await executeTool('get_weather', { city });
    return {
      reply: res.ok
        ? `${sir}, ${res.summary}입니다.`
        : `${sir}, 현재 기상 서버에 연결하지 못했습니다.`,
      toolResults: [{ name: 'get_weather', args: { city }, result: res }],
    };
  }

  // 4. Time / Date
  if (/(몇\s*시|시간|날짜|요일|time|date)/i.test(text) && !/타이머|알람/.test(text)) {
    const res = await executeTool('get_current_datetime');
    return {
      reply: `${sir}, ${res.summary}`,
      toolResults: [{ name: 'get_current_datetime', args: {}, result: res }],
    };
  }

  // 5. Timer
  if (/(타이머|알람|카운트다운|timer)/i.test(text)) {
    let seconds = 0;
    const minMatch = text.match(/(\d+)\s*(분|min)/i);
    const secMatch = text.match(/(\d+)\s*(초|sec)/i);
    const hrMatch = text.match(/(\d+)\s*(시간|hour|hr)/i);
    if (hrMatch) seconds += Number(hrMatch[1]) * 3600;
    if (minMatch) seconds += Number(minMatch[1]) * 60;
    if (secMatch) seconds += Number(secMatch[1]);
    if (seconds === 0) seconds = 60;
    const res = await executeTool('set_timer', { seconds, label: '음성 타이머' });
    return {
      reply: `알겠습니다, ${sir}. ${res.summary}`,
      toolResults: [{ name: 'set_timer', args: { seconds }, result: res }],
    };
  }

  // 6. Tasks & Notes
  if (/(할\s*일|임무|투두|todo|기억해|추가)/i.test(text) && /(추가|등록|넣어|기억|만들어)/i.test(text)) {
    const cleaned = text
      .replace(/(자비스|할\s*일|임무|목록에|추가해\s*줘|추가해|등록해\s*줘|등록해|기억해\s*줘|기억해|넣어\s*줘)/gi, '')
      .trim();
    const res = await executeTool('manage_tasks', { action: 'add_task', text: cleaned || text });
    return {
      reply: `기록해 두었습니다, ${sir}. ${res.summary}`,
      toolResults: [{ name: 'manage_tasks', args: { action: 'add_task', text: cleaned }, result: res }],
    };
  }
  if (/(할\s*일|임무|스케줄|목록).*(알려|보여|뭐|읽어|확인)/i.test(text)) {
    const res = await executeTool('manage_tasks', { action: 'list' });
    return {
      reply: `${sir}, ${res.summary}`,
      toolResults: [{ name: 'manage_tasks', args: { action: 'list' }, result: res }],
    };
  }

  // 7. Volume / Media
  if (/(볼륨|소리|음량).*(올려|키워|크게|up)/i.test(text)) {
    const res = await executeTool('control_volume', { action: 'up', steps: 5 });
    return { reply: `알겠습니다, ${sir}. ${res.summary}`, toolResults: [{ name: 'control_volume', args: { action: 'up' }, result: res }] };
  }
  if (/(볼륨|소리|음량).*(내려|줄여|작게|down)/i.test(text)) {
    const res = await executeTool('control_volume', { action: 'down', steps: 5 });
    return { reply: `알겠습니다, ${sir}. ${res.summary}`, toolResults: [{ name: 'control_volume', args: { action: 'down' }, result: res }] };
  }
  if (/(음소거|뮤트|조용|mute)/i.test(text)) {
    const res = await executeTool('control_volume', { action: 'mute' });
    return { reply: `음소거를 전환했습니다, ${sir}.`, toolResults: [{ name: 'control_volume', args: { action: 'mute' }, result: res }] };
  }

  // 8. Web Search
  const searchMatch = text.match(/(.+?)\s*(검색해\s*줘|검색해|찾아\s*줘|search)/i);
  if (searchMatch && searchMatch[1].trim().length > 1) {
    const query = searchMatch[1].replace(/^(자비스|구글에서|네이버에서|유튜브에서)\s*/i, '').trim();
    const target = /유튜브/i.test(text) ? 'youtube' : /네이버/i.test(text) ? 'naver' : 'google';
    const res = await executeTool('open_website', { target, searchQuery: query });
    return {
      reply: `알겠습니다, ${sir}. "${query}" 검색 결과를 화면에 띄워드렸습니다.`,
      toolResults: [{ name: 'open_website', args: { target, searchQuery: query }, result: res }],
    };
  }

  // 9. Launch App or Open Website
  for (const [alias, appKey] of Object.entries({ ...APP_ALIASES, ...Object.fromEntries(Object.keys(APP_ALLOWLIST).map((k) => [k, k])) })) {
    if (lower.includes(alias) && /(열어|실행|켜|띄워|open|launch|start)/i.test(text)) {
      const res = await executeTool('launch_application', { app: appKey });
      return {
        reply: `네, ${sir}. ${res.summary}`,
        toolResults: [{ name: 'launch_application', args: { app: appKey }, result: res }],
      };
    }
  }
  for (const siteKey of Object.keys(SITE_SHORTCUTS)) {
    if (lower.includes(siteKey) && /(열어|실행|켜|띄워|들어가|open)/i.test(text)) {
      const res = await executeTool('open_website', { target: siteKey });
      return {
        reply: `알겠습니다, ${sir}. ${res.summary}`,
        toolResults: [{ name: 'open_website', args: { target: siteKey }, result: res }],
      };
    }
  }

  // 10. Greetings / Identity
  if (/(안녕|하이|반가|자비스|누구|소개|hello|hi|jarvis)/i.test(text)) {
    return {
      reply: `안녕하십니까, ${sir}. 저는 J.A.R.V.I.S.입니다. 현재 로컬 제어 모드로 대기 중이며, 우측 상단 설정에서 Gemini API 키를 입력하시면 초저지연 Gemini 3.8 Live 실시간 음성 대화와 웹캠·화면 비전 분석까지 모두 가동됩니다.`,
      toolResults: [],
    };
  }

  return {
    reply: `${sir}, 현재 로컬 폴백 모드에서 작동 중입니다. "시스템 상태 보고해줘", "서울 날씨 알려줘", "계산기 열어줘", "3분 타이머", "전투 모드" 같은 PC 명령을 바로 실행할 수 있으며, 자유로운 실시간 AI 음성 대화를 원하시면 상단 설정(⚙)에서 Gemini API 키를 연결해 주세요.`,
    toolResults: [],
  };
}
