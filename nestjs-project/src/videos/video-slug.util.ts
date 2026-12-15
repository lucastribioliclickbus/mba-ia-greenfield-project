import { randomBytes } from 'node:crypto';

const SLUG_RANDOM_BYTES = 8;

export const VIDEO_SLUG_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function generateVideoSlug(): string {
  return randomBytes(SLUG_RANDOM_BYTES).toString('base64url');
}
