export function touchInset(size: number) {
  return Math.max(0, (44 - size) / 2);
}

export function resistedDrag(distance: number, limit = 96) {
  const extra = Math.max(0, distance - limit);
  return Math.min(limit, Math.max(0, distance)) + extra / (1 + extra / limit);
}
