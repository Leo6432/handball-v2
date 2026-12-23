import { describe, expect, it } from 'vitest';
import { earn, euros, finalReward, refereePrice, rewardOf, wallet } from '../../src/ui/lib/wallet';
import type { MatchEvent } from '../../src/shared/types';

const e = (type: string, side: number, data?: unknown) => ({ type, side, data } as unknown as MatchEvent);

describe('money of the game', () => {
  it('starts with enough for one referee, never goes below zero', () => {
    expect(wallet.value).toBe(refereePrice(0));
    earn(-9999); expect(wallet.value).toBe(0);
    earn(1250); expect(euros(wallet.value).replace(/\s/g, ' ')).toBe('1 250 €');
    expect(refereePrice(2)).toBeGreaterThan(refereePrice(1));
  });
  it('is won with goals, saves and matches of the own team, not with the bomb', () => {
    expect(rewardOf(e('goal', 0), [0])).toBe(100);
    expect(rewardOf(e('goal', 1), [0])).toBe(0);
    expect(rewardOf(e('goal', 0, { bomb: true }), [0])).toBe(0);
    expect(rewardOf(e('save', 0), [0])).toBe(50);
    expect([finalReward(0, [0]), finalReward(-1, [0]), finalReward(1, [0]), finalReward(0, [])]).toEqual([500, 200, 100, 0]);
  });
});
