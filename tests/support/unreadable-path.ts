import { execFileSync } from "node:child_process";
import { chmod, stat } from "node:fs/promises";

/**
 * Makes a test path genuinely unreadable (no module mocking): a deny-read ACE
 * for Everyone on Windows, mode 000 elsewhere. Directories then fail readdir
 * and files fail readFile with EPERM/EACCES; lstat still works. Every path is
 * restored by `restoreReadable()`, which must run before temp roots are removed.
 */
const restores: (() => Promise<void>)[] = [];
const EVERYONE = "*S-1-1-0";

/** Root ignores mode bits on POSIX, so the condition cannot be created there. */
export const canDenyRead = process.platform === "win32" || process.getuid?.() !== 0;

export async function denyRead(path: string): Promise<void> {
  if (process.platform === "win32") {
    execFileSync("icacls", [path, "/deny", `${EVERYONE}:(R)`], { stdio: "ignore", windowsHide: true });
    restores.push(async () => { execFileSync("icacls", [path, "/remove:d", EVERYONE], { stdio: "ignore", windowsHide: true }); });
  } else {
    const mode = (await stat(path)).mode & 0o7777;
    await chmod(path, 0o000);
    restores.push(() => chmod(path, mode));
  }
}

export async function restoreReadable(): Promise<void> {
  for (const restore of restores.splice(0).reverse()) await restore().catch(() => undefined);
}
