/** What `step` costs, in milliseconds of this thread's processor time: unlike the clock, the same on a machine that is busy with other things. */
export function cpuTime(step: () => unknown): number {
  const before = process.threadCpuUsage();
  step();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1000;
}
