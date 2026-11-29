const FOCUSABLE =
  "a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex='-1'])";

/**
 * A control that answers a question takes the question away with it ("Keep it as its own", "Use it"), and the focus it
 * held would fall to `<body>`: the next Tab would start at the logo. Call it where the answer is given, with the
 * focused control and the surface it lives on (the card, the sheet): when the answer has been drawn and the focus is
 * nowhere, it goes to what now stands where the control stood, or to the surface's last control.
 */
export function handOffFocus(
  from: Element | null,
  home: Element | null = from?.closest("article, [role=dialog]") ?? null,
  /** Which kind of control to land on, when what stands there is another (a link before the next row's buttons). */
  prefer?: string,
) {
  if (!from || !home || from === document.body) return;
  const controls = () => [...home.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  const at = controls().indexOf(from as HTMLElement);
  if (at < 0) return;
  let frames = 0;
  const settle = () => {
    // The control stays while its line leaves (a collapse takes a few frames); one that never leaves keeps the focus.
    if (from.isConnected) return void (frames++ < 60 && requestAnimationFrame(settle));
    // Focus somewhere real (not <body>, not the surface's own frame) stays where it is.
    const active = document.activeElement;
    if (active && active !== document.body && active !== home) return;
    const now = controls();
    const start = Math.min(at, now.length - 1);
    const target = (prefer ? now.slice(start).find((el) => el.matches(prefer)) : undefined) ?? now[start];
    target?.focus();
  };
  requestAnimationFrame(settle);
}
