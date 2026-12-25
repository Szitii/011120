/**
 * Where a failure is told: in the page, in passing over it, or both. `listed`: there are posts to look at, and they stay.
 * `asking`: a sheet is open, which tells it itself. `offline`: the banner says why nothing could be read.
 */
export function errorPlaces({ error, failedRead, listed = false, asking = false, offline, hasData }: {
  error: string;
  failedRead: boolean;
  listed?: boolean;
  asking?: boolean;
  offline: boolean;
  hasData: boolean;
}) {
  const shown = error !== "" && !asking;
  return {
    inPage: shown && !listed && !(offline && failedRead && hasData),
    inPassing: shown && (listed || !failedRead),
  };
}
