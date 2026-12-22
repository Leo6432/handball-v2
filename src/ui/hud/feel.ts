/** Vibrations of the pad or of the phone: only what the hands of the player would feel. Pure, see tests/hud/feel.test.ts. */
import type { MatchEvent, Side } from '../../shared/types';

export interface Feel { strength: number; ms: number; }

/** `pid` = athlete of the person, '' when nobody */
export function feelOf(e: MatchEvent, me: { side: Side; pid: string }): Feel | null {
  switch (e.type) {
    case 'goal': return e.side === me.side ? { strength: 0.9, ms: 340 } : { strength: 0.35, ms: 180 };
    case 'save': return e.side === me.side || e.other === me.pid ? { strength: 0.6, ms: 150 } : null;
    case 'frame': return e.side === undefined || e.side === me.side ? { strength: 0.55, ms: 120 } : null;
    case 'foul': return e.other === me.pid ? { strength: 0.8, ms: 170 } : e.pid === me.pid ? { strength: 0.45, ms: 110 } : null;
    case 'block': case 'steal': return e.pid === me.pid || e.other === me.pid ? { strength: 0.5, ms: 110 } : null;
    case 'twoMin': case 'red': return e.pid === me.pid ? { strength: 0.7, ms: 260 } : null;
    case 'buzzer': return { strength: 0.4, ms: 420 };
    default: return null;
  }
}
