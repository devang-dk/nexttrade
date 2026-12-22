/**
 * benchmarks/order-latency.js
 * ─────────────────────────────────────────────────────────────
 * Measures: Order execution / matching latency for Market, Limit,
 *           and Stop orders via the actual REST API.
 *
 * What it times:
 *   T0 = just before fetch() is called  (client sends request)
 *   T1 = when response body is fully parsed  (order created)
 *   Latency = T1 - T0  (includes network + Express + Mongoose)
 *
 * Setup required:
 *   1. Server must be running (node server/server.js)
 *   2. Provide a valid JWT token OR set TEST_EMAIL / TEST_PASSWORD
 *      in .env and this script will log in first.
 *
 * Usage:
 *   node benchmarks/order-latency.js [--port 8080] [--n 100] [--token <jwt>]
 * ─────────────────────────────────────────────────────────────
 */

'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '../server/.env') });

// Use node-fetch if Node < 18, otherwise global fetch is available
const fetchFn = globalThis.fetch || require('node-fetch');

// ── CLI args ──────────────────────────────────────────────────
const args   = process.argv.slice(2);
const getArg = (flag, def) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : def; };
const HOST   = getArg('--host', 'localhost');
const PORT   = parseInt(getArg('--port', '8081'), 10);
const N      = parseInt(getArg('--n',    '100'),  10);
const TOKEN  = getArg('--token', null);
const BASE   = `http://${HOST}:${PORT}`;

// ── Stats helpers ─────────────────────────────────────────────
function percentile(sorted, p) {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}
function stats(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mean   = arr.reduce((s, v) => s + v, 0) / arr.length;
  return {
    mean:  mean.toFixed(2),
    p50:   percentile(sorted, 50).toFixed(2),
    p95:   percentile(sorted, 95).toFixed(2),
    p99:   percentile(sorted, 99).toFixed(2),
    max:   sorted[sorted.length - 1].toFixed(2),
    min:   sorted[0].toFixed(2),
    count: arr.length,
  };
}

// ── Obtain JWT ────────────────────────────────────────────────
async function getToken() {
  if (TOKEN) { console.log('   [✓] Using provided token'); return TOKEN; }

  const email    = process.env.TEST_EMAIL    || 'benchmark@nextrade.test';
  const password = process.env.TEST_PASSWORD || 'BenchPass123!';

  // Try login first
  let res = await fetchFn(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    // Register test user
    console.log('   [i] Registering benchmark test user…');
    res = await fetchFn(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Benchmark Bot', email, password }),
    });
    if (!res.ok) throw new Error(`Registration failed: ${res.status} ${await res.text()}`);

    // Login
    res = await fetchFn(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  }

  const data = await res.json();
  const token = data.token || data.accessToken;
  if (!token) throw new Error(`No token in response: ${JSON.stringify(data)}`);
  console.log('   [✓] Authenticated');
  return token;
}

