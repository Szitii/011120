export type FavoriteDeliveryStatus = "sending" | "failed" | "sent";

export function favoriteDeliveryIndicator(status?: FavoriteDeliveryStatus) {
  return {
    loader: status === "sending" || status === "sent",
    fadedImage: status === "sending",
    retry: status === "failed",
  };
}
