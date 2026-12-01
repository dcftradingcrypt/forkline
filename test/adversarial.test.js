import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, frameAt, requestAt, validateConfig } from '../src/engine.js';
import { SCENARIOS, createScenario } from '../src/scenarios.js';

// Independent checks derive counts from the request ledger or physical stage
// transitions, rather than trusting the engine's replay counters.
const cached = new Map();
function scenarioResult(id) {
  if (!cached.has(id)) cached.set(id, simulate(createScenario(id)));
  return cached.get(id);
}

function smallConfig(seed = 43) {
  const config = createScenario('retry');
  Object.assign(config, { seed, duration: 15, branchAt: 3.25 });
  config.workload = { baseRps: 7, peakRps: 25, burstStart: 5, burstEnd: 10 };
  config.fault = { start: 6.5, end: 8.75, slowdown: 8 };
  Object.assign(config.baseline, { workers: 2, dbConnections: 1, queueLimit: 8, timeoutMs: 350, maxRetries: 2, retryDelayMs: 50 });
  Object.assign(config.variant, { workers: 4, dbConnections: 2, queueLimit: 5, timeoutMs: 900, maxRetries: 1, retryDelayMs: 180, jitter: true, circuitBreaker: true });
  return config;
}

function ledgerMetrics(run, time) {
  const counts = { arrived: 0, success: 0, timeout: 0, rejected: 0, pending: 0 };
  const latencies = [];
  for (const request of run.requests) {
    if (request.arrival > time) continue;
    counts.arrived++;
    if (request.end !== null && request.end <= time) {
      counts[request.status]++;
      if (request.status === 'success') latencies.push((request.end - request.arrival) * 1000);
    } else counts.pending++;
  }
  latencies.sort((a, b) => a - b);
  return { ...counts, p95Ms: latencies.length ? latencies[Math.ceil(latencies.length * 0.95) - 1] : null };
}

function physicalCounts(run, time) {
  const workers = new Set();
  const database = new Set();
  const outerQueue = new Set();
  const dbQueue = new Set();
  for (const event of run.events) {
    if (event.time > time) break;
    const key = `${event.requestId}:${event.attempt}`;
    if (event.kind === 'queue' && event.node === 'gateway') outerQueue.add(key);
    if (event.kind === 'start' && event.node === 'worker') {
      workers.add(key);
      outerQueue.delete(key);
    }
    if (event.kind === 'timeout' && event.node === 'gateway') outerQueue.delete(key);
    if (event.kind === 'queue' && event.node === 'database') dbQueue.add(key);
    if (event.kind === 'start' && event.node === 'database') {
      database.add(key);
      dbQueue.delete(key);
    }
    if (event.kind === 'finish' && event.node === 'database') {
      workers.delete(key);
      database.delete(key);
    }
  }
  return { workers: workers.size, database: database.size, outerQueue: outerQueue.size, dbQueue: dbQueue.size };
}

function checkFrame(run, time, label) {
  const frame = frameAt(run, time);
  assert.equal(frame.time, time, `${label}: exact replay time`);
  const expected = ledgerMetrics(run, time);
  for (const key of Object.keys(expected)) assert.equal(frame.metrics[key], expected[key], `${label}: ${key}`);
  assert.equal(frame.metrics.arrived, frame.metrics.success + frame.metrics.timeout + frame.metrics.rejected + frame.metrics.pending, `${label}: logical conservation`);
  assert.equal(frame.metrics.successRate, expected.arrived ? expected.success / expected.arrived : 0, `${label}: success denominator`);
  assert.ok(Number.isFinite(frame.metrics.throughput) && frame.metrics.throughput >= 0, `${label}: finite throughput`);
  const physical = physicalCounts(run, time);
  assert.equal(frame.nodes.gateway.queued, physical.outerQueue, `${label}: outer queue`);
  assert.equal(frame.nodes.worker.active, physical.workers, `${label}: occupied worker slots`);
  assert.equal(frame.nodes.database.active, physical.database, `${label}: active database connections`);
  assert.equal(frame.nodes.database.queued, physical.dbQueue, `${label}: database waiting attempts`);
  assert.equal(frame.active.length, Math.min(180, physical.workers + physical.outerQueue), `${label}: visible real work sample`);
  assert.equal(new Set(frame.active.map(work => `${work.id}:${work.attempt}`)).size, frame.active.length, `${label}: no duplicate work glyphs`);
  for (const work of frame.active) {
    assert.ok(work.progress >= 0 && work.progress <= 1 && Number.isFinite(work.progress), `${label}: bounded progress`);
    assert.ok(work.age >= 0 && Number.isFinite(work.age), `${label}: bounded age`);
    assert.ok(run.requests[work.id - 1].arrival <= time, `${label}: no unborn glyph`);
  }
}

