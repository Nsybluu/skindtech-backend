export type RefreshRetryState = {
  revokedReason: string | null;
  replacedBySessionId: string | null;
  withinReuseGrace: boolean;
  familyHasActiveSession: boolean;
};

export function canRetryRotatedSession(state: RefreshRetryState): boolean {
  return state.revokedReason === 'rotated'
    && state.replacedBySessionId !== null
    && state.withinReuseGrace
    && state.familyHasActiveSession;
}
