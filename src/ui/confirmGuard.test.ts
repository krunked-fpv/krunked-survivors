import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONFIRM_WINDOW_MS, ConfirmGuard } from './confirmGuard.ts';

function rig() {
  const seen: (string | null)[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextId = 1;
  const guard = new ConfirmGuard((armed) => seen.push(armed), {
    setTimeout: (fn, ms) => {
      timers.set(nextId, { fn, ms });
      return nextId++;
    },
    clearTimeout: (id) => void timers.delete(id),
  });
  const expire = (): void => {
    for (const [id, timer] of [...timers]) {
      timers.delete(id);
      timer.fn();
    }
  };
  return { guard, seen, timers, expire };
}

describe('two-tap confirm guard', () => {
  it('arms on the first tap and confirms on the second', () => {
    const { guard, seen } = rig();
    assert.equal(guard.press('restart'), false);
    assert.equal(guard.press('restart'), true);
    assert.deepEqual(seen, ['restart', null]);
  });

  it('needs two fresh taps again after a confirm', () => {
    const { guard } = rig();
    guard.press('restart');
    guard.press('restart');
    assert.equal(guard.press('restart'), false);
  });

  it('forgets the first tap after three seconds', () => {
    const { guard, seen, timers, expire } = rig();
    guard.press('quit');
    assert.deepEqual([...timers.values()].map((t) => t.ms), [CONFIRM_WINDOW_MS]);
    assert.equal(CONFIRM_WINDOW_MS, 3000);
    expire();
    assert.deepEqual(seen, ['quit', null]);
    assert.equal(guard.press('quit'), false);
  });

  it('never lets a tap on one action confirm the other', () => {
    const { guard, seen } = rig();
    assert.equal(guard.press('restart'), false);
    assert.equal(guard.press('quit'), false);
    assert.equal(guard.press('restart'), false);
    assert.deepEqual(seen, ['restart', 'quit', 'restart']);
  });

  it('disarms when focus leaves, and a stale timer cannot disarm a later tap', () => {
    const { guard, seen, timers } = rig();
    guard.press('quit');
    guard.disarm();
    guard.disarm();
    assert.deepEqual(seen, ['quit', null], 'disarming an idle guard stays quiet');
    assert.equal(timers.size, 0);
    assert.equal(guard.press('quit'), false);
  });
});
