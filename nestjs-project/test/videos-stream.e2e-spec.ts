import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { presignedRequest } from '../src/test/presigned-request';
import { generateMp4Fixture } from '../src/test/video-fixture';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/video-status.enum';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/videos.constants';
import {
  clearThrottler,
  createAuthenticatedUser,
  createE2eApp,
  resetVideoData,
  startUpload,
  uploadSinglePart,
  type AuthenticatedUser,
} from './support/videos-e2e';

const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

describe('Video read and delivery endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let queue: Queue;
  let owner: AuthenticatedUser;
  let fixture: Buffer;
  let slug: string;

  const api = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;

  const makeReady = async (): Promise<void> => {
    await uploadSinglePart(app, owner.token, slug, fixture);
    await api()
      .post(`/videos/${slug}/upload/complete`)
      .set('Authorization', auth(owner.token))
      .expect(200);
    const video = await dataSource.getRepository(Video).findOneByOrFail({
      slug,
    });
    const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await app
      .get(StorageService)
      .putObject(thumbnailKey, JPEG_SIGNATURE, 'image/jpeg');
    await dataSource.getRepository(Video).update(video.id, {
      status: VideoStatus.READY,
      duration_seconds: 3,
      thumbnail_key: thumbnailKey,
      processed_at: new Date('2026-12-14T12:00:00Z'),
    });
  };

  beforeAll(async () => {
    app = await createE2eApp({ queuePrefix: `test-${randomUUID()}` });
    dataSource = app.get(DataSource);
    queue = app.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    fixture = await generateMp4Fixture();
  });

  afterAll(async () => {
    await resetVideoData(app);
    await queue.obliterate({ force: true });
    await app.close();
  });

  beforeEach(async () => {
    await resetVideoData(app);
    clearThrottler(app);
    owner = await createAuthenticatedUser(app);
    slug = await startUpload(app, owner.token, fixture, 'my-trip.mp4');
  });

  describe('GET /videos/{slug}', () => {
    it('returns-video-with-current-status', async () => {
      const response = await api()
        .get(`/videos/${slug}`)
        .set('Authorization', auth(owner.token))
        .expect(200);

      expect(response.body).toMatchObject({
        slug,
        status: VideoStatus.DRAFT,
        duration_seconds: null,
      });
    });
  });

  describe('Delivery of a ready video', () => {
    beforeEach(async () => {
      await makeReady();
    });

    it('streams-with-range-requests', async () => {
      const redirect = await api()
        .get(`/videos/${slug}/stream`)
        .set('Authorization', auth(owner.token))
        .expect(302);
      const location = redirect.headers.location;
      expect(new URL(location).origin).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT ?? '').origin,
      );

      const media = await presignedRequest(location, {
        headers: { range: 'bytes=0-1023' },
      });

      expect(media.status).toBe(206);
      expect(media.headers['content-range']).toMatch(/^bytes 0-1023\//);
      expect(media.headers['content-type']).toBe('video/mp4');
    });

    it('downloads-as-attachment', async () => {
      const redirect = await api()
        .get(`/videos/${slug}/download`)
        .set('Authorization', auth(owner.token))
        .expect(302);

      const file = await presignedRequest(redirect.headers.location);

      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toMatch(/^attachment/);
      expect(file.headers['content-disposition']).toContain('my-trip.mp4');
    });

    it('serves-thumbnail-jpeg', async () => {
      const redirect = await api()
        .get(`/videos/${slug}/thumbnail`)
        .set('Authorization', auth(owner.token))
        .expect(302);

      const image = await presignedRequest(redirect.headers.location);

      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/jpeg');
    });
  });

  describe('Guards on delivery', () => {
    it('rejects-stream-before-ready', async () => {
      const response = await api()
        .get(`/videos/${slug}/stream`)
        .set('Authorization', auth(owner.token))
        .expect(409);

      expect(response.body).toMatchObject({ error: 'VIDEO_NOT_READY' });
    });

    it('hides-video-from-other-users-and-anonymous', async () => {
      const stranger = await createAuthenticatedUser(app);

      const details = await api()
        .get(`/videos/${slug}`)
        .set('Authorization', auth(stranger.token))
        .expect(404);
      expect(details.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });

      const download = await api()
        .get(`/videos/${slug}/download`)
        .set('Authorization', auth(stranger.token))
        .expect(404);
      expect(download.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });

      await api().get(`/videos/${slug}/stream`).expect(401);
    });
  });
});
