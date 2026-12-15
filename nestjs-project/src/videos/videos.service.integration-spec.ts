import { randomBytes, randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import {
  UploadIncompleteException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { presignedRequest } from '../test/presigned-request';
import { buildVideo, createChannel } from '../test/video-test-data';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VideoStatus } from './video-status.enum';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: VideosService;
  let storage: StorageService;
  let queue: Queue;
  let videoRepository: Repository<Video>;
  let channel: Channel;
  const createdKeys: string[] = [];

  const startUpload = async (content: Buffer) => {
    const session = await service.createUpload(channel.user_id, {
      file_name: 'clip.mp4',
      file_size: content.length,
      mime_type: 'video/mp4',
    });
    const video = await videoRepository.findOneByOrFail({
      slug: session.video.slug,
    });
    createdKeys.push(video.source_key);
    return { session, video };
  };

  const uploadOnlyPart = async (slug: string, content: Buffer) => {
    const { parts } = await service.requestPartUrls(channel.user_id, slug, [1]);
    return presignedRequest(parts[0].url, { method: 'PUT', body: content });
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(
          createTestDataSource(ALL_ENTITIES, { synchronize: false }).options,
        ),
        BullModule.forRoot({
          connection: {
            host: process.env.REDIS_HOST ?? 'redis',
            port: Number(process.env.REDIS_PORT ?? 6379),
          },
          prefix: `test-${randomUUID()}`,
        }),
        VideosModule,
      ],
    }).compile();
    dataSource = module.get(DataSource);
    service = module.get(VideosService);
    storage = module.get(StorageService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await storage.deleteObjects(createdKeys);
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel(dataSource);
  });

  it('should pre-register a draft and open a multipart upload in storage', async () => {
    const { session, video } = await startUpload(randomBytes(2048));

    expect(session.video.title).toBe('clip');
    expect(session.upload.part_count).toBe(1);
    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.channel_id).toBe(channel.id);
    await expect(
      storage.listUploadedParts(video.source_key, video.upload_id!),
    ).resolves.toEqual([]);
  });

  it('should complete an uploaded video, store the object and enqueue processing', async () => {
    const content = randomBytes(2048);
    const { video } = await startUpload(content);
    await uploadOnlyPart(video.slug, content);

    const result = await service.completeUpload(channel.user_id, video.slug);

    expect(result.status).toBe(VideoStatus.PROCESSING);
    const stored = await videoRepository.findOneByOrFail({ id: video.id });
    expect(stored.upload_id).toBeNull();
    const objectUrl = await storage.presignInternalGet(video.source_key, 60);
    const object = await fetch(objectUrl);
    expect(Buffer.from(await object.arrayBuffer())).toEqual(content);
    const job = await queue.getJob(video.id);
    expect(job?.data).toEqual({ videoId: video.id });
  });

  it('should keep the video as draft when a part is missing', async () => {
    const { video } = await startUpload(randomBytes(2048));

    await expect(
      service.completeUpload(channel.user_id, video.slug),
    ).rejects.toThrow(UploadIncompleteException);

    const stored = await videoRepository.findOneByOrFail({ id: video.id });
    expect(stored.status).toBe(VideoStatus.DRAFT);
  });

  it('should not create a second job when complete is called again', async () => {
    const content = randomBytes(2048);
    const { video } = await startUpload(content);
    await uploadOnlyPart(video.slug, content);
    await service.completeUpload(channel.user_id, video.slug);

    const again = await service.completeUpload(channel.user_id, video.slug);

    expect(again.status).toBe(VideoStatus.PROCESSING);
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.filter((job) => job.id === video.id)).toHaveLength(1);
  });

  it('should abort the upload and remove the draft', async () => {
    const content = randomBytes(2048);
    const { video } = await startUpload(content);
    await uploadOnlyPart(video.slug, content);

    await service.abortUpload(channel.user_id, video.slug);

    await expect(videoRepository.existsBy({ id: video.id })).resolves.toBe(
      false,
    );
    await expect(
      storage.listUploadedParts(video.source_key, video.upload_id!),
    ).rejects.toMatchObject({ name: 'NoSuchUpload' });
    await expect(
      service.getUploadStatus(channel.user_id, video.slug),
    ).rejects.toThrow(VideoNotFoundException);
  });

  describe('delivery', () => {
    const content = randomBytes(4096);
    const thumbnail = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);

    const arrangeReadyVideo = async (fileName: string) => {
      const video = await videoRepository.save(
        buildVideo(channel.id, {
          status: VideoStatus.READY,
          upload_id: null,
          original_file_name: fileName,
          file_size_bytes: content.length,
        }),
      );
      const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
      await videoRepository.update(video.id, { thumbnail_key: thumbnailKey });
      await storage.putObject(video.source_key, content, 'video/mp4');
      await storage.putObject(thumbnailKey, thumbnail, 'image/jpeg');
      createdKeys.push(video.source_key, thumbnailKey);
      return video;
    };

    it('should sign a stream URL that the storage answers with 206 for a Range request', async () => {
      const video = await arrangeReadyVideo('clip.mp4');

      const url = await service.getStreamUrl(channel.user_id, video.slug);
      const response = await presignedRequest(url, {
        headers: { range: 'bytes=0-1023' },
      });

      expect(new URL(url).origin).toBe(
        new URL(process.env.S3_PUBLIC_ENDPOINT ?? '').origin,
      );
      expect(response.status).toBe(206);
      expect(response.headers['content-range']).toBe(
        `bytes 0-1023/${content.length}`,
      );
      expect(response.headers['content-type']).toBe('video/mp4');
    });

    it('should sign a download URL served as an attachment with the original name', async () => {
      const video = await arrangeReadyVideo('férias.mp4');

      const url = await service.getDownloadUrl(channel.user_id, video.slug);
      const response = await presignedRequest(url);

      expect(response.status).toBe(200);
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="f_rias.mp4"; filename*=UTF-8''f%C3%A9rias.mp4`,
      );
      expect(response.body).toEqual(content);
    });

    it('should sign a thumbnail URL served as image/jpeg', async () => {
      const video = await arrangeReadyVideo('clip.mp4');

      const url = await service.getThumbnailUrl(channel.user_id, video.slug);
      const response = await presignedRequest(url);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe('image/jpeg');
    });
  });
});
