# Why Forkline takes this shape

Research date: 1 December 2026, UTC. This document records the sources and the product judgment behind Forkline. It is not a market-size estimate, a controlled competitor benchmark, or a prediction of GitHub stars.

## What the top 100 can tell us

The earlier [top-100 snapshot](../research/github-top100.json) contains 100 public, non-fork GitHub repositories ordered by cumulative stars. Metadata was collected on 1 December 2026 at 17:22:19 UTC. The [classification](../research/github-top100-classification.json) assigns one editorial primary category to each repository.

Twenty entries were classified as learning material and fourteen as catalogs, resources, or templates. That makes an accessible explanation of a difficult subject a reasonable direction to explore. It does **not** show that a new educational tool will succeed. The sample excludes unsuccessful projects and cumulative stars are not active users, revenue, or recent growth. Individual metadata fetches were not an atomic snapshot.

The connection to Forkline is a design hypothesis: combine the immediate accessibility of a browser canvas with an experiment that makes a system-design lesson tangible. The ranking did not prove that this particular feature set is wanted. We did not audit the source code or run all 100 projects.

Two concrete references in that snapshot are [System Design Primer](https://github.com/donnemartin/system-design-primer), ranked 8, and [Excalidraw](https://github.com/excalidraw/excalidraw), ranked 84. The first makes system-design knowledge accessible; the second makes diagrams approachable through a browser canvas. Forkline combines those broad product qualities with a simulated incident that can be replayed and compared. It does not incorporate their source code, and the snapshot ranks are historical observations, not live positions.

## Existing work sets the baseline

These are first-party project descriptions checked during concept selection. Features below describe what their authors document; they are not independent performance or correctness findings.

| Project | What already exists | Consequence for Forkline |
| --- | --- | --- |
| [Breakscale](https://github.com/workersio/breakscale) | A visual system-design simulator with a discrete-event engine, component canvas, failure injection, reproducible runs, worked examples, and browser, VS Code, and MCP entry points. | Drawing service boxes and animating a retry storm is already well covered. Forkline should not compete by claiming to invent it. |
| [Stability Sim](https://github.com/marcbrooker/stability-sim) | A browser-based discrete-event builder for metastable failures, retry amplification, queue buildup, and other emergent behaviors, with configurable components and failure schedules. | Finite queues and repeatable failure scenarios are a basic requirement, not a unique feature. |
| [Backoff Lab](https://github.com/qsxustc/backoff-lab) | Retry-policy comparisons, individual client histories, scenario controls, sharing, and portable results. | A comparison chart for retry delays alone is too narrow a distinction. |
| [CodeCharta](https://github.com/MaibornWolff/codecharta) | A codebase as a 3D metrics city, a domain-language map, and a dependency graph. | A code-city alternative would need more than a striking skyline. We did not choose that direction. |
| [codecity](https://github.com/icydotdev/codecity) | A 3D codebase map with history playback, timeline scrubbing, and video export. | Adding a timeline to a code city would also overlap existing work. |
| [Data Flow Canvas](https://github.com/lavellehatcherjr/Data-Flow-Canvas) | Visual browser-based construction, execution, and sharing of data-transformation and analysis pipelines. | A generic CSV/JSON node editor would be another crowded direction. |

This is a focused review of relevant projects, not an exhaustive search. Absence from a README is not evidence that a competitor lacks a feature. Forkline does not claim to be first, universally better, or more accurate than these tools.

## The specific experience we chose

**Replay one incident in two synchronized worlds, then inspect what happened to the same request.**

Forkline's central interaction is a shared clock and a branch time. The two worlds receive the same external arrivals and fault schedule; the alternate configuration takes effect at the branch. Before that point, their event histories must agree. After it, the same request ID can be followed through different waits, retries, and outcomes.

This gives the visitor a concrete question: “What changed for this request when I changed this policy?” The paired scene, timeline, and per-request ledger are intended to work together. They are not three unrelated dashboard views.

The first scenarios explore a traffic surge, retry amplification, and temporary service slowdown. Their purpose is to teach effects and tradeoffs, not to certify an architecture. A defensive policy can reject requests sooner or reduce waiting while sacrificing some opportunities to succeed. A repair is not promised to win on every metric or every set of parameters.

## Boundaries that make the comparison useful

- Every reported result must come from the simulation's event history. Decorative geometry is not measured work.
- The arrival tape and keyed service-time randomness are shared. Changing the number of retries must not silently give the other world a different external workload.
- A logical request has one outcome even if it creates several attempts. Timed-out work can still consume capacity under the documented model.
- Latency for successful requests must be shown alongside failures and rejections. Faster successful requests alone do not establish a better outcome.
- The experiment is reproducible from its configuration, and replay uses simulation time rather than animation frame rate.
- Model assumptions and input bounds belong in [MODEL.md](MODEL.md). No production traffic, traces, or capacity measurements are imported or inferred.

These are design and correctness requirements, not evidence of product adoption. The shipped tests and implementation, rather than this document, establish which requirements have been verified.

## What would invalidate this direction

A visually impressive demo would still be weak if the alternative always won by construction, if particle movement disagreed with the metrics, if a selected request could not explain its own outcome, or if changing the parameters only changed a canned story. The point of the project is a small experiment a person can question and rerun.

Popularity and revenue remain separate outcomes. Public source, a working demo, useful documentation, and an honest experiment make the project reviewable; none guarantees 10,000 stars or income.
