import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { Identity } from '../navigation/types';
import type { AttendanceAction } from '../api/endpoints';
import { useModels, type LoadedModels } from '../ml/models';

type Flow = {
  models: LoadedModels;
  identity: Identity | null;
  setIdentity: (i: Identity | null) => void;
  /** Server-signed proof that this person passed liveness. Held in memory only, never persisted. */
  livenessTicket: string | null;
  setLivenessTicket: (t: string | null) => void;
  /** Whether this pass through the flow is a check-in or a check-out. Chosen on the Welcome screen. */
  action: AttendanceAction;
  setAction: (a: AttendanceAction) => void;
  /** Wipes everything tied to the person currently in front of the phone. */
  clearSession: () => void;
};

const FlowContext = createContext<Flow | undefined>(undefined);

export function FlowProvider({ children }: { children: React.ReactNode }) {
  const models = useModels();
  const [identity, setIdentityState] = useState<Identity | null>(null);
  const [livenessTicket, setLivenessTicketState] = useState<string | null>(null);
  const [action, setAction] = useState<AttendanceAction>('checkin');
  const ref = useRef({ identity, livenessTicket });
  ref.current = { identity, livenessTicket };

  const clearSession = useCallback(() => {
    setIdentityState(null);
    setLivenessTicketState(null);
  }, []);

  const value = useMemo<Flow>(
    () => ({
      models,
      identity,
      setIdentity: setIdentityState,
      livenessTicket,
      setLivenessTicket: setLivenessTicketState,
      action,
      setAction,
      clearSession,
    }),
    [models, identity, livenessTicket, action, clearSession],
  );
  return <FlowContext.Provider value={value}>{children}</FlowContext.Provider>;
}

export function useFlow(): Flow {
  const ctx = useContext(FlowContext);
  if (!ctx) {
    throw new Error('useFlow must be used inside FlowProvider');
  }
  return ctx;
}
