// Ionicons outlines measured at 512 em. CoreText coordinates point upward.
// The font metrics place the line centre 191.5 units above the baseline.
const centroids = {
  "paper-plane-outline": { x: 292.2, y: 228.2 },
  "chevron-back": { x: 237, y: 191.5 },
  "chevron-forward": { x: 275, y: 191.5 },
  play: { x: 214.7, y: 191.7 },
};

export function opticalIcon(name: keyof typeof centroids, size: number) {
  const { x, y } = centroids[name];
  return { transform: [{ translateX: (256 - x) * size / 512 }, { translateY: (y - 191.5) * size / 512 }] };
}
