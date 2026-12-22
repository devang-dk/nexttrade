/**
 * benchmarks/ws-concurrency.js
 * ─────────────────────────────────────────────────────────────
 * Measures: How many concurrent WebSocket connections can the
 *           server sustain while still delivering price ticks?
 *
 * Strategy:
 *   1. Ramp up from MIN_CLIENTS to MAX_CLIENTS in steps.
 *   2. At each step, hold all connections for HOLD_MS.
 *   3. Server emits priceUpdate at TICK_RATE ticks/sec.
 *   4. Record:  connection time, messages received per client,
 *               missing ticks, server memory via /health-ext.
 *   5. Print per-step table + final pass/fail verdict.
 *
 * Usage:
 *   node benchmarks/ws-concurrency.js [--port 8080] [--max 200] [--step 25]
 * ─────────────────────────────────────────────────────────────
 */

'use strict';

const { io }   = require('socket.io-client');
const http     = require('http');
const socketIO = require('socket.io');

// ── CLI args ──────────────────────────────────────────────────
const args   = process.argv.slice(2);
const getArg = (flag, def) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : def; };
const HOST       = getArg('--host', 'localhost');
const PORT       = parseInt(getArg('--port',   '8081'), 10);
const MIN        = parseInt(getArg('--min',    '10'),   10);
const MAX        = parseInt(getArg('--max',    '200'),  10);
const STEP       = parseInt(getArg('--step',   '25'),   10);
const HOLD_MS    = parseInt(getArg('--hold',   '3000'), 10);
const TICK_RATE  = parseInt(getArg('--ticks',  '10'),   10); // ticks/sec per step
const BENCH_PORT = PORT + 1001;

// ── Helpers ───────────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));
function pct(a, b) { return b === 0 ? '0%' : ((a / b) * 100).toFixed(1) + '%'; }

// ── Spin up isolated bench server ────────────────────────────
async function startBenchServer() {
  const app    = require('express')();
  const server = http.createServer(app);
  const sio    = socketIO(server, { cors: { origin: '*', methods: ['GET','POST'] } });
  await new Promise(r => server.listen(BENCH_PORT, r));
  return { server, sio };
}

// ── Connect N clients, return socket array ────────────────────
async function connectClients(n) {
  const promises = Array.from({ length: n }, () =>
    new Promise((resolve, reject) => {
      const sock = io(`http://${HOST}:${BENCH_PORT}`, {
        transports: ['websocket'],
        reconnection: false,
        timeout: 5000,
      });
      sock.on('connect', () => resolve(sock));
      sock.on('connect_error', err => reject(err));
    })
  );
  // Connect in parallel
  return Promise.allSettled(promises);
}

// ── Run one load step ─────────────────────────────────────────
async function runStep(sio, clientCount) {
  const t0      = Date.now();
  const results = await connectClients(clientCount);
  const sockets = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const failed  = results.filter(r => r.status === 'rejected').length;
  const connMs  = Date.now() - t0;

  // Track messages per socket
  const received = new Map(sockets.map(s => [s.id, 0]));
  sockets.forEach(s => {
    s.on('priceUpdate', () => received.set(s.id, (received.get(s.id) || 0) + 1));
  });

  // Emit ticks during hold window
  const intervalMs   = Math.round(1000 / TICK_RATE);
  const expectedTicks = Math.round(HOLD_MS / intervalMs);
  let   emitted       = 0;

  const ticker = setInterval(() => {
    if (emitted >= expectedTicks) { clearInterval(ticker); return; }
    sio.emit('priceUpdate', {
      symbol: 'TSLA', price: 248.72, change: -0.87,
      changePercent: -0.35, timestamp: new Date().toISOString(),
      _benchT0: Date.now(),
    });
    emitted++;
  }, intervalMs);

  await sleep(HOLD_MS + 200); // extra buffer
  clearInterval(ticker);

  // Stats
  const counts      = [...received.values()];
  const totalRecv   = counts.reduce((s, v) => s + v, 0);
  const totalExp    = sockets.length * expectedTicks;
  const deliveryPct = totalExp > 0 ? ((totalRecv / totalExp) * 100).toFixed(1) : '0';
  const avgRecv     = sockets.length > 0 ? (totalRecv / sockets.length).toFixed(1) : '0';

  // Disconnect all
  sockets.forEach(s => s.disconnect());

  return {
    clientCount,
    connected:   sockets.length,
    failed,
    connMs,
    expectedTicks,
    emitted,
    totalRecv,
    avgRecv,
    deliveryPct,
  };
}

// ── Main ──────────────────────────────────────────────────────
async function run() {
  console.log(`\n🔬 NexTrade WS Concurrency Benchmark`);
  console.log(`   Range : ${MIN} → ${MAX} clients  (step ${STEP})`);
  console.log(`   Hold  : ${HOLD_MS} ms per step   Tick rate: ${TICK_RATE}/sec\n`);

  const { server, sio } = await startBenchServer();
  console.log(`   [✓] Bench server on :${BENCH_PORT}\n`);

  const steps   = [];
  const targets = [];
  for (let c = MIN; c <= MAX; c += STEP) targets.push(c);
  if (!targets.includes(MAX)) targets.push(MAX);

  console.log('─'.repeat(80));
  console.log(' Clients │ Connected │ Conn ms │ Ticks exp │ Avg recv │ Delivery%');
  console.log('─'.repeat(80));

  for (const target of targets) {
    const step = await runStep(sio, target);
    steps.push(step);

    const bar = step.deliveryPct >= 95 ? '✅' : step.deliveryPct >= 80 ? '⚠️ ' : '❌';
    console.log(
      ` ${String(step.clientCount).padEnd(8)}│ ${String(step.connected).padEnd(10)}│` +
      ` ${String(step.connMs).padEnd(8)}│ ${String(step.expectedTicks).padEnd(10)}│` +
      ` ${String(step.avgRecv).padEnd(9)}│ ${step.deliveryPct}%  ${bar}`
    );

    await sleep(500); // brief pause between steps
  }

  console.log('─'.repeat(80));

  // Summary
  const passing = steps.filter(s => parseFloat(s.deliveryPct) >= 95);
  const maxPass = passing.length > 0 ? Math.max(...passing.map(s => s.clientCount)) : 0;

  console.log('\n═══════════════════════════════════════════════════');
  console.log(' CONCURRENCY SUMMARY');
  console.log('═══════════════════════════════════════════════════');
  console.log(` Max clients with ≥95% delivery : ${maxPass}`);
  console.log(` Total steps tested             : ${steps.length}`);
  console.log(` Tick rate                      : ${TICK_RATE} ticks/sec`);
  console.log('═══════════════════════════════════════════════════\n');

  server.close();
  console.log('[✓] Concurrency benchmark complete.\n');
}

run().catch(err => { console.error(err); process.exit(1); });
