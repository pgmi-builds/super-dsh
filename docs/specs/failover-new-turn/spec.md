# Failed-turn provider recovery

Recover a terminal model failure by ending the failed native turn, selecting an
ordered fallback provider/model and opening a new native turn in the same Session.
The user approved this behavior on 2026-11-28. A failed turn remains an error;
recovery does not rewrite its request, model preparation, tools or attribution.

## Runtime contract

- Use only public Cordis/Agent APIs. No upstream source changes or private driver calls.
- Keep the existing two volatile fallback settings. Skip malformed, repeated and
  primary-equal routes; a logical recovery chain has at most two fallback turns.
- Fail fast on AUTH, MISSING_CREDENTIAL, QUOTA and ACCOUNT_QUOTA when a fallback
  exists. Other terminal provider failures may recover after native retry handling;
  a configured unbounded always retry remains unbounded for transient failures.
- Record failure through the native path, then hand off only after the durable
  failed turn and idle boundary. Use runMaintenance for route validation, selection
  and enqueueing. Never write the Session from a session/event observer.
- Inject a one-off producer-owned notice with explicit runtime origin in its body;
  use an empty automatic retry trigger to wake the new turn. Do not repeat human
  input or fabricate a tool result. Record the failed request's provider, selected
  fallback and normalized failure code, without copying credential-bearing errors.
- Preserve a logical chain across generated native turns. Durable trigger source
  metadata carries its identity, bounded route progress and original selection.
  Recovery delivery is idempotent for a failed turn.
- The fallback remains selected for all steps of its recovery turn. Restore the
  original Session selection for the next human task if the user has not made a
  subsequent model choice; never save automatic choices as deployment defaults.
- User cancellation, component disposal, pending human work and newer manual
  choices take precedence. Unload aborts pending maintenance and removes listeners.
  If another maintenance owner occupies the handoff, yield that recovery rather
  than scheduling background work that could outlive a user cancellation. Unload
  preserves the selection of an already running fallback turn. Preparation failures
  before human-input admission remain native errors; never continue without the task.
- Keep settings and UI on native services. The runtime notice and empty retry use
  existing context/turn-trigger rendering. No new human prompt bubble is created.

## Acceptance

Real native-loop regressions cover new-turn preparation/attribution, chain bounds,
empty wake versus human input, selection restoration, manual choice, cancellation,
unload and native retry interaction. External model I/O alone is scripted there.

Consumer acceptance uses the canonical synchronized package-pair tarballs on 4999,
installed with dsh plugin add. The user excludes a remote Hub instance. Primary is
the actual configured Kimi endpoint; fallback is zai-plan/glm-5.3. Kimi's expected
credit failure must be observed, not synthesized. GLM must answer and perform an
appropriate read-only real tool call; resume and browser-visible recovery are
checked. Credentials remain in private test configuration, never source/report.

Local candidates use 0.3.6-d.local.N, separate from registry release letters. No
registry publication or production changes are part of this implementation task.
