import { Component, lazy, type ReactNode, Suspense, useState } from "react";
import { useWhenIdle } from "@/lib/when-idle";

type Sonner = typeof import("sonner");

/**
 * Toasts load sonner (and its Toaster, ToastHost.tsx) once the app is idle, or at the first toast. A toast asked for
 * before then waits for the Toaster to be mounted (a few ms from the service worker's cache), because sonner forgets
 * toasts made while no Toaster is listening.
 */
const loadHost = () => lazy(() => import("./ToastHost"));
let ToastHost = loadHost();
let sonner: Promise<Sonner> | undefined;
const loadSonner = () => {
  sonner ??= import("sonner");
  return sonner;
};
let wantHost = () => {};
let toasterReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  toasterReady = resolve;
});

/**
 * The Toaster's code can fail to arrive (the connection dropped while the app was idle-loading it). That must not take
 * the page down with an error screen, with a person's words in a field: it shows nothing and asks for the code again
 * when the connection is back (React.lazy remembers a failure, so a new lazy component is made for the next try).
 */
class HostBoundary extends Component<{ render: () => ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  private again: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    ToastHost = loadHost();
    this.again = () => {
      this.stop();
      this.setState({ failed: false });
    };
    addEventListener("online", this.again);
    this.timer = setTimeout(this.again, 10_000);
  }
  override componentWillUnmount() {
    this.stop();
  }
  private stop() {
    if (this.again) removeEventListener("online", this.again);
    clearTimeout(this.timer);
  }
  override render() {
    return this.state.failed ? null : this.props.render();
  }
}

/** Mount once, at the root. */
export function Toaster() {
  const [wanted, setWanted] = useState(false);
  wantHost = () => setWanted(true);
  useWhenIdle(() => setWanted(true));
  return wanted ? (
    // A function, so a retry builds its element from the new lazy component, not the one that failed.
    <HostBoundary
      render={() => (
        <Suspense fallback={null}>
          <ToastHost onReady={toasterReady} />
        </Suspense>
      )}
    />
  ) : null;
}

/** Runs `show` with sonner's toast as soon as the Toaster is there. */
function show<T = undefined>(run: (toast: Sonner["toast"], extra: T) => void, extra?: Promise<T>) {
  wantHost();
  void Promise.all([loadSonner(), ready, extra]).then(([module, , more]) => run(module.toast, more as T));
}

interface UndoOptions {
  /** Runs when the person taps Undo. Restore what was removed here. */
  onUndo: () => void;
  description?: string;
  /** How long Undo stays available. Long enough to notice a slip. */
  duration?: number;
  /** Lets the next step put this one away (`toast.dismiss(id)`), such as a draft's undo once its idea is built. */
  id?: string;
  /** A second quiet action beside Undo, such as "View" for where something went. */
  view?: { label: string; onClick: () => void };
}

/**
 * Toasts. Deletes never ask "are you sure?": do the delete optimistically and
 * call `toast.undo("Idea deleted", { onUndo })` so it can be taken back.
 */
/** The update toast's words when there is no note about what changed. */
const UPDATE_TEXT = "Refresh to get it. Nothing you captured is lost.";

export const toast = {
  message: (message: string, description?: string) => show((t) => t(message, { description })),
  success: (message: string, description?: string) => show((t) => t.success(message, { description })),
  error: (message: string, description?: string) => show((t) => t.error(message, { description })),
  /**
   * One of the rare moments of delight, such as the very first idea or a
   * build finished after some spaghetti. It can carry one action (Undo).
   */
  delight: (message: string, description?: string, action?: { label: string; onClick: () => void }) =>
    // The sparkle comes with the toast's other late parts, not with every first load.
    show(
      (t, { DelightIcon }) =>
        t(message, {
          description,
          action,
          icon: <DelightIcon />,
          duration: action ? 7000 : 5000,
          className: "sg-delight",
        }),
      import("./DelightIcon"),
    ),
  /** A toast with one action, such as "View" after saving from another screen. */
  action: (message: string, action: { label: string; onClick: () => void }, description?: string, id?: string) =>
    show((t) => t(message, { description, action, id })),
  /**
   * A quiet offer that stays until answered: the words on a full-width line, one action and "Not now" in a row
   * beneath (the person's choice; the caller never repeats it).
   */
  offer: (message: string, description: string, action: { label: string; onClick: () => void }) =>
    show((t) =>
      t.custom(
        (id) => (
          <div role="status" className="bg-toast text-toast-fg shadow-float w-full rounded-md p-4">
            <p className="text-body font-semibold">{message}</p>
            <p className="text-small mt-0.5 opacity-70">{description}</p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="pressable focus-ring touch-target bg-toast-fg text-toast text-small relative h-9 rounded-sm px-4 font-semibold"
                onClick={() => {
                  t.dismiss(id);
                  action.onClick();
                }}
              >
                {action.label}
              </button>
              <button
                type="button"
                className="pressable focus-ring touch-target hover:bg-toast-fg/15 text-small relative h-9 rounded-sm px-4 font-semibold"
                onClick={() => t.dismiss(id)}
              >
                Not now
              </button>
            </div>
          </div>
        ),
        { duration: Number.POSITIVE_INFINITY, dismissible: true },
      ),
    ),
  /**
   * A new version of the app is installed and waiting: stays until it is taken or dismissed. `sentence` says what
   * changed (lib/whats-new.ts); calling this again with the same id swaps the words in place.
   */
  update: (onRefresh: () => void, sentence?: string) =>
    show((t) =>
      t("A new version is ready", {
        id: "app-update",
        description: sentence ?? UPDATE_TEXT,
        duration: Number.POSITIVE_INFINITY,
        dismissible: true,
        action: { label: "Refresh", onClick: onRefresh },
      }),
    ),
  undo: (message: string, { onUndo, description, duration = 6000, id, view }: UndoOptions) =>
    show((t) =>
      t(message, {
        id,
        description,
        duration,
        action: { label: "Undo", onClick: onUndo },
        cancel: view,
      }),
    ),
  /** What is true until something changes: stays until it is closed, or the caller puts it away by its id. */
  stay: (id: string, message: string, description: string) =>
    show((t) =>
      t.error(message, {
        id,
        description,
        duration: Number.POSITIVE_INFINITY,
        action: { label: "OK", onClick: () => undefined },
      }),
    ),
  /** Puts one toast away, also one still to be shown. Before sonner is asked for there is none, so this never loads it. */
  dismiss: (id: string) => {
    if (sonner) show((t) => t.dismiss(id));
  },
};
