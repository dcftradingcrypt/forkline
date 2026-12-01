<div align="center">

# Forkline

### Rewind an incident. Change one decision. Watch two futures.

The same visitors. The same database slowdown. One design change.

**[Open the live experiment](https://dcftradingcrypt.github.io/forkline/)** · **[日本語](README.ja.md)** · [Try the exercises](docs/EXPERIMENTS.md) · [How the model works](docs/MODEL.md)

![Forkline compares the same incident in two synchronized worlds](docs/screenshot-en.jpg)

</div>

Forkline is an interactive incident time machine. Watch queues build, rewind the clock, change the alternate design, and follow **the same request** through both futures. It runs entirely in your browser, with no account, API key, or runtime dependencies.

## Try it in 30 seconds

1. Open **The midnight drop**. A launch sends more traffic into the same database.
2. Move the shared clock into the incident. The original design accumulates unfinished work; the alternate design has more database capacity and fewer retries.
3. Click **Find a different outcome**. Follow one visitor who timed out in one world and completed in the other.
4. Change the database connections or retry limit. Rewind. See whether your change actually helped.

Every result comes from the event ledger. The application does not switch to a prewritten “better” outcome when you press a fix button.

## What you can do

| Interaction | What happens |
| --- | --- |
| Synchronized replay | Both worlds receive identical request IDs, arrival times, and fault schedules. |
| Change the future | Edit concurrency, queue limits, deadlines, retry limits, backoff, jitter, and a circuit breaker. |
| Fork at the playhead | Recompute with the new policy starting at that time; earlier events stay identical. |
| Inject a slowdown | Add a ten-second database slowdown to both worlds. In-flight work slows and later recovers. |
| Follow one request | Inspect its actual queues, processing stages, timeouts, retries, and final outcome in both worlds. |
| Read the queue history | Coral and mint traces show how waiting work diverged up to the current replay time. |
| Save and share | Export a replayable JSON file, a self-contained HTML report, or measurements as CSV. Share a reproducible URL. |

The isometric scene shows occupied slots, exact queue counts, and a bounded sample of real work. Hollow copper glyphs identify work still running after its caller timed out. The current request is retained in the visual sample when it has active work.

## Three incidents, three different lessons

### The midnight drop

A release overwhelms four database connections. More application workers alone do not remove the database bottleneck. Try adding database capacity, then look at the cost in additional slots. The default alternate design changes several settings; you can match the original design and test one change at a time.

### The retry avalanche

Old calls keep consuming capacity after callers stop waiting. Immediate retries add new work on top. The alternate design uses **the same worker and database capacity**, a shorter queue, a longer response deadline, and a smaller retry budget with jitter. It rejects some visitors earlier, while allowing more work to complete overall.

### The slow dependency

A database nearly stops for ten seconds. A circuit breaker rejects calls during the incident; those calls are failures, not successes. Look at the work left behind when the database recovers.

**[Guided experiments](docs/EXPERIMENTS.md)** include predictions to make before changing a setting, specific controls to try, and tradeoffs to look for.

## A fair comparison needs more than the same seed

Different architectures consume random numbers in different orders. Forkline instead generates one common arrival tape and keys each service-time sample by seed, request ID, stage, and attempt. A retry in one world does not shift the random samples in the other.

The model uses finite worker and database pools, FIFO queues, per-attempt deadlines, actual retry attempts, and a closed/open/half-open circuit breaker. Workers remain occupied while their database work is waiting or running. A timed-out attempt that already owns a worker continues consuming capacity; its late completion does not become a successful response.

Replay time is independent of animation speed. Counts are reconstructed at the exact selected time. Changing a setting reruns the experiment from the beginning with the alternate policy applied at the marked branch time. This is a deterministic recomputation, not a clone of an arbitrary production system.

### Read the outcomes together

- **Completion rate** is completed logical requests divided by all arrivals so far, including visitors still waiting.
- **p95** measures the latency of successful logical requests only. Saving more slow requests can make this number increase.
- **Timed out**, **rejected**, and **still pending** remain distinct. Fast rejection is never counted as success.
- **More capacity** is a cost. The comparison strip shows changes in worker and database slots.

This is an educational model with synthetic traffic and service times. It does not forecast production capacity, model TCP, or reproduce a real outage. Exact assumptions, bounds, event semantics, and omitted mechanisms are in **[MODEL.md](docs/MODEL.md)**.

## Run locally

Requires Node.js 22 or later.

```sh
git clone https://github.com/dcftradingcrypt/forkline.git
cd forkline
npm ci
npm run dev
```

Open `http://localhost:5173`. The development server supports `--host` and `--port` arguments.

```sh
npm run verify   # syntax checks, model and import/export tests, static build
npm run build    # writes dist/ for any static host
```

There are **zero npm package dependencies**. The application needs an HTTP server because it uses ES modules and a module Web Worker; double-clicking `index.html` as a local file is not the supported launch path.

## Use the engine in your own experiment

```js
import { createScenario } from './src/scenarios.js';
import { simulate, frameAt, requestAt } from './src/engine.js';

const config = createScenario('retry');
config.variant.maxRetries = 0;
const result = simulate(config);

console.log(result.baseline.summary, result.variant.summary);
console.log(frameAt(result.variant, 24));
console.log(requestAt(result.variant, 600, 24));
```

`src/engine.js` has no DOM, network, clock, or filesystem dependency. Its plain-data results survive `structuredClone`, so the app can compute in a Web Worker and replay on the main thread. Example experiment files are in [examples/](examples/).

## Keyboard, privacy, and portability

Use **Space** to play or pause, **Left/Right** to move one second, and **R** to rewind when not editing a control. The main clock and all settings use native keyboard-accessible controls. Focus a canvas and use its arrow keys to choose a node; Enter or Space inspects it. Reduced-motion preferences keep work glyphs stationary while state changes remain visible.

Japanese and English are included. Experiments stay in the browser unless you explicitly export or share them. A shared URL includes the configuration in its fragment; anyone receiving the full link can read and replay it. Hosting still serves ordinary application files. There is no telemetry or external inference service. See [SECURITY.md](SECURITY.md).

## Why this exists

The concept combines the learning-by-building appeal of [build-your-own-x](https://github.com/codecrafters-io/build-your-own-x), the subject matter of [System Design Primer](https://github.com/donnemartin/system-design-primer), and the immediate visual interaction of [Excalidraw](https://github.com/excalidraw/excalidraw). Their code is not incorporated.

Existing tools such as [Breakscale](https://github.com/workersio/breakscale) and [Stability Sim](https://github.com/marcbrooker/stability-sim) already provide substantial system simulation features. Forkline focuses on a specific experience: **two synchronized futures and the fate of one matched request**. It does not claim the simulator category is new, or that it outperforms those projects.

The [GitHub top-100 research](research/TOP100.ja.md) includes the dated source snapshot and all 100 classifications. [Research and product decisions](docs/RESEARCH.md) explain the alternatives considered. Stars measure attention, not proven demand or revenue.

## Contribute

Bring a small reproducible experiment, a clear model correction, a useful teaching scenario, or an accessibility improvement. See [CONTRIBUTING.md](CONTRIBUTING.md). Automated checks run on Linux, macOS, and Windows with Node 22 and 24.

MIT licensed. Built to be opened, understood, modified, and shared.
