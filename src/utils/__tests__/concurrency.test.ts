import { forEachWithConcurrency } from '@/utils/concurrency';

describe('forEachWithConcurrency', () => {
    it('processes every item without exceeding the limit', async () => {
        let inFlight = 0;
        let peak = 0;
        const seen: number[] = [];

        await forEachWithConcurrency(
            Array.from({ length: 20 }, (_, i) => i),
            4,
            async (n) => {
                inFlight++;
                peak = Math.max(peak, inFlight);
                await new Promise((r) => setTimeout(r, 1));
                seen.push(n);
                inFlight--;
            },
        );

        expect(peak).toBe(4);
        expect(seen.sort((a, b) => a - b)).toEqual(
            Array.from({ length: 20 }, (_, i) => i),
        );
    });

    it('resolves immediately for an empty list', async () => {
        const fn = jest.fn();
        await forEachWithConcurrency([], 4, fn);
        expect(fn).not.toHaveBeenCalled();
    });
});
