import http from 'http';
import path from 'path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { getPublicConfig, getRuntimeConfig, updateConfig } from './config.js';
import {
  addNote,
  addTask,
  deleteNote,
  deleteTask,
  getMemorySnapshot,
  onMemoryChange,
  setProtocol,
  toggleTask,
} from './memory.js';
import { getLatestTelemetry, startTelemetryLoop, stopTelemetryLoop } from './telemetry.js';
import { executeTool, fetchWeather, handleLocalCommand } from './pc-tools.js';
import { JarvisLiveSession } from './gemini-live.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR));

// Track active browser WebSocket clients
const clients = new Set();

function broadcast(payload) {
  const serialized = JSON.stringify(payload);
  for (const ws of clients) {
    if (ws.readyState === 1) {
      ws.send(serialized);
    }
  }
}

// Broadcast memory changes (tasks/notes/protocol) to all HUD tabs
onMemoryChange((snapshot) => {
  broadcast({ type: 'memory_update', payload: snapshot });
});

// --- REST API ---

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'J.A.R.V.I.S. Tactical Core', uptimeSec: Math.floor(process.uptime()) });
});

app.get('/api/config', (_req, res) => {
  res.json(getPublicConfig());
});

app.post('/api/config', (req, res) => {
  const updated = updateConfig(req.body || {});
  broadcast({ type: 'config_update', payload: updated });
  res.json(updated);
});

app.get('/api/telemetry', (_req, res) => {
  res.json(getLatestTelemetry() || {});
});

app.get('/api/weather', async (req, res) => {
  const city = typeof req.query.city === 'string' ? req.query.city : undefined;
  const data = await fetchWeather(city);
  res.json(data);
});

app.get('/api/memory', (_req, res) => {
  res.json(getMemorySnapshot());
});

app.post('/api/tasks', (req, res) => {
  const task = addTask(req.body?.title, req.body?.priority);
  if (!task) return res.status(400).json({ error: 'Task title is required' });
  res.json(task);
});

app.patch('/api/tasks/:id', (req, res) => {
  const updated = toggleTask(req.params.id, req.body?.done ?? null);
  if (!updated) return res.status(404).json({ error: 'Task not found' });
  res.json(updated);
});

app.delete('/api/tasks/:id', (req, res) => {
  const removed = deleteTask(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Task not found' });
  res.json(removed);
});

app.post('/api/notes', (req, res) => {
  const note = addNote(req.body?.content);
  if (!note) return res.status(400).json({ error: 'Note content is required' });
  res.json(note);
});

app.delete('/api/notes/:id', (req, res) => {
  const removed = deleteNote(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Note not found' });
  res.json(removed);
});

app.post('/api/protocol', (req, res) => {
  const protocol = setProtocol(req.body?.protocol);
  broadcast({ type: 'hud_event', event: { type: 'protocol_change', payload: { protocol } } });
  res.json({ protocol });
});

// Direct Quick-Action Tool Execution endpoint
app.post('/api/tool', async (req, res) => {
  const { name, args } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Tool name is required' });
  const result = await executeTool(name, args || {});
  if (result.hudEvent) {
    broadcast({ type: 'hud_event', event: result.hudEvent });
  }
  res.json(result);
});

// Local offline command endpoint (used when Gemini API key is absent or in Local Mode)
app.post('/api/local-command', async (req, res) => {
  const { text } = req.body || {};
  const outcome = await handleLocalCommand(text);
  for (const item of outcome.toolResults || []) {
    if (item.result?.hudEvent) {
      broadcast({ type: 'hud_event', event: item.result.hudEvent });
    }
  }
  res.json(outcome);
});

// --- HTTP + WebSocket Server ---

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  clients.add(ws);

  const sendJson = (payload) => {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  };

  const liveSession = new JarvisLiveSession(ws, sendJson);

  // Send initial boot state immediately
  sendJson({
    type: 'init',
    config: getPublicConfig(),
    memory: getMemorySnapshot(),
    telemetry: getLatestTelemetry(),
  });

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case 'live_connect':
        await liveSession.connect();
        break;
      case 'live_disconnect':
        liveSession.disconnect();
        break;
      case 'audio_chunk':
        liveSession.sendAudioChunk(msg.data);
        break;
      case 'audio_end':
        liveSession.sendAudioStreamEnd();
        break;
      case 'video_frame':
        liveSession.sendVideoFrame(msg.data);
        break;
      case 'text_input':
        if (liveSession.connected) {
          liveSession.sendText(msg.text);
        } else {
          // Automatically fall back to local PC command engine
          const outcome = await handleLocalCommand(msg.text);
          for (const item of outcome.toolResults || []) {
            sendJson({
              type: 'tool_result',
              id: `local-${Date.now()}`,
              name: item.name,
              ok: item.result.ok,
              summary: item.result.summary,
            });
            if (item.result?.hudEvent) {
              sendJson({ type: 'hud_event', event: item.result.hudEvent });
            }
          }
          sendJson({
            type: 'local_reply',
            text: outcome.reply,
          });
        }
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    liveSession.disconnect();
    clients.delete(ws);
  });

  ws.on('error', () => {
    liveSession.disconnect();
    clients.delete(ws);
  });
});

// Start real-time Windows telemetry broadcast loop
startTelemetryLoop((telemetry) => {
  broadcast({ type: 'telemetry', payload: telemetry });
}, 2000);

const cfg = getRuntimeConfig();
server.listen(cfg.port, '127.0.0.1', () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║          J.A.R.V.I.S. TACTICAL AI HUD — ONLINE               ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║  HUD URL    : http://localhost:${String(cfg.port).padEnd(29)}║`);
  console.log(`║  AI ENGINE  : ${(cfg.apiKey ? cfg.model : 'LOCAL MODE (Set GEMINI_API_KEY in HUD)').padEnd(46)}║`);
  console.log(`║  VOICE      : ${cfg.voice.padEnd(46)}║`);
  console.log('╚══════════════════════════════════════════════════════════════╝');
  console.log('');
});

function shutdown() {
  stopTelemetryLoop();
  wss.close();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