// ── Place one order, return latency ms ────────────────────────
async function placeOrder(token, orderType, type = 'BUY') {
  const body = {
    symbol:    'AAPL',
    shares:    1,
    price:     189.45,
    orderType,
  };

  const t0  = Date.now();
  const res = await fetchFn(`${BASE}/api/orders/${type.toLowerCase()}`, {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const t1      = Date.now();
  const latency = t1 - t0;

  const data = await res.json();
  return { latency, ok: res.ok, status: res.status, data };
}

// ── Benchmark one order type ──────────────────────────────────
async function benchOrderType(token, orderType, n) {
  const latencies = [];
  const errors    = [];

  for (let i = 0; i < n; i++) {
    try {
      const { latency, ok, status, data } = await placeOrder(token, orderType, 'BUY');
      if (ok) {
        latencies.push(latency);
      } else {
        // Common: insufficient balance — just note it, still track latency
        latencies.push(latency);
        errors.push({ i, status, msg: data.message });
      }
    } catch (err) {
      errors.push({ i, msg: err.message });
    }
    // Brief pause to avoid overwhelming MongoDB on the free tier
    if (i % 10 === 9) await new Promise(r => setTimeout(r, 50));
  }

  return { latencies, errors };
}

// ── Main ──────────────────────────────────────────────────────
async function run() {
  console.log(`\n🔬 NexTrade Order Execution Latency Benchmark`);
  console.log(`   Target : ${BASE}`);
  console.log(`   Samples: ${N} per order type\n`);

  // Health check
  try {
    const h = await fetchFn(`${BASE}/health`);
    if (!h.ok) throw new Error('bad status');
    console.log('   [✓] Server is healthy');
  } catch {
    console.error(`   [✗] Cannot reach ${BASE}/health — is the server running?`);
    process.exit(1);
  }

  const token      = await getToken();
  const orderTypes = ['market', 'limit', 'stop'];
  const results    = {};

  for (const ot of orderTypes) {
    process.stdout.write(`\n   Benchmarking ${ot.toUpperCase()} orders (${N} samples)… `);
    const { latencies, errors } = await benchOrderType(token, ot, N);
    results[ot] = { latencies, errors };
    console.log(`done (${errors.length} non-2xx)`);
  }

  // ── Print report ────────────────────────────────────────────
  console.log('\n\n═══════════════════════════════════════════════════════════════════');
  console.log(' ORDER EXECUTION LATENCY (HTTP round-trip: client → server → DB → back)');
  console.log('═══════════════════════════════════════════════════════════════════');
  console.log(
    ' Type   │ Samples │ Mean ms │  p50   │  p95   │  p99   │  Max   │ Errors'
  );
  console.log('─────────────────────────────────────────────────────────────────────');

  for (const ot of orderTypes) {
    const { latencies, errors } = results[ot];
    if (latencies.length === 0) {
      console.log(` ${ot.padEnd(7)}│ 0       │ —       │  —     │  —     │  —     │  —     │ ${errors.length}`);
      continue;
    }
    const s = stats(latencies);
    console.log(
      ` ${ot.padEnd(7)}│ ${String(s.count).padEnd(8)}│ ${String(s.mean).padEnd(8)}│` +
      ` ${String(s.p50).padEnd(7)}│ ${String(s.p95).padEnd(7)}│` +
      ` ${String(s.p99).padEnd(7)}│ ${String(s.max).padEnd(7)}│ ${errors.length}`
    );
  }
  console.log('═══════════════════════════════════════════════════════════════════\n');

  // ── Breakdown notes ──────────────────────────────────────────
  console.log(' Notes:');
  console.log('   • Market orders   → User.save() + Order.create() + Portfolio.findOne() + .save()');
  console.log('   • Limit/Stop      → Order.create() only (no immediate fill)');
  console.log('   • Subtract ~1-5 ms for local network; remainder is server+Mongoose latency.');
  console.log('   • High p99 often indicates GC pause or Mongoose connection pool saturation.\n');

  // ── Latency histogram for market orders ─────────────────────
  const mLats = results['market'].latencies;
  if (mLats.length > 0) {
    const buckets = [0, 10, 20, 50, 100, 200, 500, 1000, 2000];
    console.log(' Market order latency histogram:');
    for (let i = 0; i < buckets.length - 1; i++) {
      const lo    = buckets[i], hi = buckets[i + 1];
      const count = mLats.filter(v => v >= lo && v < hi).length;
      const bar   = '█'.repeat(Math.round((count / mLats.length) * 40));
      console.log(`  ${String(lo).padStart(5)}-${String(hi).padEnd(5)} ms │${bar} ${count}`);
    }
    const ov = mLats.filter(v => v >= buckets[buckets.length - 1]).length;
    if (ov) console.log(`   2000+      ms │${'█'.repeat(Math.round((ov / mLats.length) * 40))} ${ov}`);
  }

  console.log('\n[✓] Order latency benchmark complete.\n');
}

run().catch(err => { console.error('\n[✗] Fatal:', err.message); process.exit(1); });
