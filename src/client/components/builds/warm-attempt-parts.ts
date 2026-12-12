/**
 * The code a build's attempt entries load on demand (Claude's note, the printer's place and who started the print),
 * fetched ahead from the screens that open builds. `React.lazy` asks for each in the tap's own frame, and a request
 * for a chunk not asked for yet looks up its whole list of files (63 for PrintPlace): ~4 ms of a phone's 4× frame.
 * Dynamic imports only, so this module's own chunk carries that list, not a screen's first load.
 */
export function warmAttemptParts() {
  return Promise.all([
    import("./Coach"),
    import("./print-place-lazy").then((entry) => Promise.all([entry.loadPrintPlace(), entry.loadPrinterBy()])),
  ]);
}
