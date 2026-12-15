import { thumbnailTimeFor } from './thumbnail-time.util';

describe('thumbnailTimeFor', () => {
  it('should pick the frame at 10% of the duration', () => {
    expect(thumbnailTimeFor(3)).toBe(0.3);
    expect(thumbnailTimeFor(600)).toBe(60);
  });

  it('should round to milliseconds', () => {
    expect(thumbnailTimeFor(12.3456)).toBe(1.235);
  });

  it('should use the first frame for videos shorter than one second', () => {
    expect(thumbnailTimeFor(0.5)).toBe(0);
  });

  it('should seek once the video reaches one second', () => {
    expect(thumbnailTimeFor(1)).toBe(0.1);
  });
});
