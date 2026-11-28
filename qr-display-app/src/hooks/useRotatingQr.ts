import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { api, QrCurrent } from '../api/endpoints';
import { computeOffset, nextFetchDelay, retryDelay, toLocal } from '../qrTiming';

export type QrPhase = 'loading' | 'live' | 'offline' | 'ended';

export type QrState = {
  phase: QrPhase;
  token: string | null;
  /** Local-clock time at which the displayed token's window ends. */
  windowEnd: number;
  ttlMs: number;
  session: QrCurrent['session'] | null;
  error: string | null;
};

const INITIAL: QrState = { phase: 'loading', token: null, windowEnd: 0, ttlMs: 5000, session: null, error: null };

/**
 * Keeps the QR current. Every token comes from the backend (`GET /api/qr/current`); nothing is
 * generated on the device. Tokens rotate on the server's 5-second windows and this hook asks for
 * the next one the moment the current window ends. `now` ticks every 100 ms for the countdown.
 */
export function useRotatingQr(authToken: string, sessionId: string) {
  const [state, setState] = useState<QrState>(INITIAL);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const refresh = async () => {
      const sent = Date.now();
      try {
        const r = await api.currentQr(authToken, sessionId);
        if (stopped) {
          return;
        }
        const received = Date.now();
        const offset = computeOffset(Date.parse(r.serverTime), sent, received);
        const windowEnd = toLocal(Date.parse(r.expiresAt), offset);
        failures = 0;
        setState({ phase: 'live', token: r.token, windowEnd, ttlMs: r.ttlSeconds * 1000, session: r.session, error: null });
        timer = setTimeout(refresh, nextFetchDelay(windowEnd, Date.now()));
      } catch (e) {
        if (stopped) {
          return;
        }
        if (e instanceof ApiError && e.status === 409) {
          // SESSION_NOT_ACTIVE / SESSION_ENDED: stop rotating for good.
          setState(s => ({ ...s, phase: 'ended', error: e.message }));
          return;
        }
        failures += 1;
        setState(s => ({
          ...s,
          phase: 'offline',
          error: e instanceof ApiError ? e.message : 'Unexpected error while refreshing the QR code.',
        }));
        timer = setTimeout(refresh, retryDelay(failures));
      }
    };

    refresh();
    return () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [authToken, sessionId]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, []);

  return { state, now };
}
