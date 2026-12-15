import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface Mp4FixtureOptions {
  durationSeconds?: number;
  width?: number;
  height?: number;
}

export async function generateMp4Fixture(
  options: Mp4FixtureOptions = {},
): Promise<Buffer> {
  const { durationSeconds = 3, width = 320, height = 240 } = options;
  const output = join(tmpdir(), `fixture-${randomUUID()}.mp4`);
  try {
    await execFileAsync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `testsrc=duration=${durationSeconds}:size=${width}x${height}:rate=25`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${durationSeconds}`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      '-movflags',
      '+faststart',
      '-y',
      output,
    ]);
    return await readFile(output);
  } finally {
    await rm(output, { force: true });
  }
}

export const NOT_A_VIDEO = Buffer.from(
  'this is not a video file. '.repeat(200),
);

export const FAKE_MP3_FRAME = Buffer.concat([
  Buffer.from([0xff, 0xfb, 0x90, 0x64]),
  Buffer.from('x'.repeat(4092)),
]);
