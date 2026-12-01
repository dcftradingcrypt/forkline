import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, frameAt, requestAt, validateConfig, compareRuns } from '../src/engine.js';
import { SCENARIOS, createScenario } from '../src/scenarios.js';

function tiny() {
  const c = createScenario('surge');
  c.duration = 15; c.branchAt = 5;
  c.workload = { baseRps: 3, peakRps: 5, burstStart: 5, burstEnd: 10 };
  c.fault = { start: 7, end: 9, slowdown: 3 };
  c.baseline = { ...c.baseline, workers: 3, dbConnections: 2, queueLimit: 12 };
  c.variant = { ...c.baseline };
  return c;
}

test('model is reproducible and does not mutate caller configuration', () => {
  const c = tiny();
  const before = structuredClone(c);
  const a = simulate(c);
  const b = simulate(c);
  assert.deepEqual(a, b);
  assert.deepEqual(c, before);
  assert.deepEqual(a.baseline, a.variant);
});

test('different future policies preserve the entire event prefix', () => {
  const c = createScenario('retry');
  c.branchAt = 21.137;
  const r = simulate(c);
  assert.deepEqual(r.baseline.events.filter(e => e.time < c.branchAt), r.variant.events.filter(e => e.time < c.branchAt));
  for (const t of [0, 3.141, 12, 20, c.branchAt - 1e-7]) assert.deepEqual(frameAt(r.baseline, t), frameAt(r.variant, t));
});

test('moving the branch to the horizon has no effect', () => {
  const c = tiny(); c.variant.workers = 8; c.branchAt = c.duration;
  const r = simulate(c);
  assert.deepEqual(r.baseline, r.variant);
});

test('future queue draining cannot leak through a past frame', () => {
  const c = tiny();
  c.workload = { baseRps: 30, peakRps: 30, burstStart: 5, burstEnd: 10 };
  c.baseline = { ...c.baseline, workers: 1, dbConnections: 1, dbMs: 500, queueLimit: 500, timeoutMs: 10000, maxRetries: 0 };
  c.variant = { ...c.baseline, workers: 8, dbConnections: 8 };
  const r = simulate(c);
  assert(frameAt(r.baseline, 4).nodes.gateway.queued > 20);
  assert.deepEqual(frameAt(r.baseline, 4), frameAt(r.variant, 4));
});

test('selected real work remains in the bounded sample under heavy load', () => {
  const c = tiny();
  c.workload = { baseRps: 120, peakRps: 200, burstStart: 5, burstEnd: 10 };
  c.baseline = { ...c.baseline, workers: 64, dbConnections: 1, dbMs: 500, queueLimit: 500, timeoutMs: 10000, maxRetries: 0 };
  c.variant = { ...c.baseline };
  const run = simulate(c).baseline;
  const regular = frameAt(run, 6);
  assert.equal(regular.active.length, 180);
  const visible = new Set(regular.active.map(value => value.id));
  const omitted = run.replay.spans.find(span => span.start <= 6 && span.end > 6 && !visible.has(span.id));
  assert(omitted);
  const selected = frameAt(run, 6, { selectedRequestId: omitted.id });
  assert.equal(selected.active.length, 180);
  assert(selected.active.some(value => value.id === omitted.id && value.attempt === omitted.attempt && value.node === omitted.node));
  assert.deepEqual(selected.metrics, regular.metrics);
  assert.deepEqual(selected, frameAt(run, 6, { selectedRequestId: omitted.id }));
});

test('logical outcomes are conserved at arbitrary times and after structured clone', () => {
  const c = tiny(); c.baseline.timeoutMs = 100; c.baseline.dbMs = 400; c.variant = { ...c.baseline };
  const r = structuredClone(simulate(c));
  for (const t of [0, 0.151, 5.001, 7.723, 10.123, 14.999, 15]) {
    const f = frameAt(r.baseline, t);
    const counts = { success: 0, timeout: 0, rejected: 0, pending: 0 };
    for (const { id } of r.arrivals) {
      const request = requestAt(r.baseline, id, t);
      if (request) counts[request.status]++;
    }
    for (const key of Object.keys(counts)) assert.equal(f.metrics[key], counts[key]);
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), f.metrics.arrived);
  }
});

test('expired downstream work consumes capacity but cannot later report success', () => {
  const c = tiny();
  c.workload = { baseRps: 4, peakRps: 4, burstStart: 5, burstEnd: 10 };
  c.fault.slowdown = 1;
  c.baseline = { ...c.baseline, workers: 2, dbConnections: 1, dbMs: 800, timeoutMs: 100, maxRetries: 0 };
  c.variant = { ...c.baseline };
  const r = simulate(c);
  const first = r.baseline.requests[0];
  const timeout = first.events.find(e => e.kind === 'timeout');
  const finish = first.events.find(e => e.node === 'database' && e.kind === 'finish');
  assert(timeout && finish && finish.time > timeout.time);
  assert.equal(first.status, 'timeout');
  assert.equal(first.events.filter(e => e.kind === 'success').length, 0);
  assert(frameAt(r.baseline, (timeout.time + finish.time) / 2).metrics.abandonedWork > 0);
});

