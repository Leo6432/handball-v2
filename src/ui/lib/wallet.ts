/** Money of the game, kept on this device: won on the court, spent on the referee. It has nothing to do with real money. */
import { signal } from '@preact/signals';
import type { GoalInfo, MatchEvent, Side } from '../../shared/types';
import { NB } from './format';
import { load, save } from './storage';

const GIFT = 500;
const PAY = { goal: 100, save: 50, steal: 20, win: 500, draw: 200, lost: 100 } as const;
/** the referee asks for more each time in the same match */
export const refereePrice = (paid: number) => 500 * (paid + 1);
export const euros = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, NB)}${NB}€`;

const known = load<unknown>('wallet', GIFT);
export const wallet = signal(typeof known === 'number' && Number.isFinite(known) && known >= 0 ? Math.floor(known) : GIFT);

export function earn(n: number): void {
  if (!n) return;
  wallet.value = Math.max(0, wallet.value + n);
  save('wallet', wallet.value);
}

/** what a moment of the match brings to the teams played on this device; a point of the bomb brings nothing */
export function rewardOf(e: MatchEvent, sides: readonly Side[]): number {
  if (e.side === undefined || !sides.includes(e.side as Side)) return 0;
  if (e.type === 'goal') return (e.data as Partial<GoalInfo> | undefined)?.bomb ? 0 : PAY.goal;
  return e.type === 'save' ? PAY.save : e.type === 'steal' ? PAY.steal : 0;
}

export const finalReward = (winner: Side | -1, sides: readonly Side[]) =>
  (!sides.length ? 0 : winner === -1 ? PAY.draw : sides.includes(winner) ? PAY.win : PAY.lost);
