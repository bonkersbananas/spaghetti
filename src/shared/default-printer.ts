import type { PrinterSetup } from "./spools.ts";

/**
 * How the X2D is set up until people say otherwise: the Combo with one AMS, a hardened 0.4 on both nozzles. Apart from
 * shared/spools.ts so the shell can read it without that whole module in every screen's first load (e2e/first-load.spec.ts);
 * shared/spools.ts exports it too.
 */
export const DEFAULT_PRINTER: PrinterSetup = {
  nozzles: {
    main: { diameter: 0.4, hardened: true },
    auxiliary: { diameter: 0.4, hardened: true },
  },
  plates: ["Textured PEI Plate"],
  amsUnits: 1,
};
