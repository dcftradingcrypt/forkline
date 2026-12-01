# Three five-minute experiments

[日本語](EXPERIMENTS.ja.md) · [Open Forkline](https://dcftradingcrypt.github.io/forkline/) · [Model and assumptions](MODEL.md)

Forkline lets you ask a small question, change one setting, and inspect what happened to the same requests. These exercises use the actual controls in the app. All incidents are synthetic; none is a reconstruction of a historical outage.

The left world, A, keeps the original policy. The right world, B, changes policy at the marked branch time. Both receive the same users, service-time randomness and database slowdown. Editing a setting recomputes the experiment; it does not edit a saved animation.

## Before you start

Choose a scenario at the top. Selecting it again restores its original settings. Pause with **Pause** or **Space**; use the shared timeline to jump to a time. The arrow keys move one second when focus is outside a control. **Deadlines & more settings** contains worker slots, waiting-room size, retry backoff and randomized retry timing. **Traffic & fault conditions** contains the slowdown and seed.

The main sliders change **B only**. Changes to traffic and the fault affect both worlds. **Try the recommended fix** restores that scenario's proposed B policy and starts replay just before the branch. It is a useful comparison point, not a promise to optimize every metric.

Use **Find a different outcome** below the scene to choose a request with different final outcomes and jump far enough ahead to compare its traces. Rewind afterward to see the events unfold. The same request number identifies the same user in both worlds. A large queue may contain more work than the displayed sample of dots; the numerical counts are exact.

**Save → JSON** preserves a replayable experiment. **Save → HTML** produces a complete comparison report; **Save → CSV** exports the timeline measurements. Reports and CSV cover the entire simulated duration even if playback is paused. **Share experiment** creates a link containing the conditions and current playhead.

### One-minute sanity check: identical settings should match

1. Select **The midnight drop**, pause, and open **Deadlines & more settings**.
2. Click **Match the original design**. Move the timeline to 25 seconds and then 60 seconds.
3. Check that completion, failures, waiting counts and successful p95 match. Select any request: its event histories should match too.
4. Click **Try the recommended fix**, pause, and rewind before 12 seconds. The worlds should still agree before the branch. After it, differences may appear.

If a comparison fails this check, investigate the tool before trusting the lesson. The engine also tests these invariants automatically.

## Experiment 1 — Why doubling servers may change nothing

**Time:** five minutes. **Scenario:** The midnight drop. **Starting file:** [surge.json](../examples/surge.json).

**Predict first:** if requests are waiting, will twice as many server workers make twice as many users succeed?

### Minute 1: locate the bottleneck

Select the scenario and watch 10–20 seconds. The launch begins at 12 seconds: arrivals increase from 24 to 90 per second. A has 12 worker slots and 4 database connections. Watch the database fill while workers remain occupied waiting for it. A worker waiting for the database still occupies a worker slot.

There is also a database slowdown from 22 to 28 seconds, at 2.5 times the normal work duration while it is active. Keep it unchanged for this exercise so every comparison uses the same incident.

### Minute 2: test the tempting fix

Pause. In **Deadlines & more settings**, click **Match the original design**, then change only **Server worker slots** from **12 to 24**. Move to 35 seconds and then to 60 seconds.

The database still has four connections. Observe whether the extra workers merely increase the number of requests waiting for that resource. With the supplied seed, both worlds finish with **393 successful users** despite B having twice the worker capacity. Other failure counts can change; this is not a claim that every internal state is identical.

### Minute 3: expand the limiting resource

Keep B's 24 worker slots and increase **Database connections** from **4 to 12**. Replay the same interval. Do the queues drain after the slowdown ends? At 60 seconds this isolated capacity change produces **2,588 successes** under the supplied conditions.

Click **Try the recommended fix** for the fuller proposal. It keeps those extra capacities, reduces the retry limit, and spreads retries. Its default run produces **2,600 successes**. The gain over the isolated capacity change is small here; the big difference was relieving the actual bottleneck.

### Minutes 4–5: inspect and justify the cost

Use **Find a different outcome**. Compare where the selected request waited, whether it retried, and when it received a response. Rewind just before that request arrives and follow it forward.

Write one sentence: **“I bought ___ extra worker slots and ___ extra DB connections, and the benefit was ___.”** The answer for the proposed policy is 12 extra worker slots and 8 extra DB connections. Forkline models capacity, not a cloud invoice: it cannot tell you a dollar price, whether a real database can support those connections, or whether the change is worth buying.

**Takeaway to challenge:** add capacity at the bottleneck. More capacity in front of it can give more work somewhere to wait without making the limiting resource faster.

## Experiment 2 — A larger waiting room and more retries both have a price

**Time:** five minutes. **Scenario:** The retry avalanche. **Starting file:** [retry.json](../examples/retry.json).

**Predict first:** is it always kinder to let everyone wait and try again?

### Minute 1: watch obsolete work accumulate

Select the scenario. The database slows from 17 to 30 seconds. Both worlds have 16 worker slots and 4 database connections. A waits 900 ms per attempt, allows four retries and waits only 30 ms before each retry. B uses a shorter outer queue, a 1,500 ms attempt deadline and at most one retry with randomized backoff.

Watch a timed-out request's trace. A timeout can occur before its database work finishes. That old work still uses capacity; its retry is additional work for the same user. A retry is not another user and is not new capacity.

### Minute 2: make the queue bigger

Starting from the proposed B policy, open **Deadlines & more settings** and change only **Waiting room limit** from **20 to 140**. Keep everything else unchanged. Examine 35 seconds and the end of the run.

Under the supplied seed, the larger queue yields **452 successes**, compared with **1,230** under the proposed policy. It avoids terminal queue rejections in this run, but most waiting users eventually time out. Saving a place in a line is not the same as delivering a useful response.

Click **Try the recommended fix** to restore the comparison point before the next change.

### Minute 3: let more users retry

Change only **Retry limit** from **1 to 4**. Keep the shorter queue and the proposed randomized backoff. Compare the end of the run using **Save → HTML**, or record the values below the scene.

This change does help more users succeed, but it also increases work and waiting:

| B policy, same hardware | Successful users | Actual retry attempts | Successful-user p95 |
| --- | ---: | ---: | ---: |
| Proposed policy, retry limit 1 | 1,230 | 415 | about 827 ms |
| Only retry limit changed to 4 | 1,416 | 1,848 | about 13,393 ms |

These values are reproducible observations of the supplied seed and duration, not universal limits. The logical request can span several attempt deadlines and backoff delays, which is why its total wait can exceed the timeout setting.

### Minutes 4–5: choose which cost matters

Would a user rather get a quick refusal, wait thirteen seconds and possibly succeed, or try again later? The model cannot answer that product question for you. Explain which policy you would prefer for a page view, and whether you would choose differently for a background job. This model does not simulate those applications or promise the same outcomes in them.

Inspect a changed request and save one report. Include success, timeout, rejection and pending counts in your explanation.

**Watch the p95 trap:** A's default p95 is only about **177 ms**, while B's is about **827 ms**. A did not provide a better overall experience: only 448 users succeeded in A, versus 1,230 in B. The latency measurement includes successful users only. Fast early survivors can make a collapsed system look fast. Read [the metric definition](MODEL.md#metrics-and-the-observation-window) before comparing latency alone.

## Experiment 3 — A circuit breaker protects capacity by refusing people

**Time:** five minutes. **Scenario:** The slow dependency. **Starting file:** [outage.json](../examples/outage.json).

**Predict first:** can an intervention be useful while visibly rejecting more requests?

### Minute 1: distinguish an outage from a slow dependency

Select the scenario and pause at 17 seconds. Both worlds have 16 worker slots and 4 database connections. From 18 to 28 seconds, the database runs 80 times more slowly. It nearly stops; it is not a simulated network disconnection.

Advance through the fault. B's breaker opens after five consecutive failed attempts. It rejects new requests for three seconds, then admits one probe. Failed probes reopen it; a successful probe closes it. Existing work continues during the open period.

### Minute 2: inspect the cost honestly

Look at the failure breakdown. A quick rejection is a failure, not a successful zero-millisecond response. In the proposed run, **488 users are rejected by the breaker**. Use **Find a different outcome** and inspect a refusal as well as a saved request; do not select only flattering examples.

At 60 seconds, A has **523 successes** and the proposed B policy has **1,373**. Those successes occur under a policy that deliberately refuses work during the incident.

### Minute 3: isolate the breaker

Turn **Circuit breaker** off, changing nothing else in B. Rewind and inspect 25, 30 and 35 seconds. The shorter queue and restrained retries still help, but more outdated work accumulates without the breaker.

With this one switch off, B finishes with **962 successes** and **959 retry attempts**. With the proposed breaker enabled, it has **1,373 successes** and **52 retries**. Compare the waiting history and the individual traces to explain where that extra work came from.

### Minutes 4–5: test a milder fault

Restore the proposed fix. Open **Traffic & fault conditions** and change **Database slowdown ×** from **80 to 2**, leaving the times unchanged. This alters the same fault in both worlds. Replay it and observe whether the breaker still opens. Then compare breaker on and off under that milder fault.

Predict before looking. When ordinary capacity and deadlines can absorb the slowdown, the circuit breaker may have little to do. The benefit depends on the conditions and thresholds; it is not a free improvement for every service.

Describe your policy in this form: **“I will refuse ___ in order to preserve ___; I will watch ___ to know whether this tradeoff is acceptable.”** Forkline supplies the simulated counts. A real product must supply the user expectation and an operational policy for refusal and retry.

## Keep an experiment record

For each useful comparison, save the JSON and record:

| Question | Your note |
| --- | --- |
| What did I predict? | State it before replaying. |
| What one setting changed? | Include its original and new value. |
| What remained shared? | Traffic, seed, fault, branch time and all unedited settings. |
| What got better? | Successful responses, recovery, waiting or another measured outcome. |
| What got worse or cost more? | Refusals, tail waiting, extra attempts, added capacity. |
| What does one request show? | Record the ID and the relevant event times. |

**Fork here** offers another experiment: restore a preset, move the playhead later, and apply the same proposed policy at that later branch. Existing attempts keep the policy under which they started; late changes do not erase their already-running work. Compare how much of the incident can still be avoided.

## Read further

The implementation and [MODEL.md](MODEL.md) define the results in these exercises. The [research note](RESEARCH.md) explains the design references and limitations.

- [System Design Primer](https://github.com/donnemartin/system-design-primer): broader system-design concepts and tradeoffs.
- [Stability Sim](https://github.com/marcbrooker/stability-sim): another browser simulation project for retry amplification, queues and metastable failures, with further technical reading in its README.
- [Breakscale](https://github.com/workersio/breakscale): a broader visual system-design simulator with components, faults and worked examples.

These projects use their own models and assumptions. The numeric results above are from Forkline, not from those sources. Resetting a preset or importing its example JSON reproduces the stated initial conditions; editing a seed, deadline, branch or fault can change the observations.
