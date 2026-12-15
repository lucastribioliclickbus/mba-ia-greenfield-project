import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { buildVideo, createChannel } from '../test/video-test-data';
import { User } from '../users/entities/user.entity';
import { Video, type VideoMetadata } from './entities/video.entity';
import * as slugUtil from './video-slug.util';
import { VideoFailureReason, VideoStatus } from './video-status.enum';
import { VideosRepository, type NewVideoDraft } from './videos.repository';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

const METADATA: VideoMetadata = {
  format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
  size_bytes: 2048,
  bit_rate: 400000,
  width: 320,
  height: 240,
  video_codec: 'h264',
  audio_codec: 'aac',
  frame_rate: 25,
};

describe('VideosRepository (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videosRepository: VideosRepository;
  let rawRepository: Repository<Video>;
  let channel: Channel;

  const newDraft = (): NewVideoDraft => {
    const id = randomUUID();
    return {
      id,
      channel_id: channel.id,
      title: 'My video',
      original_file_name: 'my-video.mp4',
      mime_type: 'video/mp4',
      file_size_bytes: 2048,
      source_key: `videos/${id}/source`,
      upload_id: 'upload-1',
    };
  };

  const insertWithStatus = async (status: VideoStatus): Promise<Video> =>
    rawRepository.save(buildVideo(channel.id, { status }));

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot(
          createTestDataSource(ALL_ENTITIES, { synchronize: false }).options,
        ),
        TypeOrmModule.forFeature([Video]),
      ],
      providers: [VideosRepository],
    }).compile();
    dataSource = module.get(DataSource);
    videosRepository = module.get(VideosRepository);
    rawRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await cleanAllTables(dataSource);
    channel = await createChannel(dataSource);
  });

  describe('createDraft', () => {
    it('should persist a draft with a generated slug', async () => {
      const draft = newDraft();

      const saved = await videosRepository.createDraft(draft);

      expect(saved.id).toBe(draft.id);
      expect(saved.status).toBe(VideoStatus.DRAFT);
      expect(saved.slug).toMatch(slugUtil.VIDEO_SLUG_PATTERN);
    });

    it('should retry with another slug when the generated one already exists', async () => {
      const existing = await rawRepository.save(
        buildVideo(channel.id, { slug: 'takenSlug00' }),
      );
      jest
        .spyOn(slugUtil, 'generateVideoSlug')
        .mockReturnValueOnce(existing.slug)
        .mockReturnValueOnce('freshSlug00');

      const saved = await videosRepository.createDraft(newDraft());

      expect(saved.slug).toBe('freshSlug00');
      await expect(rawRepository.count()).resolves.toBe(2);
    });

    it('should give up after three slug collisions', async () => {
      const existing = await rawRepository.save(
        buildVideo(channel.id, { slug: 'takenSlug00' }),
      );
      jest.spyOn(slugUtil, 'generateVideoSlug').mockReturnValue(existing.slug);

      await expect(videosRepository.createDraft(newDraft())).rejects.toThrow(
        /duplicate key value violates unique constraint/,
      );
    });
  });

  describe('findBySlugAndChannel', () => {
    it('should return the video only for its own channel', async () => {
      const video = await insertWithStatus(VideoStatus.DRAFT);
      const otherChannel = await createChannel(dataSource);

      await expect(
        videosRepository.findBySlugAndChannel(video.slug, channel.id),
      ).resolves.toMatchObject({ id: video.id });
      await expect(
        videosRepository.findBySlugAndChannel(video.slug, otherChannel.id),
      ).resolves.toBeNull();
    });
  });

  describe('markProcessing', () => {
    it('should move a draft to processing and clear the upload id', async () => {
      const video = await insertWithStatus(VideoStatus.DRAFT);

      await expect(videosRepository.markProcessing(video.id)).resolves.toBe(
        true,
      );

      const found = await rawRepository.findOneByOrFail({ id: video.id });
      expect(found.status).toBe(VideoStatus.PROCESSING);
      expect(found.upload_id).toBeNull();
    });

    it('should not touch a video that is not a draft', async () => {
      const video = await insertWithStatus(VideoStatus.READY);

      await expect(videosRepository.markProcessing(video.id)).resolves.toBe(
        false,
      );

      const found = await rawRepository.findOneByOrFail({ id: video.id });
      expect(found.status).toBe(VideoStatus.READY);
      expect(found.upload_id).toBe('upload-id');
    });

    it('should let exactly one of two concurrent calls win', async () => {
      const video = await insertWithStatus(VideoStatus.DRAFT);

      const results = await Promise.all([
        videosRepository.markProcessing(video.id),
        videosRepository.markProcessing(video.id),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
    });
  });

  describe('markReady', () => {
    it('should store processing results on a processing video', async () => {
      const video = await insertWithStatus(VideoStatus.PROCESSING);

      await expect(
        videosRepository.markReady(video.id, {
          durationSeconds: 3.04,
          metadata: METADATA,
          thumbnailKey: `videos/${video.id}/thumbnail.jpg`,
        }),
      ).resolves.toBe(true);

      const found = await rawRepository.findOneByOrFail({ id: video.id });
      expect(found.status).toBe(VideoStatus.READY);
      expect(found.duration_seconds).toBe(3.04);
      expect(found.metadata).toEqual(METADATA);
      expect(found.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
      expect(found.processed_at).toBeInstanceOf(Date);
    });

    it('should not touch a video that is not processing', async () => {
      const video = await insertWithStatus(VideoStatus.DRAFT);

      await expect(
        videosRepository.markReady(video.id, {
          durationSeconds: 1,
          metadata: METADATA,
          thumbnailKey: 'x',
        }),
      ).resolves.toBe(false);

      const found = await rawRepository.findOneByOrFail({ id: video.id });
      expect(found.status).toBe(VideoStatus.DRAFT);
      expect(found.processed_at).toBeNull();
    });
  });

  describe('markFailed', () => {
    it('should record the failure reason on a processing video', async () => {
      const video = await insertWithStatus(VideoStatus.PROCESSING);

      await expect(
        videosRepository.markFailed(video.id, VideoFailureReason.INVALID_MEDIA),
      ).resolves.toBe(true);

      const found = await rawRepository.findOneByOrFail({ id: video.id });
      expect(found.status).toBe(VideoStatus.FAILED);
      expect(found.failure_reason).toBe(VideoFailureReason.INVALID_MEDIA);
      expect(found.processed_at).toBeInstanceOf(Date);
    });

    it('should not fail a video that already finished', async () => {
      const video = await insertWithStatus(VideoStatus.READY);

      await expect(
        videosRepository.markFailed(
          video.id,
          VideoFailureReason.PROCESSING_FAILED,
        ),
      ).resolves.toBe(false);
    });
  });

  describe('delete', () => {
    it('should remove the video row', async () => {
      const video = await insertWithStatus(VideoStatus.DRAFT);

      await videosRepository.delete(video.id);

      await expect(videosRepository.findById(video.id)).resolves.toBeNull();
    });
  });
});