test('adversarial: all presets conserve logical requests and physical work at arbitrary times', () => {
  for (const scenario of SCENARIOS) {
    const result = scenarioResult(scenario.id);
    const times = [0, 0.137, 1.123, result.config.branchAt - 1e-7, result.config.branchAt, 17.777, 25.031, 39.849, 59.997, result.config.duration];
    for (const side of ['baseline', 'variant']) {
      const run = result[side];
      for (const time of times) checkFrame(run, time, `${scenario.id}/${side}/${time}`);
      assert.deepEqual(run.summary, frameAt(run, run.duration).metrics);
      for (const request of run.requests) {
        const terminal = request.events.filter(event => event.terminal && ['success', 'timeout', 'reject'].includes(event.kind));
        assert.equal(terminal.length, request.status === 'pending' ? 0 : 1, `${scenario.id}/${side}/#${request.id}: one terminal outcome`);
        assert.ok(request.events.every((event, i, events) => !i || event.time >= events[i - 1].time), 'per-request ledger chronological');
      }
      assert.ok(run.events.every((event, i, events) => !i || event.time >= events[i - 1].time), 'world ledger chronological');
    }
  }
});

test('adversarial: seeds and changed policies never change the common prefix', () => {
  for (const seed of [0, 1, 2, 17, 91, 1234567, 0xffffffff]) {
    const config = smallConfig(seed);
    const result = simulate(config);
    const prefix = run => run.events.filter(event => event.time < config.branchAt);
    assert.deepEqual(prefix(result.baseline), prefix(result.variant), `seed ${seed}: identical event prefix`);
    assert.deepEqual(frameAt(result.baseline, config.branchAt - 1e-7), frameAt(result.variant, config.branchAt - 1e-7), `seed ${seed}: identical state prefix`);
    assert.deepEqual(result.baseline.requests.map(({ id, arrival }) => ({ id, time: arrival })), result.arrivals);
    assert.deepEqual(result.variant.requests.map(({ id, arrival }) => ({ id, time: arrival })), result.arrivals);
    for (const side of ['baseline', 'variant']) {
      for (const time of [3.251, 6.73, 8.749, 8.75, 12.037, 15]) checkFrame(result[side], time, `seed ${seed}/${side}/${time}`);
    }
  }
});

test('adversarial: a no-op change yields identical complete worlds, including replay data', () => {
  for (const branchAt of [0, 3.25, 15]) {
    const config = smallConfig();
    config.variant = structuredClone(config.baseline);
    config.branchAt = branchAt;
    const result = simulate(config);
    assert.deepEqual(result.baseline, result.variant, `no-op branch at ${branchAt}`);
  }
});

test('adversarial: a branch at the experiment cutoff cannot change the completed experiment', () => {
  const config = smallConfig();
  config.branchAt = config.duration;
  const result = simulate(config);
  assert.deepEqual(result.baseline, result.variant);
});

test('adversarial: rewind and structured-clone replay are deterministic and do not mutate history', () => {
  const result = simulate(smallConfig());
  const preserved = structuredClone(result);
  for (const side of ['baseline', 'variant']) {
    const run = result[side];
    for (const time of [14.333, 2.777, 15, 0, 8.012, 2.777]) {
      assert.deepEqual(frameAt(run, time), frameAt(preserved[side], time));
      for (const id of [1, 8, 29, run.requests.length]) assert.deepEqual(requestAt(run, id, time), requestAt(preserved[side], id, time));
    }
    assert.deepEqual(run, preserved[side], 'read-only replay must leave the run intact');
  }
  assert.deepEqual(result, simulate(smallConfig()), 'full rerun reproducibility');
});

test('adversarial: request inspection does not reveal a later success or failure', () => {
  const result = scenarioResult('retry');
  for (const side of ['baseline', 'variant']) {
    const run = result[side];
    for (const status of ['success', 'timeout', 'rejected']) {
      const request = run.requests.find(item => item.status === status && item.end > item.arrival);
      if (!request) continue;
      assert.equal(requestAt(run, request.id, request.arrival - 1e-7), null);
      const previous = requestAt(run, request.id, request.end - 1e-7);
      assert.equal(previous.status, 'pending');
      assert.equal(previous.end, null);
      assert.ok(previous.events.every(event => event.time <= request.end - 1e-7));
      assert.equal(requestAt(run, request.id, request.end).status, status);
    }
    assert.equal(requestAt(run, 0), null);
    assert.equal(requestAt(run, run.requests.length + 1), null);
    assert.equal(requestAt(run, 1.5), null);
  }
});

