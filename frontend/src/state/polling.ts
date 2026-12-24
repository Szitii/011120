// One deadline timer. Callback identity includes the screen's account/session scope.
// A handled failure returns false. Manual actions bypass the timer entirely.
const MAX_RETRY_MS = 60_000;
type Poll = () => Promise<unknown>;
type Job = { due: number; interval: number; failures: number; users: number; ran: boolean };
const jobs = new Map<Poll, Job>();
let timer: ReturnType<typeof setTimeout> | undefined;
let heldUntil = 0;

// The first read of a screen the Owner just opened is not background work.
const dueAt = (job: Job) => job.ran ? Math.max(job.due, heldUntil) : job.due;

/** The server asked for fewer requests: no repeated read starts before `ms` have passed. */
export function holdPolling(ms: number) {
  heldUntil = Math.max(heldUntil, Date.now() + ms);
  schedule();
}

function schedule() {
  clearTimeout(timer);
  let next = Infinity;
  for (const job of jobs.values()) next = Math.min(next, dueAt(job));
  if (Number.isFinite(next)) timer = setTimeout(tick, Math.max(0, next - Date.now()));
}

function tick() {
  const now = Date.now();
  for (const [run, job] of jobs) {
    if (dueAt(job) > now) continue;
    job.due = Infinity;
    job.ran = true;
    // Screens surface their own errors. A failed tick must not stop the scheduler.
    void Promise.resolve().then(() => jobs.get(run) === job ? run() : undefined).catch(() => false).then(result => {
      if (jobs.get(run) !== job) return;
      job.failures = result === false ? Math.min(6, job.failures + 1) : 0;
      const delay = Math.min(job.interval * 2 ** job.failures, Math.max(job.interval, MAX_RETRY_MS));
      job.due = Date.now() + delay;
      schedule();
    });
  }
  schedule();
}

export function poll(run: Poll, interval: number, immediate = true) {
  const job = jobs.get(run) ?? { due: Date.now() + (immediate ? 0 : interval), interval, failures: 0, users: 0, ran: !immediate };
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
