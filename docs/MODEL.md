# The model behind Forkline

Forkline is a small, deterministic experiment about queues, deadlines and retries. It is an educational model, not a predictor of production capacity or availability. Its results are consequences of the configuration and event engine; preset names do not alter the calculations.

## What moves through the two worlds

A logical request is one user's attempt to get a response. It can produce several processing attempts. Each attempt passes through:

1. Admission at the gateway. When every worker is occupied, an attempt waits in a bounded FIFO queue. A full queue rejects that attempt.
2. A finite worker slot. The worker performs its own service work, then holds its slot while waiting for and using a database connection.
3. A finite database connection. Database work completes before a still-listening client can receive a successful response.

There are no network links, disk models, CPU schedulers, cache models, autoscalers or real infrastructure behind the diagram. “Workers” and “database connections” are abstract concurrency limits. They are not requests per second.

`worker.active` includes workers processing their own work, waiting for the database, and using the database. `database.active` is the subset currently using a database connection. Do not add those two counts to estimate distinct attempts. The gateway owns the outer queue; the database owns the database waiting queue. `worker.queued` is zero. Total waiting = `gateway.queued + database.queued`.

## Common traffic and fair comparisons

`simulate(config)` generates one arrival tape and gives the same tape to both worlds. Workload rates are stratified: each rate-sized slot contains one request at a seeded, jittered position. They are not Poisson arrivals. Each constant-rate interval contains `floor(rate × interval length)` arrivals, so fewer than three fractional requests can be dropped at interval boundaries.

Random service work is keyed by the experiment seed, request ID, stage and attempt number. Own-worker and database work each vary uniformly from 65% to 135% of their configured mean. These are deliberately simple distributions, not measurements from a service. Different event ordering in one world cannot consume and shift the other world's random sequence.

Both worlds start with the baseline policy. The variant changes its admission policy and available capacities at `branchAt`. Events strictly before this point are identical. Existing attempts keep the service times, deadline and retry policy assigned when they were admitted; new attempts use the new policy. Increasing capacity can drain queues immediately. Decreasing capacity does not kill current work: active slots can temporarily exceed the new limit, and no replacement starts until capacity is available.

A branch at the final horizon has no effect. Identical policies produce identical runs. Changing the seed changes timing without inventing a different arrival population for either world.

## Deadlines, abandoned work and retries

The timeout is an **attempt deadline**, starting at admission, including all waiting time. Completion at exactly the deadline wins the tie. Timeout events occur after completion events at the same timestamp.

- An expired attempt in the outer queue is removed before it takes a worker.
- An expired attempt already holding a worker continues its work, including waiting for the database. It consumes capacity even though the caller stopped listening.
- A late result from an expired attempt cannot make the logical request successful.
- A timeout or a full outer queue may schedule another attempt. `maxRetries` is additional attempts, so 0 permits one original attempt and 4 permits up to five total attempts.
- A logical request completes once. Its final status is success, timeout or rejected. Requests waiting for a retry or unfinished at the horizon remain pending.
- A queue rejection uses the same retry budget as a timeout. Circuit-breaker rejection is terminal and does not itself schedule a retry.

Without jitter, retry delay is the configured fixed delay. With jitter, retry number `k` waits `retryDelayMs × 2^(k−1) × U(0.5,1.5)`. The random multiplier is keyed to the request and retry number. Delayed retries are real scheduled work, not an artificial reduction to a failure percentage.

`abandonedWork` counts occupied worker slots whose attempt has timed out or whose logical request has already ended. Those attempts still consume the capacities shown in the scene.

## Faults and recovery

The fault reduces database processing speed by `fault.slowdown` during the half-open interval `[fault.start, fault.end)`. A factor of 1 does nothing. A factor of 80 nearly stops the database; it is not a complete network outage.

Database completion times integrate work across both boundaries. Work already running slows when the fault begins and speeds up when it ends. The fault does not automatically disappear just because a request times out. Recovery frees actual connections as outstanding work completes; it does not reset queues or overwrite outcome counters.

## Circuit breaker

The optional breaker has three actual states:

- **Closed:** attempts are admitted normally. Five consecutive failed attempts (timeouts or full-queue rejections) open it. An on-time success resets the streak.
- **Open:** new attempts are immediately and terminally rejected for three seconds. Existing work continues.
- **Half-open:** after cooldown, one new attempt is admitted as a probe. Other new attempts are rejected. A successful probe closes the breaker; a failed probe opens it for another three seconds.

Enabling the breaker at a branch starts it closed. Disabling it clears its state. In the “slow dependency” preset, it trades fast rejections for less accumulated work and a faster return to successful responses. It does not make requests during an outage magically succeed.

## Metrics and the observation window

Metrics count **logical requests**, except for explicitly named work and retry counters:

| Metric | Meaning |
| --- | --- |
| `arrived` | Common-tape requests that have arrived by this time |
| `success` | Logical requests with one on-time successful attempt |
| `timeout` | Logical requests whose last allowed attempt expired |
| `rejected` | Logical requests terminally refused by the queue or breaker |
| `pending` | Arrived requests not yet terminal, including scheduled retries |
| `retries` | Additional attempts actually started, not retries merely scheduled |
| `successRate` | Successes divided by all arrived requests, including pending |
| `p95Ms` | Nearest-rank 95th percentile of total arrival-to-success time for successful logical requests only; null when none succeeded |
| `queuePeak` | Maximum simultaneous outer-queue plus database-queue size observed so far |
| `throughput` | Successful logical completions per second in `(max(0,t−5),t]`, divided by `min(5,t)`; zero at time zero |
| `inFlightWork` | Occupied worker slots; includes database waiting and work |
| `abandonedWork` | Occupied worker slots whose results are no longer useful |
| `breakerRejected` | Logical requests rejected at the breaker |

