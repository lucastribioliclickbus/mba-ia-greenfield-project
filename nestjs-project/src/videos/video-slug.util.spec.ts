import { generateVideoSlug, VIDEO_SLUG_PATTERN } from './video-slug.util';

describe('generateVideoSlug', () => {
  it('should return 11 URL-safe base64 characters', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateVideoSlug()).toMatch(VIDEO_SLUG_PATTERN);
    }
  });

  it('should produce distinct slugs across calls', () => {
    const slugs = new Set(Array.from({ length: 1000 }, generateVideoSlug));

    expect(slugs.size).toBe(1000);
  });
});
