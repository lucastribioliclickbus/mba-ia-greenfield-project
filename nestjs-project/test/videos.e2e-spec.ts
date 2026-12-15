import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import videoConfig from '../src/config/video.config';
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

describe('Video upload endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let queue: Queue;
  let owner: AuthenticatedUser;
  let fixture: Buffer;

  const api = () => request(app.getHttpServer());
  const auth = (token: string) => `Bearer ${token}`;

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
  });

  describe('POST /videos', () => {
    it('creates-draft-and-multipart-session', async () => {
      const response = await api()
        .post('/videos')
        .set('Authorization', auth(owner.token))
        .send({
          file_name: 'my-trip.mp4',
          file_size: 150000000,
          mime_type: 'video/mp4',
        })
        .expect(201);

      const body = response.body as {
        video: { status: string; slug: string; title: string };
        upload: { part_size: number; part_count: number };
      };
      expect(body.video.status).toBe(VideoStatus.DRAFT);
      expect(body.video.slug).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(body.video.title).toBe('my-trip');
      expect(body.upload.part_size).toBe(videoConfig().uploadPartSizeBytes);
      expect(body.upload.part_count).toBe(
        Math.ceil(150000000 / body.upload.part_size),
      );
    });

    it('rejects-missing-token', async () => {
      await api()
        .post('/videos')
        .send({ file_name: 'a.mp4', file_size: 10, mime_type: 'video/mp4' })
        .expect(401);
    });

    it('rejects-non-video-mime-type', async () => {
      const response = await api()
        .post('/videos')
        .set('Authorization', auth(owner.token))
        .send({ file_name: 'a.png', file_size: 10, mime_type: 'image/png' })
        .expect(400);

      expect(response.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    });

    it('rejects-file-above-size-limit', async () => {
      const response = await api()
        .post('/videos')
        .set('Authorization', auth(owner.token))
        .send({
          file_name: 'huge.mp4',
          file_size: 10737418241,
          mime_type: 'video/mp4',
        })
        .expect(413);

      expect(response.body).toMatchObject({ error: 'VIDEO_TOO_LARGE' });
      await expect(dataSource.getRepository(Video).count()).resolves.toBe(0);
    });
  });

  describe('Upload session (/videos/{slug}/upload/*)', () => {
    let slug: string;

    beforeEach(async () => {
      slug = await startUpload(app, owner.token, fixture);
    });

    it('signs-part-urls-and-lists-uploaded-parts', async () => {
      const urls = await api()
        .post(`/videos/${slug}/upload/part-urls`)
        .set('Authorization', auth(owner.token))
        .send({ part_numbers: [1] })
        .expect(200);
      const { parts, expires_in } = urls.body as {
        parts: { part_number: number; url: string }[];
        expires_in: number;
      };
      expect(parts[0].part_number).toBe(1);
      expect(new URL(parts[0].url).origin).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT ?? '').origin,
      );
      expect(expires_in).toBeGreaterThan(0);

      const upload = await presignedRequest(parts[0].url, {
        method: 'PUT',
        body: fixture,
      });
      expect(upload.status).toBe(200);
      expect(upload.headers.etag).toBeDefined();

      const status = await api()
        .get(`/videos/${slug}/upload`)
        .set('Authorization', auth(owner.token))
        .expect(200);
      expect(status.body).toMatchObject({
        part_count: 1,
        uploaded_parts: [{ part_number: 1, size: fixture.length }],
      });
    });

    it('completes-upload-and-moves-to-processing', async () => {
      await uploadSinglePart(app, owner.token, slug, fixture);

      const response = await api()
        .post(`/videos/${slug}/upload/complete`)
        .set('Authorization', auth(owner.token))
        .expect(200);

      expect(response.body).toMatchObject({
        slug,
        status: VideoStatus.PROCESSING,
      });
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ slug });
      const job = await queue.getJob(video.id);
      expect(job?.data).toEqual({ videoId: video.id });
    });

    it('rejects-complete-with-missing-parts', async () => {
      const response = await api()
        .post(`/videos/${slug}/upload/complete`)
        .set('Authorization', auth(owner.token))
        .expect(409);

      expect(response.body).toMatchObject({ error: 'UPLOAD_INCOMPLETE' });
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ slug });
      expect(video.status).toBe(VideoStatus.DRAFT);
    });

    it('hides-upload-from-other-users', async () => {
      const stranger = await createAuthenticatedUser(app);

      const status = await api()
        .get(`/videos/${slug}/upload`)
        .set('Authorization', auth(stranger.token))
        .expect(404);
      expect(status.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });

      const urls = await api()
        .post(`/videos/${slug}/upload/part-urls`)
        .set('Authorization', auth(stranger.token))
        .send({ part_numbers: [1] })
        .expect(404);
      expect(urls.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    });

    it('cancels-upload-and-removes-draft', async () => {
      await api()
        .delete(`/videos/${slug}/upload`)
        .set('Authorization', auth(owner.token))
        .expect(204);

      const response = await api()
        .get(`/videos/${slug}/upload`)
        .set('Authorization', auth(owner.token))
        .expect(404);
      expect(response.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    });
  });
});
