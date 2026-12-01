# Contributing

Forkline makes one experiment easy to understand: the same request, the same fault, two possible futures.

Run `npm ci`, then `npm run verify`. Start the browser application with `npm run dev`. No package dependencies or API keys are required. Node 22 or later is supported.

For a bug, attach an exported experiment JSON, the request ID or replay time, what you expected, and what actually happened. Synthetic experiment files contain configuration, not your production traffic. Check files before posting them publicly.

Model changes need a concrete example showing the mechanism and a test of the event ledger. Keep common arrivals and keyed randomness stable across worlds. Update [the model documentation](docs/MODEL.md) when semantics change. Never count a rejected request as successful, erase unfinished requests at the cutoff, or tune an outcome based on a scenario's name.

Visual changes must retain readable numerical values and a keyboard route to the same information. Animated glyphs represent sampled work; exact counts come from the engine. Test Japanese and English, narrow and wide screens, replay, and reduced motion.

Useful contributions include well-explained incident scenarios, accessible interactions, model corrections, and translations. A large component catalog is outside the current focus. Cite primary sources for new real-world incident claims; do not turn a hypothetical exercise into a historical claim.

All contributions are made under the MIT license.
