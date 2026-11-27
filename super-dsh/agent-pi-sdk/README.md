# @pgmi-builds/agent-pi-sdk

The optional **Pi (SDK)** world runs the official Pi package in process. The primary `pi` world uses the user's installed CLI. The two worlds have separate DSH state and share Pi's native `~/.pi` settings, authentication and session files.

The SDK row defaults to `disabled: true`, like OMP SDK and Codex SDK. Enabling it does not trigger a download.

The Super D package ships this adapter, a lazy npm fetcher and a prewarm script. It contains no downloaded SDK tree, declares no SDK dependency and runs no installation hook. On first real session use the adapter installs the bare `@earendil-works/pi-coding-agent` npm package with lifecycle scripts disabled and no version selector into a fresh generation below `<DSH-home>/agents/pi-sdk/sdk-runtime/`. The SDK entry is loaded by its installed absolute path. Every generation has its own physical module paths; older successful generations remain available to existing sessions. A successful import writes the completion marker last; the marker records the actual installed SDK version and package policy. Concurrent requests share one bootstrap, and a filesystem lock protects against other processes.

Boot, model list queries and blank session creation/resume do not download or create a Pi session. An uncached SDK world therefore has an empty model catalog. Prewarm to populate models before opening a session:

```sh
npm run fetch-sdk-runtime -- /path/to/dsh-home
```

Run that command from this adapter's installed directory, or call its `scripts/fetch-sdk-runtime.mjs` with the same explicit DSH home. `DSH_HOME` is accepted when no argument is supplied. Runtime fetch failures report this command and append details to `agents/pi-sdk/sdk-runtime.error.log`; a later request retries. Runtime data survives adapter restarts and a healthy cache is reused without checking npm on every prompt. Explicit prewarm and real SDK startup validate cached imports in a fresh Node process, so missing or corrupt dependency files trigger one new unpinned npm install. Boot and model queries never run this repair path. A repaired namespace also replaces the shared model runtime and catalog.

DSH logs and the DSH-to-Pi session mapping live under `agents/pi-sdk/`. Pi's native files remain under `~/.pi`; the adapter never redirects or copies them. A session opens its recorded native session file on the first prompt. Blank sessions remain lazy. DSH logs are the WebUI replay source.

The adapter shares one real SDK `ModelRuntime` across sessions. It reads authenticated models from the native Pi configuration, registers each actual provider route and passes bare model ids through to Pi. A successful first SDK start refreshes the catalog and provider routes. `steer`, `followUp`, model changes and compaction use the SDK session APIs. Permission presets choose launch-time toolsets; Pi supplies no per-action approval channel.

Unit checks run with `npm run build` followed by `npm test`. They cover runtime lifecycle, cold boot, session routing, event projection and persistence boundaries. Behavioral acceptance uses the complete Super D tarball line on the 4999 consumer line for this task.
