import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

dotenv.config({ path: ENV_PATH });

const ALLOWED_MODELS = new Set([
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
]);

const ALLOWED_VOICES = new Set([
  'Charon',
  'Orus',
  'Fenrir',
  'Puck',
  'Kore',
  'Aoede',
  'Leda',
  'Zephyr',
]);

const state = {
  apiKey: (process.env.GEMINI_API_KEY || '').trim(),
  model: ALLOWED_MODELS.has(process.env.GEMINI_LIVE_MODEL)
    ? process.env.GEMINI_LIVE_MODEL
    : 'gemini-3.8-live',
  voice: ALLOWED_VOICES.has(process.env.JARVIS_VOICE)
    ? process.env.JARVIS_VOICE
    : 'Charon',
  thinkingLevel: process.env.JARVIS_THINKING_LEVEL || 'low',
  userName: process.env.JARVIS_USER_NAME || '사장님',
  city: process.env.JARVIS_CITY || 'Seoul',
  enableGoogleSearch: process.env.JARVIS_GOOGLE_SEARCH !== 'false',
  port: Number(process.env.PORT) || 3085,
};

function persistEnv() {
  const lines = [
    '# J.A.R.V.I.S. Configuration (auto-managed)',
    `GEMINI_API_KEY=${state.apiKey}`,
    `GEMINI_LIVE_MODEL=${state.model}`,
    `JARVIS_VOICE=${state.voice}`,
    `JARVIS_THINKING_LEVEL=${state.thinkingLevel}`,
    `JARVIS_USER_NAME=${state.userName}`,
    `JARVIS_CITY=${state.city}`,
    `JARVIS_GOOGLE_SEARCH=${state.enableGoogleSearch ? 'true' : 'false'}`,
    `PORT=${state.port}`,
    '',
  ];
  fs.writeFileSync(ENV_PATH, lines.join('\n'), 'utf8');
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 10) return '****';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

export function getRuntimeConfig() {
  return { ...state };
}

export function getPublicConfig() {
  return {
    hasApiKey: Boolean(state.apiKey),
    apiKeyMasked: maskKey(state.apiKey),
    model: state.model,
    voice: state.voice,
    thinkingLevel: state.thinkingLevel,
    userName: state.userName,
    city: state.city,
    enableGoogleSearch: state.enableGoogleSearch,
    port: state.port,
    availableModels: [
      { id: 'gemini-3.8-live', label: 'Gemini 3.8 Live (초저지연 실시간 대화)' },
      { id: 'gemini-3.8-live-extended-thinking', label: 'Gemini 3.8 Live Extended Thinking (심층 추론)' },
    ],
    availableVoices: [
      { id: 'Charon', label: 'Charon — 침착하고 지적인 저음 (추천)' },
      { id: 'Orus', label: 'Orus — 단호하고 무게감 있는 톤' },
      { id: 'Fenrir', label: 'Fenrir — 역동적이고 선명한 남성 톤' },
      { id: 'Puck', label: 'Puck — 경쾌하고 빠른 응답 톤' },
      { id: 'Kore', label: 'Kore — 또렷하고 세련된 여성 톤' },
      { id: 'Aoede', label: 'Aoede — 부드럽고 차분한 여성 톤' },
    ],
  };
}

export function updateConfig(patch = {}) {
  if (typeof patch.apiKey === 'string') {
    const cleaned = patch.apiKey.trim();
    // Allow explicitly clearing with "__CLEAR__" or setting a new key
    if (cleaned === '__CLEAR__') {
      state.apiKey = '';
    } else if (cleaned.length > 0) {
      state.apiKey = cleaned;
    }
  }
  if (typeof patch.model === 'string' && ALLOWED_MODELS.has(patch.model)) {
    state.model = patch.model;
  }
  if (typeof patch.voice === 'string' && ALLOWED_VOICES.has(patch.voice)) {
    state.voice = patch.voice;
  }
  if (typeof patch.thinkingLevel === 'string' && ['low', 'medium', 'high'].includes(patch.thinkingLevel)) {
    state.thinkingLevel = patch.thinkingLevel;
  }
  if (typeof patch.userName === 'string' && patch.userName.trim()) {
    state.userName = patch.userName.trim().slice(0, 32);
  }
  if (typeof patch.city === 'string' && patch.city.trim()) {
    state.city = patch.city.trim().slice(0, 48);
  }
  if (typeof patch.enableGoogleSearch === 'boolean') {
    state.enableGoogleSearch = patch.enableGoogleSearch;
  }

  persistEnv();
  return getPublicConfig();
}
