import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  FAKE_MP3_FRAME,
  generateMp4Fixture,
  NOT_A_VIDEO,
} from '../test/video-fixture';
import { InvalidMediaError } from './invalid-media.error';
import { MediaProbeService } from './media-probe.service';

const execFileAsync = promisify(execFile);
const URL_TTL_SECONDS = 300;

async function imageWidth(image: Buffer): Promise<number> {
  const file = join(tmpdir(), `frame-${randomUUID()}.jpg`);
  try {
    await writeFile(file, image);
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      file,
    ]);
    return (JSON.parse(stdout) as { streams: { width: number }[] }).streams[0]
      .width;
  } finally {
    await rm(file, { force: true });
  }
}

describe('MediaProbeService (integration)', () => {
  let module: TestingModule;
  let probeService: MediaProbeService;
  let storage: StorageService;
  const createdKeys: string[] = [];

  const storeAndSign = async (content: Buffer): Promise<string> => {
    const key = `test/${randomUUID()}/source`;
    createdKeys.push(key);
    await storage.putObject(key, content, 'video/mp4');
    return storage.presignInternalGet(key, URL_TTL_SECONDS);
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
      providers: [MediaProbeService],
    }).compile();
    probeService = module.get(MediaProbeService);
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await storage.deleteObjects(createdKeys);
    await module.close();
  });

  it('should extract duration and technical metadata through a presigned URL', async () => {
    const url = await storeAndSign(await generateMp4Fixture());

    const result = await probeService.probe(url);

    expect(result.durationSeconds).toBeCloseTo(3, 1);
    expect(result.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: 25,
    });
    expect(result.metadata.format_name).toContain('mp4');
    expect(result.metadata.size_bytes).toBeGreaterThan(0);
    expect(result.metadata.bit_rate).toBeGreaterThan(0);
  });

  it('should reject an object that is not a video as invalid media', async () => {
    const url = await storeAndSign(NOT_A_VIDEO);

    await expect(probeService.probe(url)).rejects.toThrow(InvalidMediaError);
  });

  it('should reject content that ffprobe mistakes for another format but cannot read', async () => {
    const url = await storeAndSign(FAKE_MP3_FRAME);

    await expect(probeService.probe(url)).rejects.toThrow(InvalidMediaError);
  });

  it('should treat storage failures as transient, not as invalid media', async () => {
    const url = await storage.presignInternalGet(
      `test/${randomUUID()}/missing`,
      URL_TTL_SECONDS,
    );

    const error: unknown = await probeService.probe(url).catch((e) => e);

    expect(error).not.toBeInstanceOf(InvalidMediaError);
    expect(String(error)).toMatch(/Command failed: ffprobe/);
  });

  it('should keep the object path but drop the presigned query string from invalid media errors', async () => {
    const url = await storeAndSign(NOT_A_VIDEO);

    const error: unknown = await probeService.probe(url).catch((e) => e);

    expect(error).toBeInstanceOf(InvalidMediaError);
    const { message, stack } = error as InvalidMediaError;
    expect(message).toContain(url.split('?')[0]);
    expect(message).not.toContain('X-Amz-Signature');
    expect(stack).not.toContain('X-Amz-Signature');
  });

  it('should drop the presigned query string from transient failures', async () => {
    const url = await storage.presignInternalGet(
      `test/${randomUUID()}/missing`,
      URL_TTL_SECONDS,
    );

    const error: unknown = await probeService
      .extractFrame(url, 0)
      .catch((e) => e);

    expect(error).not.toBeInstanceOf(InvalidMediaError);
    const { message, stack } = error as Error;
    expect(message).toMatch(/Command failed: ffmpeg/);
    expect(message).toContain(url.split('?')[0]);
    expect(message).not.toContain('X-Amz-Signature');
    expect(stack).not.toContain('X-Amz-Signature');
  });

  it('should extract a JPEG frame scaled down to at most 1280 px wide', async () => {
    const url = await storeAndSign(
      await generateMp4Fixture({
        durationSeconds: 1,
        width: 1920,
        height: 1080,
      }),
    );

    const frame = await probeService.extractFrame(url, 0.1);

    expect(frame.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    await expect(imageWidth(frame)).resolves.toBe(1280);
  });

  it('should keep the original width when the video is smaller than the limit', async () => {
    const url = await storeAndSign(await generateMp4Fixture());

    const frame = await probeService.extractFrame(url, 0.3);

    await expect(imageWidth(frame)).resolves.toBe(320);
  });
});
