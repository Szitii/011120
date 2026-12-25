export function needsAppUpdate(current?: string, minimum?: string): boolean {
  if (!current || !minimum || !/^\d+(\.\d+)*$/.test(current) || !/^\d+(\.\d+)*$/.test(minimum)) return false;
  const installed = current.split(".").map(Number);
  const supported = minimum.split(".").map(Number);
  for (let index = 0; index < Math.max(installed.length, supported.length); index++) {
    const difference = (installed[index] ?? 0) - (supported[index] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

/** Whether the server (`version` of GET /v0/features) knows what came with `minimum`. While that is not known it counts as an older one, which refuses a new field or, worse, ignores it. */
export function serverAtLeast(version: string | undefined, minimum: string): boolean {
  return !!version && /^\d+(\.\d+)*$/.test(version) && !needsAppUpdate(version, minimum);
}