test('a finite slowdown delays and then releases actual in-flight work', () => {
  const c = tiny();
  c.workload = { baseRps: 1, peakRps: 1, burstStart: 5, burstEnd: 10 };
  c.fault = { start: 1, end: 3, slowdown: 20 };
  c.baseline = { ...c.baseline, workers: 4, dbConnections: 4, dbMs: 2500, timeoutMs: 10000, maxRetries: 0 };
  c.variant = { ...c.baseline };
  const r = simulate(c);
  const span = r.baseline.replay.spans.find(s => s.node === 'database' && s.phase === 'processing' && s.start < c.fault.start && s.end > c.fault.end);
  assert(span, 'a request crosses both fault boundaries');
  const actualWork = span.end - span.start - (c.fault.end - c.fault.start) * (1 - 1 / c.fault.slowdown);
  assert(Math.abs(actualWork - span.workSeconds) < 1e-8);
  assert.equal(frameAt(r.baseline, 2).faultActive, true);
  assert.equal(frameAt(r.baseline, 3).faultActive, false);
});

test('a full waiting queue rejects work rather than pretending to process it', () => {
  const c = tiny();
  c.workload = { baseRps: 30, peakRps: 30, burstStart: 5, burstEnd: 10 };
  c.fault.slowdown = 1;
  c.baseline = { ...c.baseline, workers: 1, dbConnections: 1, dbMs: 500, queueLimit: 0, timeoutMs: 10000, maxRetries: 0 };
  c.variant = { ...c.baseline };
  const run = simulate(c).baseline;
  assert(run.summary.rejected > run.summary.success);
  for (const q of run.requests.filter(q => q.status === 'rejected')) assert(!q.events.some(e => e.kind === 'start'));
  for (const f of run.frames) assert.equal(f.nodes.gateway.queued, 0);
});

test('preset improvements have real, distinct costs and are not outcome overrides', () => {
  const results = Object.fromEntries(SCENARIOS.map(s => [s.id, simulate(s.config)]));
  for (const r of Object.values(results)) {
    assert(r.variant.summary.success > r.baseline.summary.success);
    assert(r.variant.summary.retries < r.baseline.summary.retries);
    const identical = structuredClone(r.config); identical.variant = { ...identical.baseline };
    const same = simulate(identical);
    assert.deepEqual(same.baseline.summary, same.variant.summary);
  }
  assert(results.surge.config.variant.dbConnections > results.surge.config.baseline.dbConnections);
  assert.equal(results.retry.config.variant.workers, results.retry.config.baseline.workers);
  assert.equal(results.retry.config.variant.dbConnections, results.retry.config.baseline.dbConnections);
  assert(results.retry.variant.summary.rejected > results.retry.baseline.summary.rejected);
  assert(results.outage.variant.summary.breakerRejected > 0);
  assert(results.outage.variant.events.some(e => e.kind === 'breaker-close'));
  assert(results.outage.variant.events.some(e => e.kind === 'breaker-half-open'));
});

test('success-only p95 is null when no successful logical requests exist', () => {
  const c = tiny();
  c.baseline = { ...c.baseline, serviceMs: 1000, dbMs: 1000, timeoutMs: 100, maxRetries: 0 };
  c.variant = { ...c.baseline };
  const r = simulate(c);
  assert.equal(r.baseline.summary.success, 0);
  assert.equal(r.baseline.summary.p95Ms, null);
  assert.equal(compareRuns(r).p95DeltaMs, null);
});

test('configuration validation rejects non-finite values and unsupported budgets', () => {
  for (const bad of [NaN, Infinity, -Infinity, '24']) {
    const c = tiny(); c.workload.baseRps = bad;
    assert.throws(() => validateConfig(c), /baseRps/);
  }
  const tooMany = tiny(); tooMany.duration = 120; tooMany.workload = { baseRps: 120, peakRps: 200, burstStart: 0, burstEnd: 120 };
  assert.throws(() => validateConfig(tooMany), /request budget/);
  const flag = tiny(); flag.variant.jitter = 'true'; assert.throws(() => validateConfig(flag), /true or false/);
  const badSeed = tiny(); badSeed.seed = 1.5; assert.throws(() => validateConfig(badSeed), /seed/);
  const reversed = tiny(); reversed.fault.start = 11; reversed.fault.end = 9; assert.throws(() => validateConfig(reversed), /must not exceed/);
});