test('adversarial: timeouts leave real occupied work, and late work cannot become a success', () => {
  const config = smallConfig();
  config.branchAt = 0;
  config.workload = { baseRps: 2, peakRps: 2, burstStart: 0, burstEnd: 15 };
  config.fault = { start: 0, end: 0, slowdown: 1 };
  Object.assign(config.baseline, { workers: 4, dbConnections: 4, serviceMs: 1000, dbMs: 500, timeoutMs: 100, queueLimit: 8, maxRetries: 0, circuitBreaker: false });
  config.variant = structuredClone(config.baseline);
  const run = simulate(config).baseline;
  const first = run.requests[0];
  assert.equal(first.status, 'timeout');
  const time = first.end + 0.1;
  const frame = frameAt(run, time);
  assert.ok(frame.nodes.worker.active > 0);
  assert.ok(frame.metrics.abandonedWork > 0);
  assert.ok(frame.active.some(work => work.id === first.id && work.abandoned));
  assert.ok(first.events.some(event => event.kind === 'finish' && event.node === 'database' && event.time > first.end));
  assert.equal(first.events.some(event => event.kind === 'success'), false);
  assert.equal(run.summary.success, 0);
  assert.equal(run.summary.p95Ms, null);
});

test('adversarial: breaker rejections are terminal failures and cooldown permits a new probe', () => {
  const config = smallConfig();
  config.branchAt = 0;
  config.workload = { baseRps: 20, peakRps: 20, burstStart: 0, burstEnd: 15 };
  config.fault = { start: 0, end: 0, slowdown: 1 };
  Object.assign(config.baseline, { workers: 4, dbConnections: 4, serviceMs: 600, dbMs: 100, timeoutMs: 100, queueLimit: 10, maxRetries: 0, circuitBreaker: true });
  config.variant = structuredClone(config.baseline);
  const run = simulate(config).baseline;
  const rejects = run.events.filter(event => event.kind === 'reject' && event.reason === 'circuit breaker open');
  assert.ok(rejects.length > 0);
  assert.ok(run.events.filter(event => event.kind === 'breaker-open').length >= 2);
  assert.ok(run.events.some(event => event.kind === 'breaker-half-open'));
  assert.equal(run.summary.breakerRejected, rejects.length);
  assert.equal(run.summary.success, 0);
  for (const event of rejects) {
    assert.equal(event.terminal, true);
    assert.equal(requestAt(run, event.requestId, event.time).status, 'rejected');
    assert.ok(!run.requests[event.requestId - 1].events.some(next => next.kind === 'success'));
  }
});

test('adversarial: finite input limits stop pathological work before simulation', () => {
  const cases = [
    ['duration', NaN], ['duration', Infinity], ['duration', 1e9], ['seed', -1], ['seed', 2 ** 32],
    ['seed', 1.2], ['branchAt', -1], ['branchAt', 16], ['workload.baseRps', '24'],
    ['workload.peakRps', 1e12], ['fault.slowdown', Infinity], ['fault.slowdown', 0],
    ['baseline.workers', 0], ['baseline.workers', 1.25], ['baseline.maxRetries', 1e9],
    ['baseline.queueLimit', 1e12], ['baseline.timeoutMs', null], ['variant.jitter', 1],
    ['variant.circuitBreaker', 'false'], ['variant.dbConnections', undefined],
  ];
  for (const [path, value] of cases) {
    const config = smallConfig();
    const parts = path.split('.');
    const object = parts.length === 2 ? config[parts[0]] : config;
    object[parts.at(-1)] = value;
    assert.throws(() => simulate(config), Error, `invalid ${path}=${String(value)}`);
  }
  const expensive = smallConfig();
  Object.assign(expensive, { duration: 120, branchAt: 0 });
  expensive.workload = { baseRps: 120, peakRps: 200, burstStart: 0, burstEnd: 120 };
  assert.throws(() => simulate(expensive), /budget/i);
  for (const input of [null, [], 'not an experiment', { version: 2 }]) assert.throws(() => validateConfig(input), Error);
});

test('adversarial: unknown imported fields cannot alter the model or survive normalization', () => {
  const original = smallConfig();
  const config = JSON.parse(JSON.stringify(original));
  config.unknown = '<script>alert(1)</script>';
  config.baseline.unknown = { constructor: 'untrusted' };
  Object.defineProperty(config, '__proto__', { value: { polluted: true }, enumerable: true });
  const normalized = validateConfig(config);
  assert.deepEqual(normalized, validateConfig(original));
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.hasOwn(normalized, '__proto__'), false);
});

test('adversarial: replay clamps finite times and rejects nonfinite times', () => {
  const run = scenarioResult('surge').baseline;
  assert.deepEqual(frameAt(run, -100), frameAt(run, 0));
  assert.deepEqual(frameAt(run, 10000), frameAt(run, run.duration));
  for (const value of [NaN, Infinity, -Infinity, '5', undefined]) {
    assert.throws(() => frameAt(run, value), /finite/i);
    if (value !== undefined) assert.throws(() => requestAt(run, 1, value), /finite/i);
  }
});
