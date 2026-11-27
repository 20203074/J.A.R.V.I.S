import os from 'os';
import si from 'systeminformation';

let staticInfo = null;
let latestTelemetry = null;
let pollingTimer = null;
let lastSlowPoll = 0;
let cachedDisk = { percent: 0, usedGb: 0, totalGb: 0, mount: 'C:' };
let cachedBattery = { hasBattery: false, percent: 100, isCharging: true };

async function initStaticInfo() {
  if (staticInfo) return staticInfo;
  try {
    const [cpu, osInfo, graphics] = await Promise.all([
      si.cpu().catch(() => ({})),
      si.osInfo().catch(() => ({})),
      si.graphics().catch(() => ({ controllers: [] })),
    ]);
    const primaryGpu = graphics?.controllers?.[0];
    staticInfo = {
      hostname: os.hostname(),
      platform: osInfo.distro || `${os.type()} ${os.release()}`,
      arch: os.arch(),
      cpuBrand: `${cpu.manufacturer || ''} ${cpu.brand || 'Processor'}`.trim(),
      cpuCores: cpu.cores || os.cpus().length,
      cpuSpeed: cpu.speed || 0,
      gpuModel: primaryGpu ? primaryGpu.model : 'Integrated Graphics',
      totalMemGb: Number((os.totalmem() / (1024 ** 3)).toFixed(1)),
    };
  } catch {
    staticInfo = {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      cpuBrand: os.cpus()[0]?.model || 'CPU',
      cpuCores: os.cpus().length,
      cpuSpeed: 0,
      gpuModel: 'System GPU',
      totalMemGb: Number((os.totalmem() / (1024 ** 3)).toFixed(1)),
    };
  }
  return staticInfo;
}

export async function collectTelemetry() {
  const info = await initStaticInfo();
  const now = Date.now();

  const [load, mem, net] = await Promise.all([
    si.currentLoad().catch(() => ({ currentLoad: 0, cpus: [] })),
    si.mem().catch(() => ({ active: os.totalmem() - os.freemem(), total: os.totalmem() })),
    si.networkStats().catch(() => []),
  ]);

  // Poll disk and battery every 15 seconds to keep telemetry ultra-lightweight
  if (now - lastSlowPoll > 15000) {
    lastSlowPoll = now;
    const [disks, battery] = await Promise.all([
      si.fsSize().catch(() => []),
      si.battery().catch(() => ({ hasBattery: false, percent: 100, isCharging: true })),
    ]);
    const mainDisk = disks.find((d) => /^c:/i.test(d.mount || d.fs)) || disks[0];
    if (mainDisk && mainDisk.size) {
      cachedDisk = {
        mount: mainDisk.mount || 'C:',
        percent: Math.round(mainDisk.use || 0),
        usedGb: Number((mainDisk.used / (1024 ** 3)).toFixed(1)),
        totalGb: Number((mainDisk.size / (1024 ** 3)).toFixed(1)),
      };
    }
    cachedBattery = {
      hasBattery: Boolean(battery.hasBattery),
      percent: typeof battery.percent === 'number' ? Math.round(battery.percent) : 100,
      isCharging: Boolean(battery.isCharging),
    };
  }

  const totalMem = mem.total || os.totalmem();
  const usedMem = mem.active || (totalMem - os.freemem());
  const memPercent = Math.min(100, Math.round((usedMem / totalMem) * 100));

  const rxSec = Array.isArray(net)
    ? net.reduce((acc, iface) => acc + Math.max(0, iface.rx_sec || 0), 0)
    : 0;
  const txSec = Array.isArray(net)
    ? net.reduce((acc, iface) => acc + Math.max(0, iface.tx_sec || 0), 0)
    : 0;

  latestTelemetry = {
    timestamp: now,
    static: info,
    cpu: {
      percent: Math.min(100, Math.round(load.currentLoad || 0)),
      cores: Array.isArray(load.cpus)
        ? load.cpus.slice(0, 12).map((c) => Math.round(c.load || 0))
        : [],
    },
    memory: {
      percent: memPercent,
      usedGb: Number((usedMem / (1024 ** 3)).toFixed(1)),
      totalGb: Number((totalMem / (1024 ** 3)).toFixed(1)),
    },
    disk: cachedDisk,
    battery: cachedBattery,
    network: {
      downKbps: Number((rxSec / 1024).toFixed(1)),
      upKbps: Number((txSec / 1024).toFixed(1)),
    },
    uptimeSec: Math.floor(os.uptime()),
  };

  return latestTelemetry;
}

export async function getFullDiagnostics() {
  const telemetry = await collectTelemetry();
  let topProcesses = [];
  try {
    const procs = await si.processes();
    topProcesses = (procs.list || [])
      .filter((p) => p.name && p.name !== 'System Idle Process')
      .sort((a, b) => (b.cpu || 0) - (a.cpu || 0))
      .slice(0, 5)
      .map((p) => ({
        name: p.name,
        cpu: Number((p.cpu || 0).toFixed(1)),
        mem: Number((p.mem || 0).toFixed(1)),
      }));
  } catch {
    topProcesses = [];
  }

  return {
    ...telemetry,
    topProcesses,
  };
}

export function getLatestTelemetry() {
  return latestTelemetry;
}

export function startTelemetryLoop(onTick, intervalMs = 2000) {
  if (pollingTimer) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const data = await collectTelemetry();
      onTick(data);
    } catch (err) {
      console.warn('[Telemetry] Tick error:', err.message);
    } finally {
      running = false;
    }
  };
  tick();
  pollingTimer = setInterval(tick, intervalMs);
}

export function stopTelemetryLoop() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
}
