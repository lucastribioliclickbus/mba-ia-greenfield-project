import { Test } from '@nestjs/testing';
import { ChannelsService } from '../channels/channels.service';
import type { Channel } from '../channels/entities/channel.entity';
import {
  InvalidUploadPartException,
  UploadIncompleteException,
  UploadSizeMismatchException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoNotUploadingException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import type { Video } from './entities/video.entity';
import { VideoProcessingQueue } from './video-processing.queue';
import { VideoStatus } from './video-status.enum';
import { VideosRepository } from './videos.repository';
import { VideosService } from './videos.service';

const MiB = 1024 * 1024;
const CONFIG = {
  maxUploadBytes: 100 * MiB,
  uploadPartSizeBytes: 10 * MiB,
  uploadUrlTtlSeconds: 900,
  playbackUrlTtlSeconds: 300,
  processingUrlTtlSeconds: 3600,
};
const CHANNEL = { id: 'channel-1' } as Channel;

function buildVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: 'video-1',
    channel_id: CHANNEL.id,
    slug: 'abcdefghijk',
    title: 'My trip',
    status: VideoStatus.DRAFT,
    original_file_name: 'my-trip.mp4',
    mime_type: 'video/mp4',
    file_size_bytes: 25 * MiB,
    source_key: 'videos/video-1/source',
    upload_id: 'upload-1',
    thumbnail_key: null,
    duration_seconds: null,
    metadata: null,
    failure_reason: null,
    processed_at: null,
    created_at: new Date('2026-12-14T10:00:00Z'),
    updated_at: new Date('2026-12-14T10:00:00Z'),
    ...overrides,
  } as Video;
}

