import { useCallback, useRef, useState } from 'react';
import type { FlipRules, GrayWork } from '../../../shared/types';
import { solveCandidates, type CandidatePair } from './solve';
import { exposureIssue } from './work';

export interface SolveState {
  solving: boolean;
  error: string;
}

/**
 * Solve both candidates for a work.  Illegal exposure settings are rejected
 * before any image work starts, so an invalid edit can never leave a partially
 * updated half-document behind.
 *
 * The solver only computes; the caller decides what to persist.  This keeps the
 * candidate signature and the inputs it was solved from in the same write.
 */
export function useGraySolver(rules: FlipRules) {
  const [state, setState] = useState<SolveState>({ solving: false, error: '' });
  const generation = useRef(0);

  const cancel = useCallback(() => {
    generation.current++;
    setState({ solving: false, error: '' });
  }, []);

  const solve = useCallback(async (work: GrayWork): Promise<CandidatePair | null> => {
    const issue = exposureIssue(work, rules);
    if (issue) { setState({ solving: false, error: issue }); return null; }
    const run = ++generation.current;
    setState({ solving: true, error: '' });
    try {
      const pair = await solveCandidates(work, rules);
      // A cancelled or superseded solve must not be reported as finished.
      if (generation.current !== run) return null;
      return pair;
    } catch (reason) {
      if (generation.current === run) setState({ solving: false, error: reason instanceof Error ? reason.message : '求解失败，请重试。' });
      return null;
    } finally {
      if (generation.current === run) setState(current => ({ ...current, solving: false }));
    }
  }, [rules]);

  return { ...state, solve, cancel, clearError: () => setState(current => ({ ...current, error: '' })) };
}

export type { CandidatePair };
