// One deadline timer. Callback identity includes the screen's account/session scope.
type Poll = () => Promise<unknown>;
type Job = { due: number; interval: number; users: number };
const jobs = new Map<Poll, Job>();
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  clearTimeout(timer);
  let next = Infinity;
  for (const job of jobs.values()) next = Math.min(next, job.due);
  if (Number.isFinite(next)) timer = setTimeout(tick, Math.max(0, next - Date.now()));
}

function tick() {
  const now = Date.now();
  for (const [run, job] of jobs) {
    if (job.due > now) continue;
    job.due = Infinity;
    // Screens surface their own errors. A failed tick must not stop the scheduler.
    void Promise.resolve().then(() => jobs.get(run) === job ? run() : undefined).catch(() => undefined).finally(() => {
      if (jobs.get(run) !== job) return;
      job.due = Date.now() + job.interval;
      schedule();
    });
  }
  schedule();
}

export function poll(run: Poll, interval: number, immediate = true) {
  const job = jobs.get(run) ?? { due: Date.now() + (immediate ? 0 : interval), interval, users: 0 };
  job.users++;
  jobs.set(run, job);
  schedule();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--job.users === 0) jobs.delete(run);
    schedule();
  };
}
