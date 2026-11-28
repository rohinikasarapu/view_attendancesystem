/**
 * Pure timing helpers for the rotating QR display. The backend is the source of truth for
 * token windows; the device only has to know WHEN to ask for the next one.
 */

/** serverTime - localTime, estimating that the server stamped the response mid-flight. */
export function computeOffset(serverTimeMs: number, sentAtMs: number, receivedAtMs: number): number {
  return serverTimeMs - (sentAtMs + receivedAtMs) / 2;
}

export function toLocal(serverMs: number, offsetMs: number): number {
  return serverMs - offsetMs;
}

/**
 * Milliseconds to wait before requesting the next token: just after the current window ends.
 * `minDelayMs` stops a tight request loop if the device clock estimate is slightly early and
 * the server hands back the same window again.
 */
export function nextFetchDelay(windowEndLocalMs: number, nowMs: number, leadMs = 30, minDelayMs = 250): number {
  return Math.max(minDelayMs, windowEndLocalMs - nowMs + leadMs);
}

/** Backoff for failed refreshes: 500ms, 1s, 2s, then 3s. */
export function retryDelay(attempt: number): number {
  return Math.min(3000, 500 * 2 ** Math.max(0, attempt - 1));
}

/** A code on screen is only "valid" until its window ends. */
export function isValidNow(windowEndLocalMs: number, nowMs: number): boolean {
  return nowMs < windowEndLocalMs;
}

export function secondsLeft(windowEndLocalMs: number, nowMs: number): number {
  return Math.max(0, (windowEndLocalMs - nowMs) / 1000);
}
