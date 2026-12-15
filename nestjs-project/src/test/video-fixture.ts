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
