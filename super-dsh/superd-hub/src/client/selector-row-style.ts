/**
 * The native panel row hides its whole trailing span on hover/focus to give
 * the pin its place. Our interactive selector lives in that span, so keep it
 * visible and preserve the pin's 38px reservation for this one row only.
 * A child's opacity cannot undo opacity: 0 on its ancestor.
 */
export const HUB_SELECTOR_ROW_CSS = `
button:has([data-superd-hub-selector]) {
  padding-right: 38px !important;
}
button:has([data-superd-hub-selector]) > span:last-child {
  opacity: 1 !important;
  min-width: 0 !important;
}
[data-superd-hub-selector]:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
`
