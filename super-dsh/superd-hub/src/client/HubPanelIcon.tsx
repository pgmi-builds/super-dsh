import * as React from 'react'
import { IconChevronDownOutlineRegular, Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import { SuperdToastHost } from './toast.js'
import { HubGlyph } from './glyph.js'
import { currentMountPath, fetchRoster, NATIVE_LINK, rosterFromGlobal, type AgentLink } from './roster.js'
import { fetchMachines } from './mesh-api.js'
import { groupByMachine, machineLabelsFrom } from './mesh-groups.js'
import { RuntimeMark } from './runtime-icons.js'
import { attemptSwitch, fusionPage, uiState } from './switch.js'
import { activeAgentName, hubRowActive, seatClickDecision, switchAffordance } from '../switch-core.js'

/**
 * The Hub panel contributes a glyph to `sidebar.panellist` and an agent
 * selector to `sidebar.panellist.trailing` under the same `hub` id. The native
 * sidebar owns the row, label and pin. The selector is in the row's flex flow,
 * not absolutely positioned from the glyph or raised to a separate layer.
 * Its click stops propagation so the row still opens Hub when clicked elsewhere.
 *
 * The selector (native seat geometry, ui-agent-preset's AgentPresetSeat):
 * `[runtime mark][chevron]` in one 28px-tall pill, the whole pill the hit
 * target — the previous 20x20 arrow alone was small enough that most clicks
 * landed on the row behind it and opened the panel instead. It renders the
 * runtime mark of the page atom's active agent (`activeAgentName` names it in
 * the button's `title`), so the row and the menu agree on what is active.
 *
 * Switch surface (T-B, switch-only since T-C): the selector menu is half of
 * the sole agent-switch surface (the HubPage rows are the other half; the
 * sidebar-bottom seat is retired). Every menu click runs the
 * `seatClickDecision` table — intercepted, in-place `switchAgent`, NO
 * navigation ever; the selected row tracks the `__SUPERD_UI_STATE__` atom.
 * Flag off (T-E): the selector does not render — its menu's only purpose is
 * switching, and with no foreign entry in the product a flag-off page renders
 * the bare native row (opens the Hub panel) instead of a dead affordance
 * (`switchAffordance`).
 *
 * Menu look: the native `Menu` primitive (the same one the workspace list's
 * view-options dropdown uses) with `dense`, `portal` and `align="end"` — its
 * card, rows, section headings, hairlines and trailing check are the shell's
 * own, so this surface cannot drift from the native chrome. The roster is
 * grouped by machine (`groupByMachine` — mesh-groups.ts, fed the machines
 * API's label map: 'This machine' first, then one section per remote machine
 * by display label); every entry leads with the Hub page's runtime mark
 * (`RuntimeMark`) at menu-icon scale. Without machine labels (the machines
 * face failed before ever answering) the menu degrades to the flat roster.
 * Pure restyle — the click contract below is untouched.
 *
 * The upstream trailing slot is documented for non-interactive counts, but
 * Cordis renders an interactive occupant and its click handler in practice.
 * The upstream hover rule fades the trailing parent to show the pin; the Hub
 * scopes an override to its own selector marker so that parent stays visible
 * and the row retains its native pin reservation (selector-row-style.ts).
 *
 * @module superd-hub/client/HubPanelIcon
 */

/** Owner share of a `sidebar.panellist` entry (ui-sidebar contract). */
interface HubPanelIconProps {
  /** Requested square glyph edge: 16 wide, 18 on the collapsed rail. */
  readonly size: number
  /** Whether this panel is selected in the main column. */
  readonly active: boolean
}

interface HubPanelSelectorProps {
  readonly wide: boolean
}

/** The icon slot owns only the glyph; the sidebar owns its row and pin. */
export function HubPanelIcon({ size }: HubPanelIconProps): React.JSX.Element {
  return <><HubGlyph size={size} /><SuperdToastHost /></>
}

/** Runtime-mark edge inside the selector, and the chevron's own default edge. */
const MARK_SIZE = 16
const CHEVRON_SIZE = 14
/**
 * Selector pill metrics (AgentPresetSeat's `.seat`): a 28px control with 8px
 * side padding and a 4px icon gap. Width is the sum, so the pill hugs its two
 * marks instead of leaving the mark floating in a fixed box.
 */
const SELECTOR_HEIGHT = 28
const SELECTOR_PAD = 8
const SELECTOR_GAP = 4

export function HubPanelSelector({ wide }: HubPanelSelectorProps): React.JSX.Element | null {
  const selectorRef = React.useRef<HTMLSpanElement | null>(null)
  const [open, setOpen] = React.useState(false)
  const [hover, setHover] = React.useState(false)
  const [agents, setAgents] = React.useState<AgentLink[]>(() => rosterFromGlobal() ?? [NATIVE_LINK])
  // Machine key → display label for the menu's sections; undefined until the
  // machines face has answered once — the flat-menu degrade state.
  const [machineLabels, setMachineLabels] = React.useState<Record<string, string> | undefined>(undefined)
  // Baked before app boot and never mutated afterwards: per-page constant.
  const fusion = fusionPage()
  // The flag-off shape (T-E): the selector is a switch affordance; with no
  // foreign entry in the product it does not render on a flag-off page. The
  // glyph still renders — the open-menu wiring and roster fetch early-out.
  const switchUi = switchAffordance(fusion)
  // The fusion selection: the page atom is the authority; the subscription
  // follows every switch (another surface's included) and every revert.
  const [activeKey, setActiveKey] = React.useState<string | undefined>(
    () => (fusion ? uiState()?.activeAgent : undefined),
  )

  React.useEffect(() => {
    if (!fusion) return
    const state = uiState()
    if (state === undefined) return
    return state.subscribe((label) => { setActiveKey(label) })
  }, [fusion])

  React.useEffect(() => {
    // Unreachable while flag-off (the selector that flips `open` never
    // renders), guarded anyway so the roster refresh can never run without an
    // affordance. The menu owns dismissal (outside pointerdown, Escape).
    if (!open || !switchUi.available) return
    let cancelled = false
    void fetchRoster()
      .then((list) => { if (!cancelled) setAgents(list) })
      .catch(() => { /* keep the seeded roster; the row must never throw */ })
    // The machine labels for the menu's sections, lazily once per open (the
    // roster refresh's own cadence). A failure keeps the last-known labels —
    // a never-loaded one keeps the menu flat (never a throw).
    void fetchMachines()
      .then((list) => { if (!cancelled) setMachineLabels(machineLabelsFrom(list)) })
      .catch(() => { /* degrade: keep the labels we have, flat when never loaded */ })
    return () => { cancelled = true }
  }, [open, switchUi.available])

  // A rail flip unmounts the selector (and the Menu with it): the stale `open`
  // would otherwise re-present the menu on the next expand.
  React.useEffect(() => {
    if (!wide || !switchUi.available) setOpen(false)
  }, [wide, switchUi.available])


  const here = currentMountPath()
  const isActive = (agent: AgentLink): boolean => hubRowActive({
    fusion,
    agentKey: agent.key,
    agentPath: agent.path,
    activeAgent: activeKey,
    mountPath: here,
  })
  const toggle = (event: React.MouseEvent | React.KeyboardEvent): void => {
    event.stopPropagation()
    event.preventDefault()
    setOpen((value) => !value)
  }

  // The menu's rows: with machine labels in hand, one heading per machine
  // group ('This machine' first, remotes by display label — groupByMachine),
  // a hairline between groups, and one leading-icon row per runtime.
  // Without them (the machines face never answered) the menu degrades to
  // the flat roster — every entry stays switchable, only the sections go.
  const items: MenuEntry[] = []
  if (machineLabels !== undefined) {
    groupByMachine(agents, machineLabels).forEach((group, groupIndex) => {
      if (groupIndex > 0) items.push({ type: 'separator', id: `machine-divider:${group.key}` })
      items.push({ type: 'label', id: `machine:${group.key}`, text: group.label })
      for (const agent of group.agents) {
        items.push({ id: agent.key, label: agent.label, icon: <RuntimeMark runtimeId={agent.runtimeId} agentKey={agent.key} size={14} /> })
      }
    })
  } else {
    for (const agent of agents) {
      items.push({ id: agent.key, label: agent.label, icon: <RuntimeMark runtimeId={agent.runtimeId} agentKey={agent.key} size={14} /> })
    }
  }

  /**
   * A menu pick. The row is a `menuitem` button — there is no anchor default
   * to cancel — but the shared table still owns whether the attempt runs
   * (the active entry is a no-op, the fusion arm never navigates).
   */
  const select = (id: string): void => {
    setOpen(false)
    const agent = agents.find((row) => row.key === id)
    if (agent === undefined) return
    seatClickDecision({ fusion, active: isActive(agent), attempt: () => attemptSwitch(agent.key) })
  }

  const activeLabel = activeAgentName(activeKey, agents)
  const selectorWidth = SELECTOR_PAD * 2 + CHEVRON_SIZE + (activeKey === undefined ? 0 : MARK_SIZE + SELECTOR_GAP)

  if (!wide || !switchUi.available) return null
  return (
        <Menu
          open={open}
          onClose={() => { setOpen(false) }}
          items={items}
          selectedIds={activeKey === undefined ? [] : [activeKey]}
          onSelect={select}
          dense
          portal
          align="end"
          // The native trailing slot lays out the pill beside the Hub label.
          // Anchor the portaled menu to the pill, not its wrapper.
          anchorRef={selectorRef}
          anchor={(
            <span
              ref={selectorRef}
              role="button"
              tabIndex={0}
              data-superd-hub-selector=""
              aria-label="Agent selector"
              aria-haspopup="menu"
              aria-expanded={open}
              // The native seat's own hint channel: `title`, not a Tooltip.
              title={activeLabel === undefined ? 'Agent selector' : `Agent selector: ${activeLabel}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: SELECTOR_GAP,
                boxSizing: 'border-box',
                width: selectorWidth,
                height: SELECTOR_HEIGHT,
                padding: `0 ${SELECTOR_PAD}px`,
                borderRadius: 16,
                background: hover || open ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
                color: 'var(--dsw-alias-label-caption)',
                cursor: 'pointer',
              }}
              onMouseEnter={() => { setHover(true) }}
              onMouseLeave={() => { setHover(false) }}
              onClick={toggle}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') toggle(event)
              }}
            >
              {/* The active agent's own mark: the row's answer to "which agent
                  am I in", with the label moved into the `title`. Resolved
                  through the roster row's unified runtimeId so a FEDERATED
                  selection draws the same artwork its menu entry does (the
                  bare a6 key alone maps to nothing). */}
              {activeKey !== undefined && (
                <RuntimeMark
                  runtimeId={agents.find((row) => row.key === activeKey)?.runtimeId}
                  agentKey={activeKey}
                  size={MARK_SIZE}
                />
              )}
              {/* Explicit size: the pill's width math reads the same constant. */}
              <IconChevronDownOutlineRegular size={CHEVRON_SIZE} />
            </span>
          )}
        />
  )
}
