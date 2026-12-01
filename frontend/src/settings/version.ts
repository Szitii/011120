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
