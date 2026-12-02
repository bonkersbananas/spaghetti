/**
 * What a list row's wrapper (an li holding its link) spreads on itself while it is the one just added: the design
 * system's "just added" mark (app.css, shown in the styleguide's Motion section). Spread it on every such row; it is
 * empty when `marked` is false.
 */
export function justAddedProps(marked?: boolean): { "data-just-added"?: "" } {
  return marked ? { "data-just-added": "" } : {};
}
