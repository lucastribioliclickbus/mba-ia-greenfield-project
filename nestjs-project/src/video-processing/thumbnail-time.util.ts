const THUMBNAIL_POSITION_RATIO = 0.1;
const MIN_DURATION_FOR_SEEK_SECONDS = 1;

export function thumbnailTimeFor(durationSeconds: number): number {
  if (durationSeconds < MIN_DURATION_FOR_SEEK_SECONDS) {
    return 0;
  }
  return Math.round(durationSeconds * THUMBNAIL_POSITION_RATIO * 1000) / 1000;
}
