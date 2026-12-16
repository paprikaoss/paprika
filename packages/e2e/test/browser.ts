import { chromium, webkit, type Browser, type BrowserContext, type LaunchOptions } from "playwright";

export type BrowserEngine = "chromium" | "webkit";

export function browserEngine(): BrowserEngine {
  const raw = (process.env.PAPRIKA_BROWSER ?? "chromium").trim().toLowerCase();
  if (raw === "webkit") return "webkit";
  return "chromium";
}

export function isWebKit(): boolean {
  return browserEngine() === "webkit";
}

/** Chrome DevTools Protocol (newCDPSession) is only available in Chromium. */
export function supportsCDP(): boolean {
  return !isWebKit();
}

export async function launchBrowser(options: LaunchOptions = {}): Promise<Browser> {
  if (isWebKit()) {
    const executablePath = options.executablePath ?? (process.env.PAPRIKA_WEBKIT || undefined);
    return webkit.launch(executablePath ? { ...options, executablePath } : options);
  }
  const executablePath = options.executablePath ?? (process.env.PAPRIKA_CHROMIUM || undefined);
  return chromium.launch(executablePath ? { ...options, executablePath } : options);
}

/**
 * Grants clipboard permissions where the browser engine supports them.
 * WebKit does not implement Chromium's `clipboard-read`/`clipboard-write` permission names.
 */
export async function grantClipboardPermissions(context: BrowserContext): Promise<void> {
  if (isWebKit()) return;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
}
