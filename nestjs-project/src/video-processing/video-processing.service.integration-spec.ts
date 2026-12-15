import { randomBytes, randomUUID } from 'node:crypto';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { generateMp4Fixture } from '../test/video-fixture';
import { buildVideo, createChannel } from '../test/video-test-data';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VideoFailureReason, VideoStatus } from '../videos/video-status.enum';
import { InvalidMediaError } from './invalid-media.error';
import { VideoProcessingModule } from './video-processing.module';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let service: VideoProcessingService;
  let storage: StorageService;
  let videoRepository: Repository<Video>;
  let channel: Channel;
  let fixture: Buffer;
  const createdKeys: string[] = [];

  const arrangeProcessingVideo = async (content: Buffer): Promise<Video> => {
    const video = await videoRepository.save(
      buildVideo(channel.id, {
        status: VideoStatus.PROCESSING,
        upload_id: null,
        file_size_bytes: content.length,
      }),
    );
    await storage.putObject(video.source_key, content, 'video/mp4');
    createdKeys.push(video.source_key, `videos/${video.id}/thumbnail.jpg`);
    return video;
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
        VideoProcessingModule,
      ],
    }).compile();
    dataSource = module.get(DataSource);
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    videoRepository = dataSource.getRepository(Video);
    fixture = await generateMp4Fixture();
  });

  afterAll(async () => {
    await storage.deleteObjects(createdKeys);
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel(dataSource);
  });

  it('should take a processing video to ready with metadata and a stored thumbnail', async () => {
    const video = await arrangeProcessingVideo(fixture);

    const outcome = await service.process(video.id, { isLast: false });

    expect(outcome).toBe(ProcessingOutcome.READY);
    const stored = await videoRepository.findOneByOrFail({ id: video.id });
    expect(stored.status).toBe(VideoStatus.READY);
    expect(stored.duration_seconds).toBeCloseTo(3, 1);
    expect(stored.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
    });
    expect(stored.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
    expect(stored.processed_at).toBeInstanceOf(Date);

    const thumbnailUrl = await storage.presignInternalGet(
      stored.thumbnail_key!,
      60,
    );
    const thumbnail = await fetch(thumbnailUrl);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
  });

  it('should leave a ready video untouched', async () => {
    const video = await arrangeProcessingVideo(fixture);
    await service.process(video.id, { isLast: false });
    const firstRun = await videoRepository.findOneByOrFail({ id: video.id });

    const outcome = await service.process(video.id, { isLast: false });

    expect(outcome).toBe(ProcessingOutcome.SKIPPED);
    const secondRun = await videoRepository.findOneByOrFail({ id: video.id });
    expect(secondRun.updated_at).toEqual(firstRun.updated_at);
  });

  it('should fail a video whose source is not a video as INVALID_MEDIA', async () => {
    const video = await arrangeProcessingVideo(randomBytes(4096));

    await expect(
      service.process(video.id, { isLast: false }),
    ).rejects.toBeInstanceOf(InvalidMediaError);

    const stored = await videoRepository.findOneByOrFail({ id: video.id });
    expect(stored.status).toBe(VideoStatus.FAILED);
    expect(stored.failure_reason).toBe(VideoFailureReason.INVALID_MEDIA);
  });
});
