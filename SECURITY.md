# Security and data handling

The app computes synthetic experiments in a browser Web Worker. It does not contact an inference API, upload experiments, collect analytics, or require an account. The hosting provider receives ordinary requests for the static application files.

Experiment imports accept a bounded JSON schema. Unknown configuration fields are discarded. Imports are limited to 64 KB; shared URL fragments are limited to 16,000 characters; numerical and simulation-event limits are enforced before or during calculation. The model does not evaluate code supplied in an experiment.

Shared URLs include the experiment configuration in the fragment. Anyone who receives the full link can read it. Saved JSON and HTML reports also contain the configuration. Do not add sensitive information to files you intend to share.

Exported HTML reports are self-contained and script-free, escape textual labels, and use a restrictive Content Security Policy. A downloaded HTML report can be opened without running the application.

For a vulnerability, use GitHub's private vulnerability reporting when available. Otherwise open an issue containing a high-level description without secrets or an exploit against another user's account. This repository has no production credentials to rotate and no backend database.
