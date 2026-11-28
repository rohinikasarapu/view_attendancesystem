import { computeOffset, isValidNow, nextFetchDelay, retryDelay, secondsLeft, toLocal } from '../src/qrTiming';

describe('qrTiming', () => {
  test('offset assumes the server stamped the response mid-flight', () => {
    // request sent at 1000, answered at 1200 (device clock); server clock said 5100
    expect(computeOffset(5100, 1000, 1200)).toBe(4000);
    expect(toLocal(10000, 4000)).toBe(6000);
  });

  test('next fetch is scheduled just after the window ends', () => {
    expect(nextFetchDelay(6000, 1000)).toBe(5030);
  });

  test('never schedules a tight loop even if the clock estimate is early', () => {
    expect(nextFetchDelay(6000, 6000)).toBe(250);
    expect(nextFetchDelay(6000, 9000)).toBe(250);
  });

  test('retry backoff grows then caps at 3 seconds', () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([500, 1000, 2000, 3000, 3000, 3000]);
  });

  test('a code is only valid until its window ends', () => {
    expect(isValidNow(5000, 4999)).toBe(true);
    expect(isValidNow(5000, 5000)).toBe(false);
    expect(secondsLeft(5000, 6000)).toBe(0);
    expect(secondsLeft(7500, 5000)).toBe(2.5);
  });

  test('rotation: consecutive 5 s windows request tokens 5 s apart', () => {
    const W = 5000;
    let local = 100000;
    const fetchTimes: number[] = [];
    let windowEnd = local + W; // first window
    for (let i = 0; i < 4; i++) {
      const at = local + nextFetchDelay(windowEnd, local);
      fetchTimes.push(at);
      local = at;
      windowEnd += W;
    }
    const gaps = fetchTimes.slice(1).map((t, i) => t - fetchTimes[i]);
    gaps.forEach(g => expect(Math.abs(g - W)).toBeLessThanOrEqual(1));
  });
});
