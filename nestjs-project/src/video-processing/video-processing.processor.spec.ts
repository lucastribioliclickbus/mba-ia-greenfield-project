import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UnrecoverableError, type Job } from 'bullmq';
import type { ProcessVideoJobData } from '../videos/videos.constants';
import { InvalidMediaError } from './invalid-media.error';
import { VideoProcessingProcessor } from './video-processing.processor';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';

function buildJob(
  attemptsMade: number,
  attempts = 3,
): Job<ProcessVideoJobData> {
  return {
    data: { videoId: 'video-1' },
    attemptsMade,
    opts: { attempts },
  } as Job<ProcessVideoJobData>;
}

describe('VideoProcessingProcessor', () => {
  let processor: VideoProcessingProcessor;
  let processingService: { process: jest.Mock };

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(async () => {
    processingService = { process: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProcessor,
        { provide: VideoProcessingService, useValue: processingService },
      ],
    }).compile();
    processor = module.get(VideoProcessingProcessor);
  });

  it('should process the job video and return the outcome', async () => {
    processingService.process.mockResolvedValue(ProcessingOutcome.READY);

    await expect(processor.process(buildJob(0))).resolves.toBe(
      ProcessingOutcome.READY,
    );
    expect(processingService.process).toHaveBeenCalledWith('video-1', {
      isLast: false,
    });
  });

  it('should flag the last attempt using the job attempts option', async () => {
    processingService.process.mockResolvedValue(ProcessingOutcome.READY);

    await processor.process(buildJob(2));

    expect(processingService.process).toHaveBeenCalledWith('video-1', {
      isLast: true,
    });
  });

  it('should stop retries for invalid media', async () => {
    processingService.process.mockRejectedValue(
      new InvalidMediaError('Invalid data found when processing input'),
    );

    await expect(processor.process(buildJob(0))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('should rethrow transient errors so BullMQ retries them', async () => {
    const transient = new Error('storage unavailable');
    processingService.process.mockRejectedValue(transient);

    await expect(processor.process(buildJob(0))).rejects.toBe(transient);
  });
});
