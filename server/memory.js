import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { ROOT_DIR } from './config.js';

const DATA_DIR = path.join(ROOT_DIR, 'data');
const MEMORY_PATH = path.join(DATA_DIR, 'jarvis-memory.json');

const DEFAULT_MEMORY = {
  protocol: 'standard',
  tasks: [
    {
      id: 'init-1',
      title: '자비스 HUD 시스템 초기 점검 완료',
      priority: 'normal',
      done: true,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'init-2',
      title: '마이크 또는 텍스트로 자비스에게 첫 명령 내리기',
      priority: 'high',
      done: false,
      createdAt: new Date().toISOString(),
    },
  ],
  notes: [],
};

let memory = loadMemory();
const listeners = new Set();

function loadMemory() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(MEMORY_PATH)) {
      const raw = fs.readFileSync(MEMORY_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        protocol: parsed.protocol || 'standard',
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      };
    }
  } catch (err) {
    console.warn('[Memory] Failed to load memory, using defaults:', err.message);
  }
  return structuredClone(DEFAULT_MEMORY);
}

function saveMemory() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(MEMORY_PATH, JSON.stringify(memory, null, 2), 'utf8');
  } catch (err) {
    console.error('[Memory] Save error:', err.message);
  }
  const snapshot = getMemorySnapshot();
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

export function onMemoryChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getMemorySnapshot() {
  return {
    protocol: memory.protocol,
    tasks: [...memory.tasks],
    notes: [...memory.notes],
  };
}

export function setProtocol(protocol) {
  const valid = ['standard', 'combat', 'stealth'];
  if (!valid.includes(protocol)) return memory.protocol;
  memory.protocol = protocol;
  saveMemory();
  return memory.protocol;
}

export function addTask(title, priority = 'normal') {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return null;
  const task = {
    id: crypto.randomBytes(4).toString('hex'),
    title: cleanTitle.slice(0, 140),
    priority: ['low', 'normal', 'high'].includes(priority) ? priority : 'normal',
    done: false,
    createdAt: new Date().toISOString(),
  };
  memory.tasks.unshift(task);
  saveMemory();
  return task;
}

export function toggleTask(idOrQuery, doneValue = null) {
  const target = memory.tasks.find(
    (t) => t.id === idOrQuery || t.title.toLowerCase().includes(String(idOrQuery || '').toLowerCase())
  );
  if (!target) return null;
  target.done = doneValue === null ? !target.done : Boolean(doneValue);
  saveMemory();
  return target;
}

export function deleteTask(idOrQuery) {
  const idx = memory.tasks.findIndex(
    (t) => t.id === idOrQuery || t.title.toLowerCase().includes(String(idOrQuery || '').toLowerCase())
  );
  if (idx === -1) return null;
  const [removed] = memory.tasks.splice(idx, 1);
  saveMemory();
  return removed;
}

export function addNote(content) {
  const clean = String(content || '').trim();
  if (!clean) return null;
  const note = {
    id: crypto.randomBytes(4).toString('hex'),
    content: clean.slice(0, 400),
    createdAt: new Date().toISOString(),
  };
  memory.notes.unshift(note);
  if (memory.notes.length > 50) memory.notes.length = 50;
  saveMemory();
  return note;
}

export function deleteNote(id) {
  const idx = memory.notes.findIndex((n) => n.id === id);
  if (idx === -1) return null;
  const [removed] = memory.notes.splice(idx, 1);
  saveMemory();
  return removed;
}
