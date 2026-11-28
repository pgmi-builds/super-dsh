# model-failover Specification

## Purpose
Provide ordered model-provider recovery through an explicitly identified new
native turn after the previous turn fails. The current runtime contract is
[failed-turn recovery](../failover-new-turn/spec.md).

## Requirements

### Requirement: Model Failover surface in General settings

The plugin SHALL register a Model Failover row into the Settings > General page via the `settings.general.item` slot, exposing the failover pair (primary/secondary model selectors) with persisted configuration, wherever the plugin's client bundle is built and loaded — including the source-level test instance — and the row SHALL remain functional across upstream settings-slot contract evolutions covered by the alignment process.

#### Scenario: Row renders in the source-level test instance

- **WHEN** the Dev/Test 1 instance starts with the plugin's client bundle built and the user opens Settings > General
- **THEN** the Model Failover row with both model selectors is visible and its selections persist across instance restarts

#### Scenario: Failover engages on primary failure

- **WHEN** a turn's primary model request fails and a secondary model is configured in the row
- **THEN** the failed native turn remains recorded as an error, and the host
  selects the configured secondary, injects an operational notice and opens a new
  continuation turn without duplicating the user's prompt
- **AND** the secondary receives its own prepared prompt/tools and correct
  request/response attribution; cancellation and newer human intent take priority
