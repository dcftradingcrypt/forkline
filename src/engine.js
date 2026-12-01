/**
 * Forkline's bounded, deterministic discrete-event model.
 * Seconds everywhere except explicitly named *Ms values. No DOM, I/O or clock.
 */

export const LIMITS = Object.freeze({
  duration: [15, 120], baseRps: [1, 120], peakRps: [1, 200],
  workers: [1, 64], dbConnections: [1, 64], serviceMs: [5, 2000],
  dbMs: [5, 3000], queueLimit: [0, 500], timeoutMs: [100, 10000],
  maxRetries: [0, 4], retryDelayMs: [20, 5000], slowdown: [1, 100],
});
const SAMPLE_STEP = 0.25;
const MAX_ARRIVALS = 12000;
const MAX_EVENTS = 600000;
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_SECONDS = 3;
const EPS = 1e-9;
const POLICY_KEYS = ['workers', 'dbConnections', 'serviceMs', 'dbMs', 'queueLimit', 'timeoutMs', 'maxRetries', 'retryDelayMs'];

function number(value, name, min, max, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${name} must be ${integer ? 'an integer' : 'a finite number'} from ${min} to ${max}.`);
  }
  return value;
}

/** Strict supported shape. Unknown fields are discarded, never executed. */
export function validateConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Experiment must be an object.');
  if (input.version !== 1) throw new Error('Only experiment version 1 is supported.');
  const duration = number(input.duration, 'duration', ...LIMITS.duration);
  const seed = number(input.seed, 'seed', 0, 0xffffffff, true);
  const branchAt = number(input.branchAt, 'branchAt', 0, duration);
  const w = input.workload;
  const f = input.fault;
  if (!w || typeof w !== 'object') throw new Error('workload is required.');
  if (!f || typeof f !== 'object') throw new Error('fault is required.');
  const workload = {
    baseRps: number(w.baseRps, 'workload.baseRps', ...LIMITS.baseRps),
    peakRps: number(w.peakRps, 'workload.peakRps', ...LIMITS.peakRps),
    burstStart: number(w.burstStart, 'workload.burstStart', 0, duration),
    burstEnd: number(w.burstEnd, 'workload.burstEnd', 0, duration),
  };
  if (workload.burstStart > workload.burstEnd) throw new Error('workload.burstStart must not exceed burstEnd.');
  const fault = {
    start: number(f.start, 'fault.start', 0, duration),
    end: number(f.end, 'fault.end', 0, duration),
    slowdown: number(f.slowdown, 'fault.slowdown', ...LIMITS.slowdown),
  };
  if (fault.start > fault.end) throw new Error('fault.start must not exceed fault.end.');
  function policy(p, label) {
    if (!p || typeof p !== 'object') throw new Error(`${label} is required.`);
    const result = {};
    for (const key of POLICY_KEYS) {
      result[key] = number(p[key], `${label}.${key}`, ...LIMITS[key], ['workers', 'dbConnections', 'queueLimit', 'maxRetries'].includes(key));
    }
    for (const key of ['jitter', 'circuitBreaker']) {
      if (typeof p[key] !== 'boolean') throw new Error(`${label}.${key} must be true or false.`);
      result[key] = p[key];
    }
    return result;
  }
  const expected = workload.baseRps * duration + (workload.peakRps - workload.baseRps) * (workload.burstEnd - workload.burstStart);
  if (expected > MAX_ARRIVALS) throw new Error(`This experiment exceeds the ${MAX_ARRIVALS} request budget. Reduce duration or traffic.`);
  return { version: 1, seed, duration, branchAt, workload, fault, baseline: policy(input.baseline, 'baseline'), variant: policy(input.variant, 'variant') };
}

// Hash each random draw by its purpose and identity. Different event orders do
// not consume different positions in a shared PRNG stream.
function random(seed, id, purpose, attempt = 0) {
  let x = (seed ^ Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(purpose + 1, 0x85ebca6b) ^ Math.imul(attempt + 1, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return ((x >>> 0) + 0.5) / 4294967296;
}

// A stratified offered-load tape: one arrival per rate slot, with independently
// keyed position within the slot. RPS is actual offered load, not Poisson noise.
function makeArrivals(config) {
  const { workload: w, seed, duration } = config;
  const tape = [];
  const sections = [[0, w.burstStart, w.baseRps], [w.burstStart, w.burstEnd, w.peakRps], [w.burstEnd, duration, w.baseRps]];
  for (const [start, end, rps] of sections) {
    const count = Math.floor((end - start) * rps + EPS);
    for (let i = 0; i < count; i++) {
      const id = tape.length + 1;
      const time = start + (i + 0.08 + 0.84 * random(seed, id, 1)) / rps;
      if (time < end) tape.push({ id, time });
    }
  }
  return tape;
}

class Heap {
  constructor() { this.items = []; this.sequence = 0; }
  push(time, kind, data, priority = 20) {
    const item = { time, kind, data, priority, sequence: this.sequence++ };
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(item, a[parent])) break;
      a[i] = a[parent]; i = parent;
    }
    a[i] = item;
  }
  before(a, b) { return a.time < b.time || (a.time === b.time && (a.priority < b.priority || (a.priority === b.priority && a.sequence < b.sequence))); }
  pop() {
    const a = this.items;
    const first = a[0];
    const last = a.pop();
    if (a.length) {
      let i = 0;
      while (true) {
        let child = i * 2 + 1;
        if (child >= a.length) break;
        if (child + 1 < a.length && this.before(a[child + 1], a[child])) child++;
        if (!this.before(a[child], last)) break;
        a[i] = a[child]; i = child;
      }
      a[i] = last;
    }
    return first;
  }
  get size() { return this.items.length; }
}

function dbEnd(start, workSeconds, fault) {
  let t = start;
  let left = workSeconds;
  if (t < fault.start) {
    const work = Math.min(left, fault.start - t);
    t += work; left -= work;
  }
  if (left > EPS && t < fault.end && t >= fault.start) {
    const work = Math.min(left, (fault.end - t) / fault.slowdown);
    t += work * fault.slowdown; left -= work;
  }
  return t + Math.max(0, left);
}

function dbProgress(start, time, workSeconds, fault) {
  const elapsed = Math.max(0, time - start);
  const overlap = Math.max(0, Math.min(time, fault.end) - Math.max(start, fault.start));
  return Math.max(0, Math.min(1, (elapsed - overlap + overlap / fault.slowdown) / workSeconds));
}

function upperBound(array, time, getter = x => x) {
  let lo = 0, hi = array.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (getter(array[mid]) <= time) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function insertSorted(values, value) {
  let lo = 0, hi = values.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (values[mid] < value) lo = mid + 1; else hi = mid; }
  values.splice(lo, 0, value);
}

function runWorld(config, tape, variant) {
  const heap = new Heap();
  const requests = tape.map(({ id, time }) => ({ id, arrival: time, end: null, status: 'pending', attempts: 0, events: [] }));
  const events = [];
  const spans = [];
  const states = [];
  const completions = [];
  const successfulLatencies = [];
  const workers = new Map();
  const database = new Map();
  let outerQueue = [];
  let dbQueue = [];
  let policy = config.baseline;
  let now = 0;
  let breaker = 'closed';
  let breakerUntil = 0;
  let breakerFailures = 0;
  let breakerProbe = null;
  let breakerEpoch = 0;
  const counts = { arrived: 0, success: 0, timeout: 0, rejected: 0, retries: 0, queuePeak: 0, breakerRejected: 0 };

  function emit(request, attempt, node, kind, extra = {}) {
    if (events.length >= MAX_EVENTS) throw new Error('Experiment exceeded the event budget. Reduce traffic, duration or retries.');
    const event = { time: now, requestId: request?.id ?? 0, attempt: attempt?.number ?? 0, node, kind, ...extra };
    events.push(event);
    if (request) request.events.push(event);
    return event;
  }
  function endSpan(attempt) { if (attempt.span) { attempt.span.end = now; attempt.span = null; } }
  function setSpan(attempt, node, phase, end = config.duration + EPS, workSeconds = null) {
    endSpan(attempt);
    const span = { id: attempt.request.id, attempt: attempt.number, node, phase, start: now, end, timeoutAt: attempt.timeoutAt, workSeconds };
    spans.push(span); attempt.span = span;
  }
  function pending() { return counts.arrived - counts.success - counts.timeout - counts.rejected; }
  function capture() {
    const queued = outerQueue.length + dbQueue.length;
    counts.queuePeak = Math.max(counts.queuePeak, queued);
    let abandoned = 0;
    for (const a of workers.values()) if (a.timedOut || a.request.status !== 'pending') abandoned++;
    const row = [now, counts.arrived, counts.success, counts.timeout, counts.rejected, pending(), counts.retries,
      successfulLatencies.length ? successfulLatencies[Math.ceil(successfulLatencies.length * 0.95) - 1] : null,
      counts.queuePeak, outerQueue.length, workers.size, database.size, dbQueue.length,
      policy.workers, policy.dbConnections, breaker === 'open' ? 1 : breaker === 'half-open' ? 2 : 0, abandoned, counts.breakerRejected];
    if (states.length && states.at(-1)[0] === now) states[states.length - 1] = row; else states.push(row);
  }
  function finishLogical(request, status) {
    if (request.status !== 'pending') return;
    request.status = status; request.end = now;
    counts[status]++;
    if (status === 'success') {
      completions.push(now);
      insertSorted(successfulLatencies, (now - request.arrival) * 1000);
    }
  }
  function openBreaker(request, attempt, reason) {
    if (!policy.circuitBreaker) return;
    breaker = 'open'; breakerUntil = now + BREAKER_OPEN_SECONDS; breakerProbe = null; breakerEpoch++;
    emit(request, attempt, 'gateway', 'breaker-open', { reason });
    heap.push(breakerUntil, 'breaker-ready', breakerEpoch, 5);
  }
  function noteFailure(attempt) {
    if (!policy.circuitBreaker) return;
    if (breaker === 'half-open' && breakerProbe === attempt.key) openBreaker(attempt.request, attempt, 'half-open probe failed');
    else if (breaker === 'closed' && ++breakerFailures >= BREAKER_THRESHOLD) openBreaker(attempt.request, attempt, 'five consecutive failed attempts');
  }
  function noteSuccess(attempt) {
    if (!policy.circuitBreaker) return;
    if (breaker === 'closed') breakerFailures = 0;
    else if (breaker === 'half-open' && breakerProbe === attempt.key) {
      breaker = 'closed'; breakerFailures = 0; breakerProbe = null;
      emit(attempt.request, attempt, 'gateway', 'breaker-close', { reason: 'probe completed successfully' });
    }
  }
  function scheduleRetry(attempt, terminalStatus) {
    const request = attempt.request;
    if (request.status !== 'pending') return;
    if (attempt.number <= attempt.policy.maxRetries) {
      const exponent = attempt.policy.jitter ? Math.min(attempt.number - 1, 4) : 0;
      const jitter = attempt.policy.jitter ? 0.5 + random(config.seed, request.id, 5, attempt.number) : 1;
      const delay = attempt.policy.retryDelayMs / 1000 * 2 ** exponent * jitter;
      heap.push(now + delay, 'retry', request, 20);
    } else finishLogical(request, terminalStatus);
  }
  function startWorker(attempt) {
    attempt.stage = 'worker'; workers.set(attempt.key, attempt);
    const serviceSeconds = attempt.policy.serviceMs / 1000 * (0.65 + 0.7 * random(config.seed, attempt.request.id, 2, attempt.number));
    attempt.workerEnd = now + serviceSeconds;
    emit(attempt.request, attempt, 'worker', 'start', { from: 'gateway', to: 'worker' });
    setSpan(attempt, 'worker', 'processing', attempt.workerEnd, serviceSeconds);
    heap.push(attempt.workerEnd, 'worker-done', attempt, 10);
  }
  function startDatabase(attempt) {
    attempt.stage = 'database'; database.set(attempt.key, attempt);
    const workSeconds = attempt.policy.dbMs / 1000 * (0.65 + 0.7 * random(config.seed, attempt.request.id, 3, attempt.number));
    attempt.dbEnd = dbEnd(now, workSeconds, config.fault);
    emit(attempt.request, attempt, 'database', 'start', { from: 'worker', to: 'database' });
    setSpan(attempt, 'database', 'processing', attempt.dbEnd, workSeconds);
    heap.push(attempt.dbEnd, 'db-done', attempt, 10);
  }
  function drain() {
    while (dbQueue.length && database.size < policy.dbConnections) startDatabase(dbQueue.shift());
    while (outerQueue.length && workers.size < policy.workers) {
      const attempt = outerQueue.shift();
      if (!attempt.timedOut && attempt.request.status === 'pending') startWorker(attempt);
      else endSpan(attempt);
    }
  }
  function admit(request, isRetry) {
    if (request.status !== 'pending') return;
    const attempt = { key: `${request.id}:${request.attempts + 1}`, request, number: ++request.attempts,
      policy: { ...policy }, timedOut: false, completed: false, stage: 'gateway', span: null, timeoutAt: now + policy.timeoutMs / 1000 };
    if (isRetry) { counts.retries++; emit(request, attempt, 'gateway', 'retry', { from: 'client', to: 'gateway' }); }
    if (policy.circuitBreaker && (breaker === 'open' || (breaker === 'half-open' && breakerProbe))) {
      counts.breakerRejected++;
      emit(request, attempt, 'gateway', 'reject', { reason: 'circuit breaker open', terminal: true });
      finishLogical(request, 'rejected'); return;
    }
    if (policy.circuitBreaker && breaker === 'half-open') breakerProbe = attempt.key;
    if (workers.size < policy.workers) startWorker(attempt);
    else if (outerQueue.length < policy.queueLimit) {
      attempt.stage = 'outer-queue'; outerQueue.push(attempt);
      emit(request, attempt, 'gateway', 'queue', { reason: 'all worker slots occupied', from: 'client', to: 'gateway' });
      setSpan(attempt, 'gateway', 'queue');
    } else {
      attempt.completed = true;
      const terminal = attempt.number > attempt.policy.maxRetries;
      emit(request, attempt, 'gateway', 'reject', { reason: 'waiting queue full', terminal });
      noteFailure(attempt); scheduleRetry(attempt, 'rejected'); return;
    }
    heap.push(attempt.timeoutAt, 'timeout', attempt, 30);
  }

  capture();
  if (variant && config.branchAt < config.duration && JSON.stringify(config.baseline) !== JSON.stringify(config.variant)) {
    heap.push(config.branchAt, 'branch', null, 0);
  }
  for (const arrival of tape) heap.push(arrival.time, 'arrival', requests[arrival.id - 1], 20);
  heap.push(config.fault.start, 'boundary', null, 1);
  heap.push(config.fault.end, 'boundary', null, 1);
  let processed = 0;
  while (heap.size) {
    const event = heap.pop();
    if (event.time > config.duration) break;
    if (++processed > MAX_EVENTS) throw new Error('Experiment exceeded the processing budget. Reduce traffic or retries.');
    now = event.time;
    const a = event.data;
    switch (event.kind) {
      case 'branch': {
        const wasEnabled = policy.circuitBreaker;
        policy = config.variant;
        if (!policy.circuitBreaker || !wasEnabled) { breaker = 'closed'; breakerFailures = 0; breakerProbe = null; breakerEpoch++; }
        drain();
        break;
      }
      case 'arrival':
        counts.arrived++;
        emit(a, null, 'gateway', 'arrive', { from: 'client', to: 'gateway' });
        admit(a, false);
        break;
      case 'retry': admit(a, true); break;
      case 'worker-done':
        if (a.completed) break;
        emit(a.request, a, 'worker', 'finish', { from: 'worker', to: 'database' });
        if (database.size < policy.dbConnections) startDatabase(a);
        else {
          a.stage = 'db-queue'; dbQueue.push(a);
          emit(a.request, a, 'database', 'queue', { reason: 'all database connections occupied', from: 'worker', to: 'database' });
          setSpan(a, 'database', 'queue');
        }
        break;
      case 'db-done':
        if (a.completed) break;
        a.completed = true; a.stage = 'done'; endSpan(a);
        database.delete(a.key); workers.delete(a.key);
        emit(a.request, a, 'database', 'finish', { from: 'database', to: 'done', abandoned: a.timedOut });
        if (!a.timedOut && a.request.status === 'pending') {
          emit(a.request, a, 'done', 'success', { from: 'database', to: 'done', terminal: true });
          finishLogical(a.request, 'success'); noteSuccess(a);
        }
        drain();
        break;
      case 'timeout':
        if (a.completed || a.timedOut || a.request.status !== 'pending') break;
        a.timedOut = true;
        if (a.stage === 'outer-queue') { outerQueue = outerQueue.filter(x => x !== a); endSpan(a); a.completed = true; }
        emit(a.request, a, a.stage === 'outer-queue' ? 'gateway' : a.stage === 'worker' ? 'worker' : 'database', 'timeout', {
          reason: a.stage === 'outer-queue' ? 'deadline expired in waiting queue' : 'deadline expired; downstream work continues',
          terminal: a.number > a.policy.maxRetries,
        });
        noteFailure(a); scheduleRetry(a, 'timeout'); drain();
        break;
      case 'breaker-ready':
        if (a === breakerEpoch && breaker === 'open' && policy.circuitBreaker && now >= breakerUntil) {
          breaker = 'half-open'; breakerProbe = null;
          emit(null, null, 'gateway', 'breaker-half-open', { reason: 'cooldown elapsed; permit one probe' });
        }
        break;
      default: break;
    }
    capture();
  }
  now = config.duration;
  capture();
  for (const span of spans) if (span.end > config.duration) span.end = config.duration + EPS;
  const run = { requests, frames: [], events, summary: null, duration: config.duration,
    replay: { states, completions, spans, buckets: [], step: SAMPLE_STEP, fault: { ...config.fault } } };
  buildReplay(run);
  run.summary = frameAt(run, config.duration).metrics;
  return run;
}

function buildReplay(run) {
  const { spans, buckets, step } = run.replay;
  const active = new Set();
  let cursor = 0;
  const count = Math.ceil(run.duration / step) + 1;
  for (let index = 0; index < count; index++) {
    const start = index * step;
    const end = start + step;
    for (const id of active) if (spans[id].end <= start) active.delete(id);
    while (cursor < spans.length && spans[cursor].start < end) { if (spans[cursor].end > start) active.add(cursor); cursor++; }
    buckets.push([...active]);
  }
  for (let time = 0; time <= run.duration + EPS; time += step) run.frames.push(frameAt(run, Math.min(time, run.duration)));
  if (run.frames.at(-1).time < run.duration) run.frames.push(frameAt(run, run.duration));
}

/** Generate both worlds from the same offered request tape. */
export function simulate(input) {
  const config = validateConfig(input);
  const arrivals = makeArrivals(config);
  return { config, arrivals, baseline: runWorld(config, arrivals, false), variant: runWorld(config, arrivals, true) };
}

/** An exact-time replay: counts use event state, glyphs are a bounded real subset. */
export function frameAt(run, time, options = {}) {
  if (typeof time !== 'number' || !Number.isFinite(time)) throw new Error('Replay time must be finite.');
  const t = Math.max(0, Math.min(run.duration, time));
  const replay = run.replay;
  const states = replay.states;
  const row = states[Math.max(0, upperBound(states, t, value => value[0]) - 1)];
  const completedCount = upperBound(replay.completions, t);
  const recentCount = completedCount - upperBound(replay.completions, Math.max(0, t - 5));
  const metrics = {
    arrived: row[1], success: row[2], timeout: row[3], rejected: row[4], pending: row[5], retries: row[6], p95Ms: row[7],
    successRate: row[1] ? row[2] / row[1] : 0, queuePeak: row[8], throughput: t > 0 ? recentCount / Math.min(5, t) : 0,
    inFlightWork: row[10], abandonedWork: row[16], breakerRejected: row[17],
  };
  const candidates = (replay.buckets[Math.min(replay.buckets.length - 1, Math.floor(t / replay.step))] ?? [])
    .map(index => replay.spans[index]).filter(span => span.start <= t && span.end > t);
  const take = Math.min(180, candidates.length);
  const chosen = new Set();
  for (let i = 0; i < take; i++) chosen.add(Math.floor(i * candidates.length / take));
  if (Number.isInteger(options?.selectedRequestId)) {
    const selected = [];
    for (let i = 0; i < candidates.length; i++) if (candidates[i].id === options.selectedRequestId) selected.push(i);
    for (const index of selected) {
      if (chosen.has(index)) continue;
      if (chosen.size >= take) {
        const replacement = [...chosen].reverse().find(value => candidates[value].id !== options.selectedRequestId);
        if (replacement !== undefined) chosen.delete(replacement);
      }
      if (chosen.size < take) chosen.add(index);
    }
  }
  const active = [];
  for (const index of [...chosen].sort((a, b) => a - b)) {
    const span = candidates[index];
    let progress = 0;
    if (span.phase === 'processing') {
      progress = span.node === 'database' ? dbProgress(span.start, t, span.workSeconds, replay.fault) : Math.max(0, Math.min(1, (t - span.start) / span.workSeconds));
    }
    active.push({ id: span.id, attempt: span.attempt, node: span.node, phase: span.phase, progress,
      age: Math.max(0, t - run.requests[span.id - 1].arrival), abandoned: t >= span.timeoutAt, phaseStart: span.start });
  }
  return {
    time: t, metrics, nodes: {
      gateway: { active: 0, capacity: 0, queued: row[9] },
      worker: { active: row[10], capacity: row[13], queued: 0 },
      database: { active: row[11], capacity: row[14], queued: row[12] },
    }, active, breakerOpen: row[15] === 1, breakerState: ['closed', 'open', 'half-open'][row[15]],
    faultActive: t >= replay.fault.start && t < replay.fault.end && replay.fault.slowdown > 1,
  };
}

/** No future status or future events leak into a rewound inspection. */
export function requestAt(run, id, time = run.duration) {
  if (!Number.isInteger(id) || id < 1 || id > run.requests.length) return null;
  if (typeof time !== 'number' || !Number.isFinite(time)) throw new Error('Request inspection time must be finite.');
  const request = run.requests[id - 1];
  const t = Math.max(0, Math.min(run.duration, time));
  if (request.arrival > t) return null;
  const events = request.events.filter(event => event.time <= t);
  const terminal = events.find(event => event.terminal && ['success', 'timeout', 'reject'].includes(event.kind));
  const status = terminal ? terminal.kind === 'reject' ? 'rejected' : terminal.kind : 'pending';
  const attempts = events.reduce((max, event) => Math.max(max, event.attempt), 0);
  const last = events.at(-1);
  return { id: request.id, arrival: request.arrival, end: terminal?.time ?? null, status, attempts, events,
    current: terminal ? { node: 'done', phase: status } : last ? { node: last.node, phase: last.kind } : { node: 'gateway', phase: 'arrive' } };
}

export function compareRuns(result, time = result.config.duration) {
  const baseline = frameAt(result.baseline, time).metrics;
  const variant = frameAt(result.variant, time).metrics;
  return { baseline, variant,
    successDelta: variant.success - baseline.success,
    successRateDelta: variant.successRate - baseline.successRate,
    retryDelta: variant.retries - baseline.retries,
    p95DeltaMs: baseline.p95Ms === null || variant.p95Ms === null ? null : variant.p95Ms - baseline.p95Ms,
    rejectionDelta: variant.rejected - baseline.rejected,
    timeoutDelta: variant.timeout - baseline.timeout,
  };
}