describe('VideosService', () => {
  let service: VideosService;
  let channelsService: { findByUserId: jest.Mock };
  let videosRepository: {
    createDraft: jest.Mock;
    findBySlugAndChannel: jest.Mock;
    findById: jest.Mock;
    markProcessing: jest.Mock;
    delete: jest.Mock;
  };
  let storage: {
    createMultipartUpload: jest.Mock;
    abortMultipartUpload: jest.Mock;
    presignUploadPart: jest.Mock;
    listUploadedParts: jest.Mock;
    completeMultipartUpload: jest.Mock;
    presignPublicGet: jest.Mock;
  };
  let processingQueue: { enqueue: jest.Mock };

  beforeEach(async () => {
    channelsService = { findByUserId: jest.fn().mockResolvedValue(CHANNEL) };
    videosRepository = {
      createDraft: jest.fn(),
      findBySlugAndChannel: jest.fn(),
      findById: jest.fn(),
      markProcessing: jest.fn(),
      delete: jest.fn(),
    };
    storage = {
      createMultipartUpload: jest.fn().mockResolvedValue('upload-1'),
      abortMultipartUpload: jest.fn(),
      presignUploadPart: jest.fn(),
      listUploadedParts: jest.fn(),
      completeMultipartUpload: jest.fn(),
      presignPublicGet: jest.fn().mockResolvedValue('https://storage/signed'),
    };
    processingQueue = { enqueue: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: ChannelsService, useValue: channelsService },
        { provide: VideosRepository, useValue: videosRepository },
        { provide: StorageService, useValue: storage },
        { provide: VideoProcessingQueue, useValue: processingQueue },
        { provide: videoConfig.KEY, useValue: CONFIG },
      ],
    }).compile();

    service = module.get(VideosService);
  });

  describe('createUpload', () => {
    const dto = {
      file_name: 'my-trip.final.mp4',
      file_size: 25 * MiB,
      mime_type: 'video/mp4',
    };

    it('should default the title to the file name without extension and plan the parts', async () => {
      videosRepository.createDraft.mockImplementation((draft: object) =>
        Promise.resolve(buildVideo(draft as Partial<Video>)),
      );

      const result = await service.createUpload('user-1', dto);

      const draft = videosRepository.createDraft.mock.calls[0][0] as {
        id: string;
        title: string;
        source_key: string;
        upload_id: string;
      };
      expect(draft.title).toBe('my-trip.final');
      expect(draft.source_key).toBe(`videos/${draft.id}/source`);
      expect(draft.upload_id).toBe('upload-1');
      expect(storage.createMultipartUpload).toHaveBeenCalledWith(
        draft.source_key,
        'video/mp4',
      );
      expect(result.upload).toEqual({ part_size: 10 * MiB, part_count: 3 });
      expect(result.video.status).toBe(VideoStatus.DRAFT);
    });

    it('should keep the title sent by the client', async () => {
      videosRepository.createDraft.mockImplementation((draft: object) =>
        Promise.resolve(buildVideo(draft as Partial<Video>)),
      );

      await service.createUpload('user-1', { ...dto, title: 'Summer' });

      expect(videosRepository.createDraft).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Summer' }),
      );
    });

    it('should reject files above the configured limit before touching storage', async () => {
      await expect(
        service.createUpload('user-1', { ...dto, file_size: 100 * MiB + 1 }),
      ).rejects.toThrow(VideoTooLargeException);

      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
      expect(videosRepository.createDraft).not.toHaveBeenCalled();
    });

    it('should abort the multipart upload when the draft cannot be saved', async () => {
      const failure = new Error('insert failed');
      videosRepository.createDraft.mockRejectedValue(failure);

      await expect(service.createUpload('user-1', dto)).rejects.toBe(failure);

      const [key, uploadId] = storage.abortMultipartUpload.mock.calls[0] as [
        string,
        string,
      ];
      expect(key).toMatch(/^videos\/[0-9a-f-]{36}\/source$/);
      expect(uploadId).toBe('upload-1');
    });
  });

  describe('requestPartUrls', () => {
    it('should sign one URL per requested part', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());
      storage.presignUploadPart.mockImplementation(
        (_key: string, _uploadId: string, partNumber: number) =>
          Promise.resolve(`https://storage/part-${partNumber}`),
      );

      const result = await service.requestPartUrls(
        'user-1',
        'abcdefghijk',
        [1, 3],
      );

      expect(result).toEqual({
        parts: [
          { part_number: 1, url: 'https://storage/part-1' },
          { part_number: 3, url: 'https://storage/part-3' },
        ],
        expires_in: 900,
      });
      expect(storage.presignUploadPart).toHaveBeenCalledWith(
        'videos/video-1/source',
        'upload-1',
        3,
        900,
      );
    });

    it('should reject part numbers above the part count', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());

      await expect(
        service.requestPartUrls('user-1', 'abcdefghijk', [4]),
      ).rejects.toThrow(InvalidUploadPartException);
    });

    it('should hide videos of other channels', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(null);

      await expect(
        service.requestPartUrls('user-1', 'abcdefghijk', [1]),
      ).rejects.toThrow(VideoNotFoundException);
    });

    it('should refuse videos that are no longer drafts', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await expect(
        service.requestPartUrls('user-1', 'abcdefghijk', [1]),
      ).rejects.toThrow(VideoNotUploadingException);
    });
  });

  describe('getUploadStatus', () => {
    it('should report the plan and the parts already stored', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());
      storage.listUploadedParts.mockResolvedValue([
        { partNumber: 1, size: 10 * MiB, etag: '"a"' },
      ]);

      await expect(
        service.getUploadStatus('user-1', 'abcdefghijk'),
      ).resolves.toEqual({
        part_size: 10 * MiB,
        part_count: 3,
        uploaded_parts: [{ part_number: 1, size: 10 * MiB, etag: '"a"' }],
      });
    });
  });

  describe('completeUpload', () => {
    const allParts = [
      { partNumber: 1, size: 10 * MiB, etag: '"a"' },
      { partNumber: 2, size: 10 * MiB, etag: '"b"' },
      { partNumber: 3, size: 5 * MiB, etag: '"c"' },
    ];

    it('should complete the multipart, move the video to processing and enqueue it', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());
      storage.listUploadedParts.mockResolvedValue(allParts);
      videosRepository.markProcessing.mockResolvedValue(true);
      videosRepository.findById.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      const result = await service.completeUpload('user-1', 'abcdefghijk');

      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/source',
        'upload-1',
        allParts,
      );
      expect(videosRepository.markProcessing).toHaveBeenCalledWith('video-1');
      expect(processingQueue.enqueue).toHaveBeenCalledWith('video-1');
      expect(result.status).toBe(VideoStatus.PROCESSING);
    });

    it('should refuse to complete when a part is missing', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());
      storage.listUploadedParts.mockResolvedValue([allParts[0], allParts[2]]);

      await expect(
        service.completeUpload('user-1', 'abcdefghijk'),
      ).rejects.toThrow(UploadIncompleteException);

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videosRepository.markProcessing).not.toHaveBeenCalled();
    });

    it('should refuse to complete when the stored size differs from the declared size', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());
      storage.listUploadedParts.mockResolvedValue([
        allParts[0],
        allParts[1],
        { ...allParts[2], size: 5 * MiB - 1 },
      ]);

      await expect(
        service.completeUpload('user-1', 'abcdefghijk'),
      ).rejects.toThrow(UploadSizeMismatchException);

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should only re-enqueue when the video is already processing', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      const result = await service.completeUpload('user-1', 'abcdefghijk');

      expect(processingQueue.enqueue).toHaveBeenCalledWith('video-1');
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(result.status).toBe(VideoStatus.PROCESSING);
    });

    it('should not enqueue when another request already moved the video', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());
      storage.listUploadedParts.mockResolvedValue(allParts);
      videosRepository.markProcessing.mockResolvedValue(false);
      videosRepository.findById.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await service.completeUpload('user-1', 'abcdefghijk');

      expect(processingQueue.enqueue).not.toHaveBeenCalled();
    });

    it.each([VideoStatus.READY, VideoStatus.FAILED])(
      'should refuse to complete a %s video',
      async (status) => {
        videosRepository.findBySlugAndChannel.mockResolvedValue(
          buildVideo({ status, upload_id: null }),
        );

        await expect(
          service.completeUpload('user-1', 'abcdefghijk'),
        ).rejects.toThrow(VideoNotUploadingException);
      },
    );
  });

  describe('abortUpload', () => {
    it('should abort the multipart upload and delete the draft', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(buildVideo());

      await service.abortUpload('user-1', 'abcdefghijk');

      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/source',
        'upload-1',
      );
      expect(videosRepository.delete).toHaveBeenCalledWith('video-1');
    });

    it('should refuse to abort a video that is processing', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      await expect(
        service.abortUpload('user-1', 'abcdefghijk'),
      ).rejects.toThrow(VideoNotUploadingException);
      expect(videosRepository.delete).not.toHaveBeenCalled();
    });
  });

  describe('delivery', () => {
    const readyVideo = () =>
      buildVideo({
        status: VideoStatus.READY,
        upload_id: null,
        thumbnail_key: 'videos/video-1/thumbnail.jpg',
        duration_seconds: 12.5,
      });

    it('should return the owned video with its current status', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(readyVideo());

      const result = await service.getVideo('user-1', 'abcdefghijk');

      expect(result).toMatchObject({
        slug: 'abcdefghijk',
        status: VideoStatus.READY,
        duration_seconds: 12.5,
        file_name: 'my-trip.mp4',
      });
      expect(videosRepository.findBySlugAndChannel).toHaveBeenCalledWith(
        'abcdefghijk',
        CHANNEL.id,
      );
    });

    it('should hide videos of other channels', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(null);

      await expect(service.getVideo('user-1', 'abcdefghijk')).rejects.toThrow(
        VideoNotFoundException,
      );
    });

    it('should sign a stream URL with the video content type', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(readyVideo());

      await expect(service.getStreamUrl('user-1', 'abcdefghijk')).resolves.toBe(
        'https://storage/signed',
      );

      expect(storage.presignPublicGet).toHaveBeenCalledWith(
        'videos/video-1/source',
        { expiresIn: 300, contentType: 'video/mp4' },
      );
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED])(
      'should refuse to stream a %s video',
      async (status) => {
        videosRepository.findBySlugAndChannel.mockResolvedValue(
          buildVideo({ status }),
        );

        await expect(
          service.getStreamUrl('user-1', 'abcdefghijk'),
        ).rejects.toThrow(VideoNotReadyException);
        expect(storage.presignPublicGet).not.toHaveBeenCalled();
      },
    );

    it('should sign a download URL as an attachment with an encoded file name', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue({
        ...readyVideo(),
        original_file_name: 'férias "2026".mp4',
      });

      await service.getDownloadUrl('user-1', 'abcdefghijk');

      expect(storage.presignPublicGet).toHaveBeenCalledWith(
        'videos/video-1/source',
        {
          expiresIn: 300,
          contentType: 'video/mp4',
          contentDisposition:
            'attachment; filename="f_rias _2026_.mp4"; ' +
            "filename*=UTF-8''f%C3%A9rias%20%222026%22.mp4",
        },
      );
    });

    it('should sign the thumbnail as a JPEG', async () => {
      videosRepository.findBySlugAndChannel.mockResolvedValue(readyVideo());

      await service.getThumbnailUrl('user-1', 'abcdefghijk');

      expect(storage.presignPublicGet).toHaveBeenCalledWith(
        'videos/video-1/thumbnail.jpg',
        { expiresIn: 300, contentType: 'image/jpeg' },
      );
    });
  });
});