At every instant: **arrived = success + timeout + rejected + pending**. Retries are extra work, not extra users, and are not added to the left side of this equation.

**Latency has survivor bias.** A failing world can have a lower p95 because only its earliest, fastest requests succeeded. Compare successful-request latency together with success, rejection, timeout and pending counts. The presets deliberately allow such tradeoffs instead of making every metric improve.

The simulation stops at `duration`. Future completions and retries are not included. Pending is displayed rather than converted into a failure. Requests still in progress at the horizon remain visible.

## Replay and request inspection

The engine processes a timestamp-ordered priority queue. No wall clock or animation frame changes a result. Public event ledgers preserve transition order. Frames are cached every 250 ms, but `frameAt(run,time)` reconstructs counts and occupancy at the **exact requested time** from event states and work intervals.

The scene samples at most 180 actual active attempts, spread deterministically across the current set. Counts are exact even when some glyphs are omitted. `frameAt(run,time,{selectedRequestId})` includes all currently active attempts of the selected request within the same 180-glyph cap, replacing other samples deterministically. It cannot create a dot for work that has already finished or has not arrived. A glyph is never invented to suggest throughput. Processing progress is based on that attempt's actual work, including the slower rate during a database fault. Waiting queues have no fictitious work-progress percentage or future queue-exit time.

`requestAt(run,id,time)` returns null before that request arrives. At later times it exposes only events up to the requested time, with the status and attempt count as of that time. It does not leak the final outcome into the past. Its `current` field is a convenience derived from the latest observed event; the full ordered event ledger is the authoritative explanation.

Event vocabulary:

| Kind | Meaning |
| --- | --- |
| `arrive` | A new logical request reaches the gateway |
| `queue` | An admitted attempt begins waiting for a worker or database connection |
| `start` | A worker or database begins service work |
| `finish` | That stage ends, including a late result whose caller has stopped listening |
| `retry` | An additional attempt reaches the gateway |
| `timeout` | An attempt's deadline expires; `terminal` identifies the final allowed attempt |
| `reject` | The gateway refuses an attempt; `terminal` identifies a final logical rejection |
| `success` | A logical request completes successfully, once |
| `breaker-open` | A failure opens the breaker |
| `breaker-half-open` | Cooldown ends and one probe may be admitted |
| `breaker-close` | A probe succeeds |

Real request IDs start at 1; attempt numbers start at 1. The arrival event uses attempt 0 because admission has not happened yet. A system-wide `breaker-half-open` event uses request ID 0 and attempt 0; it is not a user's request. Events may include `from`, `to`, `reason`, `terminal`, or `abandoned` when relevant.

## Presets are experiments, not hidden outcomes

- **The midnight drop:** the variant buys additional worker and database capacity. More connections cost capacity; reducing retries also reduces duplicate work. A small simultaneous slowdown still causes some losses.
- **The retry avalanche:** the hardware is unchanged. The variant bounds the waiting queue, waits longer for responses and limits retries with backoff. It rejects more requests early while allowing the system to recover after the fault.
- **The slow dependency:** the variant uses a circuit breaker, a shorter queue and fewer retries. It rejects requests during the fault instead of keeping the whole system occupied with obsolete work.

Experiment with one setting at a time or set both policies equal. The engine contains no preset IDs or preset-specific outcome logic.

## Bounds and API

The engine has no runtime dependencies. It exports `simulate`, `frameAt`, `requestAt`, `compareRuns`, `validateConfig` and `LIMITS`. All return values contain structured-clone-safe plain data and can cross a Web Worker boundary. `replay` is engine-owned data used by the helpers; consumers should not depend on its internal tuple layout.

Validation accepts only finite numeric values and the supported version. It returns a cloned supported shape, discarding unknown fields. Seed must be an unsigned 32-bit integer. Durations are 15–120 seconds; schedules and branch times must fall inside the duration. Traffic is 1–120 base RPS and 1–200 peak RPS, with at most 12,000 expected arrivals. Worker and database capacities are 1–64; queue size is 0–500; retries are 0–4. Service work is 5–2,000 ms for workers and 5–3,000 ms for database work. Attempt timeouts are 100–10,000 ms; retry delay is 20–5,000 ms. Slowdown is 1–100. Integer counts and boolean flags are checked strictly.

Each world is limited to 600,000 public events and 600,000 processed internal events. A pathological imported experiment receives a descriptive error rather than an unbounded simulation. The UI should run simulation in a worker and discard stale runs when a newer edit is made.

## What this does not establish

The model does not infer an architecture, measure a real service, estimate cloud bills, guarantee an SLO, or prove a proposed fix is sufficient in production. Real workloads have correlated requests, different service-time distributions, several resource limits, cancellation behavior, network failures and changing dependencies. Use the two worlds to build intuition and explain a hypothesis, then measure the actual system.
