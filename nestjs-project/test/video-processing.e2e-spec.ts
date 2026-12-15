import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { presignedRequest } from '../src/test/presigned-request';
import { generateMp4Fixture, NOT_A_VIDEO } from '../src/test/video-fixture';
import { Video } from '../src/videos/entities/video.entity';
import {
  VideoFailureReason,
  VideoStatus,
} from '../src/videos/video-status.enum';
import {
  clearThrottler,
  createAuthenticatedUser,
  createE2eApp,
  resetVideoData,
  startUpload,
  uploadSinglePart,
  type AuthenticatedUser,
} from './support/videos-e2e';
import { waitFor } from './support/wait-for';

const PROCESSING_TIMEOUT_MS = 60_000;

describe('Video processing pipeline through the Compose video-worker (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let owner: AuthenticatedUser;

  const api = () => request(app.getHttpServer());
  const auth = () => `Bearer ${owner.token}`;

  const uploadAndComplete = async (content: Buffer): Promise<string> => {
    const slug = await startUpload(app, owner.token, content);
    await uploadSinglePart(app, owner.token, slug, content);
    await api()
      .post(`/videos/${slug}/upload/complete`)
      .set('Authorization', auth())
      .expect(200);
    return slug;
  };

  const waitForFinalStatus = (slug: string): Promise<Video> =>
    waitFor(
      async () => {
        const video = await dataSource
          .getRepository(Video)
          .findOneByOrFail({ slug });
        return video.status === VideoStatus.PROCESSING ? null : video;
      },
      { timeoutMs: PROCESSING_TIMEOUT_MS, intervalMs: 250 },
    );

  beforeAll(async () => {
    app = await createE2eApp();
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await resetVideoData(app);
    await app.close();
  });

  beforeEach(async () => {
    await resetVideoData(app);
    clearThrottler(app);
    owner = await createAuthenticatedUser(app);
  });

  it(
    'processes an uploaded video to ready and streams it with range requests',
    async () => {
      const slug = await uploadAndComplete(await generateMp4Fixture());

      const processed = await waitForFinalStatus(slug);

      expect(processed.status).toBe(VideoStatus.READY);
      const details = await api()
        .get(`/videos/${slug}`)
        .set('Authorization', auth())
        .expect(200);
      expect(details.body).toMatchObject({
        status: VideoStatus.READY,
        failure_reason: null,
        metadata: { width: 320, height: 240, video_codec: 'h264' },
      });
      expect(
        (details.body as { duration_seconds: number }).duration_seconds,
      ).toBeCloseTo(3, 1);

      const stream = await api()
        .get(`/videos/${slug}/stream`)
        .set('Authorization', auth())
        .expect(302);
      const media = await presignedRequest(stream.headers.location, {
        headers: { range: 'bytes=0-1023' },
      });
      expect(media.status).toBe(206);
      expect(media.headers['content-range']).toMatch(/^bytes 0-1023\//);

      const thumbnail = await api()
        .get(`/videos/${slug}/thumbnail`)
        .set('Authorization', auth())
        .expect(302);
      const image = await presignedRequest(thumbnail.headers.location);
      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/jpeg');
      expect(image.body.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    },
    PROCESSING_TIMEOUT_MS + 30_000,
  );

  it(
    'marks a file that is not a video as failed with INVALID_MEDIA',
    async () => {
      const slug = await uploadAndComplete(NOT_A_VIDEO);

      const processed = await waitForFinalStatus(slug);

      expect(processed.status).toBe(VideoStatus.FAILED);
      const details = await api()
        .get(`/videos/${slug}`)
        .set('Authorization', auth())
        .expect(200);
      expect(details.body).toMatchObject({
        status: VideoStatus.FAILED,
        failure_reason: VideoFailureReason.INVALID_MEDIA,
      });
    },
    PROCESSING_TIMEOUT_MS + 30_000,
  );
});
