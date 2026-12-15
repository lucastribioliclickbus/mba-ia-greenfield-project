import { Test } from '@nestjs/testing';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import type { Video, VideoMetadata } from '../videos/entities/video.entity';
import { VideoFailureReason, VideoStatus } from '../videos/video-status.enum';
import { VideosRepository } from '../videos/videos.repository';
import { InvalidMediaError } from './invalid-media.error';
import { MediaProbeService } from './media-probe.service';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';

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
const FRAME = Buffer.from([0xff, 0xd8, 0xff]);

describe('VideoProcessingService', () => {
  let service: VideoProcessingService;
  let videosRepository: {
    findById: jest.Mock;
    markReady: jest.Mock;
    markFailed: jest.Mock;
  };
  let storage: { presignInternalGet: jest.Mock; putObject: jest.Mock };
  let mediaProbe: { probe: jest.Mock; extractFrame: jest.Mock };

  const processingVideo = {
    id: 'video-1',
    status: VideoStatus.PROCESSING,
    source_key: 'videos/video-1/source',
  } as Video;

  beforeEach(async () => {
    videosRepository = {
      findById: jest.fn().mockResolvedValue(processingVideo),
      markReady: jest.fn().mockResolvedValue(true),
      markFailed: jest.fn().mockResolvedValue(true),
    };
    storage = {
      presignInternalGet: jest.fn().mockResolvedValue('http://minio/signed'),
      putObject: jest.fn(),
    };
    mediaProbe = {
      probe: jest
        .fn()
        .mockResolvedValue({ durationSeconds: 20, metadata: METADATA }),
      extractFrame: jest.fn().mockResolvedValue(FRAME),
    };

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: VideosRepository, useValue: videosRepository },
        { provide: StorageService, useValue: storage },
        { provide: MediaProbeService, useValue: mediaProbe },
        {
          provide: videoConfig.KEY,
          useValue: { processingUrlTtlSeconds: 3600 },
        },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
  });

  it('should probe the source, store the thumbnail taken at 10% and mark the video ready', async () => {
    const outcome = await service.process('video-1', { isLast: false });

    expect(outcome).toBe(ProcessingOutcome.READY);
    expect(storage.presignInternalGet).toHaveBeenCalledWith(
      'videos/video-1/source',
      3600,
    );
    expect(mediaProbe.extractFrame).toHaveBeenCalledWith(
      'http://minio/signed',
      2,
    );
    expect(storage.putObject).toHaveBeenCalledWith(
      'videos/video-1/thumbnail.jpg',
      FRAME,
      'image/jpeg',
    );
    expect(videosRepository.markReady).toHaveBeenCalledWith('video-1', {
      durationSeconds: 20,
      metadata: METADATA,
      thumbnailKey: 'videos/video-1/thumbnail.jpg',
    });
  });

  it.each([
    ['missing', null],
    ['already ready', { ...processingVideo, status: VideoStatus.READY }],
  ])('should skip a video that is %s', async (_label, video) => {
    videosRepository.findById.mockResolvedValue(video);

    const outcome = await service.process('video-1', { isLast: false });

    expect(outcome).toBe(ProcessingOutcome.SKIPPED);
    expect(mediaProbe.probe).not.toHaveBeenCalled();
    expect(videosRepository.markReady).not.toHaveBeenCalled();
  });

  it('should fail the video as INVALID_MEDIA and rethrow on invalid media', async () => {
    const invalid = new InvalidMediaError('Invalid data');
    mediaProbe.probe.mockRejectedValue(invalid);

    await expect(service.process('video-1', { isLast: false })).rejects.toBe(
      invalid,
    );

    expect(videosRepository.markFailed).toHaveBeenCalledWith(
      'video-1',
      VideoFailureReason.INVALID_MEDIA,
    );
  });

  it('should keep the video processing on a transient error before the last attempt', async () => {
    const transient = new Error('storage unavailable');
    storage.putObject.mockRejectedValue(transient);

    await expect(service.process('video-1', { isLast: false })).rejects.toBe(
      transient,
    );

    expect(videosRepository.markFailed).not.toHaveBeenCalled();
  });

  it('should fail the video as PROCESSING_FAILED on the last attempt', async () => {
    const transient = new Error('storage unavailable');
    storage.putObject.mockRejectedValue(transient);

    await expect(service.process('video-1', { isLast: true })).rejects.toBe(
      transient,
    );

    expect(videosRepository.markFailed).toHaveBeenCalledWith(
      'video-1',
      VideoFailureReason.PROCESSING_FAILED,
    );
  });
});
