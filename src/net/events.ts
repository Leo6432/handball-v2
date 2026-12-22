/** Events after a pause of the picture (hidden tab, lost connection): what still matters, what belongs to the past. */
import type { EventType, MatchEvent } from '../shared/types';

/** the player must know them even late; the rest is a sound or an effect of the instant */
const LASTING = new Set<EventType>(['goal', 'yellow', 'twoMin', 'red', 'back', 'timeout', 'sub', 'sevenMetre', 'phase', 'buzzer', 'end']);
/** ticks after which a sound or an effect is useless */
const FRESH = 30;

export const stillMatters = (e: MatchEvent, tick: number) => tick - e.tick <= FRESH || LASTING.has(e.type);
