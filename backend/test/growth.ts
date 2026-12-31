/** The milliseconds a step works: the time this thread was given, not the time that went by, so it hardly matters what else the machine is busy with. */
export function worked(step: () => unknown): number {
  const began = process.threadCpuUsage();
  step();
  const { user, system } = process.threadCpuUsage(began);
  return (user + system) / 1000;
}

/**
 * How many times longer a step works on twice the input: about 2 when it reads its input once, about 4 when it goes over
 * it again and again. Measured against itself, so a slow machine (or one that counts coverage) says the same as a fast
 * one; each size is the best of three, taken in turns. A machine shared with others can spoil all three, so an answer
 * that looks bad is measured up to nine rounds more: what is really slow stays slow. 0 for a step too short to tell.
 */
export function growth(step: (size: number) => unknown, size: number): number {
  const best = [Infinity, Infinity];
  for (let round = 0; round < 3 || (round < 12 && best[1]! / best[0]! > 2.5); round += 1) {
    for (const n of [0, 1]) best[n] = Math.min(best[n]!, worked(() => step(size * (n + 1))));
  }
  return best[1]! < 25 ? 0 : best[1]! / best[0]!;
}
