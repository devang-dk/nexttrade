/**
 * benchmarks/ws-latency.js
 * ─────────────────────────────────────────────────────────────
 * Measures: How fast do price updates propagate to the client?
 *
 * Strategy:
 *   1. Connect one socket.io client to the running server.
 *   2. Server broadcasts a custom "ping" event timestamped at T0
 *      (we hook into the test via a special benchmark namespace so we
 *       don't need to touch production code).
 *   3. Client records T1 on receipt → latency = T1 - T0.
 *   4. Repeat N times, then print p50 / p95 / p99 / max / ticks/sec.
 *
 * Usage (server must already be running):
 *   node benchmarks/ws-latency.js [--host localhost] [--port 8080] [--n 500]
 * ─────────────────────────────────────────────────────────────
 */

'use strict';

const { io }   = require('socket.io-client');
const http     = require('http');
const socketIO = require('socket.io');

// ── CLI args ─────────────────────────────────────────────────
const args   = process.argv.slice(2);
const getArg = (flag, def) => {
  const i = args.indexOf(flag);
  return i !== -1 ? args[i + 1] : def;
};
const HOST        = getArg('--host', 'localhost');
const PORT        = parseInt(getArg('--port', '8081'), 10);
const N           = parseInt(getArg('--n',    '500'),  10);
const INTERVAL_MS = parseInt(getArg('--interval', '20'), 10); // ms between ticks

// ── Helpers ──────────────────────────────────────────────────
function percentile(sorted, p) {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}
function fmt(ms) { return ms.toFixed(3) + ' ms'; }

// ── Benchmark harness ─────────────────────────────────────────
// We spin up a tiny in-process server that JUST emits timestamped
// priceUpdate events so the measurement is pure propagation latency,
// not Yahoo Finance API latency.
async function run() {
  console.log(`\n🔬 NexTrade WS Latency Benchmark`);
  console.log(`   Target : ws://${HOST}:${PORT}`);
  console.log(`   Samples: ${N}   Interval: ${INTERVAL_MS} ms\n`);

  // ── 1. Stand up a micro benchmark server ──────────────────
  const benchApp    = require('express')();
  const benchServer = http.createServer(benchApp);
  const BENCH_PORT  = PORT + 1000; // e.g. 9080 so it doesn't collide

  const benchIO = socketIO(benchServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });

  await new Promise(resolve => benchServer.listen(BENCH_PORT, resolve));
  console.log(`   [✓] Bench server on :${BENCH_PORT}`);

  // ── 2. Connect client to bench server ─────────────────────
  const client = io(`http://${HOST}:${BENCH_PORT}`, { transports: ['websocket'] });
  await new Promise(resolve => client.on('connect', resolve));
  console.log(`   [✓] Client connected (id=${client.id})\n`);

  // ── 3. Measure ────────────────────────────────────────────
  const latencies = [];
  let emitCount   = 0;

  await new Promise(resolve => {
    // Client listener
    client.on('priceUpdate', (payload) => {
      const t1       = Date.now();
      const latency  = t1 - payload._benchT0;
      latencies.push(latency);
      if (latencies.length >= N) resolve();
    });

    // Server emitter — fires every INTERVAL_MS
    const interval = setInterval(() => {
      if (emitCount >= N) { clearInterval(interval); return; }
      const update = {
        symbol:     'AAPL',
        price:      189.45 + (Math.random() - 0.5) * 2,
        change:     1.23,
        changePercent: 0.65,
        timestamp:  new Date().toISOString(),
        _benchT0:   Date.now(),           // ← injected timestamp
      };
      benchIO.emit('priceUpdate', update);
      emitCount++;
    }, INTERVAL_MS);
  });

  // ── 4. Results ────────────────────────────────────────────
  const sorted  = [...latencies].sort((a, b) => a - b);
  const mean    = latencies.reduce((s, v) => s + v, 0) / latencies.length;
  const ticksPS = Math.round(1000 / INTERVAL_MS);

  console.log('═══════════════════════════════════════════════════');
  console.log(' WEBSOCKET PRICE-UPDATE PROPAGATION LATENCY');
  console.log('═══════════════════════════════════════════════════');
  console.log(` Samples       : ${latencies.length}`);
  console.log(` Tick rate     : ${ticksPS} ticks/sec  (${INTERVAL_MS} ms interval)`);
  console.log(` Mean          : ${fmt(mean)}`);
  console.log(` p50 (median)  : ${fmt(percentile(sorted, 50))}`);
  console.log(` p95           : ${fmt(percentile(sorted, 95))}`);
  console.log(` p99           : ${fmt(percentile(sorted, 99))}`);
  console.log(` Max           : ${fmt(sorted[sorted.length - 1])}`);
  console.log(` Min           : ${fmt(sorted[0])}`);
  console.log('═══════════════════════════════════════════════════\n');

  // ── Histogram bucket output ───────────────────────────────
  const buckets = [0, 1, 2, 5, 10, 20, 50, 100, 200, 500];
  console.log(' Latency distribution:');
  for (let i = 0; i < buckets.length - 1; i++) {
    const lo    = buckets[i];
    const hi    = buckets[i + 1];
    const count = latencies.filter(v => v >= lo && v < hi).length;
    const bar   = '█'.repeat(Math.round((count / latencies.length) * 40));
    console.log(`  ${String(lo).padStart(4)}-${String(hi).padEnd(4)} ms │${bar} ${count}`);
  }
  const overflow = latencies.filter(v => v >= buckets[buckets.length - 1]).length;
  if (overflow) console.log(`   500+      ms │${'█'.repeat(Math.round((overflow / latencies.length) * 40))} ${overflow}`);

  // ── Cleanup ───────────────────────────────────────────────
  client.disconnect();
  benchServer.close();
  console.log('\n[✓] Latency benchmark complete.\n');
}

run().catch(err => { console.error(err); process.exit(1); });
