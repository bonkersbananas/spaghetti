/**
 * Keeps a Mac awake while a print runs, with macOS's own `caffeinate`, so the end is heard when it happens. What it
 * holds and what nobody has checked is in docs/bridge.md, "Keep the Mac awake". Elsewhere nothing is done.
 */
import { spawn as nodeSpawn } from "node:child_process";

export interface Awake {
  /** Hold the Mac awake, or let it go. Safe to say again and again. */
  set(on: boolean): void;
}

/** What is used of a child process, so a test can stand in. */
export interface Child {
  on(event: "error" | "exit", listener: (error?: unknown) => void): unknown;
  kill(): unknown;
}

export interface AwakeOptions {
  platform?: NodeJS.Platform;
  /** The bridge's own process: `caffeinate` lets go by itself when it is gone, however it went. */
  pid?: number;
  spawn?: (command: string, args: string[]) => Child;
  log?: (message: string) => void;
}

export function caffeinate(options: AwakeOptions = {}): Awake | null {
  if ((options.platform ?? process.platform) !== "darwin") return null;
  const spawn = options.spawn ?? ((command, args) => nodeSpawn(command, args, { stdio: "ignore" }));
  let held: Child | null = null;
  let broken = false;
  return {
    set(on) {
      if (!on) {
        held?.kill();
        held = null;
        return;
      }
      if (held || broken) return;
      // -i: no idle sleep. It does nothing in a maintenance wake, which -s does, on mains power only.
      // The display may sleep.
      const child = spawn("/usr/bin/caffeinate", ["-i", "-s", "-w", String(options.pid ?? process.pid)]);
      held = child;
      child.on("error", (error) => {
        broken = true;
        if (held === child) held = null;
        options.log?.(`Couldn't keep the Mac awake: ${error instanceof Error ? error.message : String(error)}`);
      });
      // Ended by someone else: asked for again at the next report.
      child.on("exit", () => {
        if (held === child) held = null;
      });
    },
  };
}
