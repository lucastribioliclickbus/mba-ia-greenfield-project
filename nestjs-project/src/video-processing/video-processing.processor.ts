import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from '../videos/videos.constants';
import { InvalidMediaError } from './invalid-media.error';
import {
  ProcessingOutcome,
  VideoProcessingService,
} from './video-processing.service';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(private readonly processingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<ProcessingOutcome> {
    const { videoId } = job.data;
    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;

    try {
      const outcome = await this.processingService.process(videoId, {
        isLast: attempt >= maxAttempts,
      });
      this.logger.log({ event: 'video.processed', videoId, outcome, attempt });
      return outcome;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (err instanceof InvalidMediaError) {
        this.logger.warn({ event: 'video.invalid_media', videoId, reason });
        throw new UnrecoverableError(reason);
      }
      this.logger.error({
        event: 'video.processing_attempt_failed',
        videoId,
        attempt,
        maxAttempts,
        reason,
      });
      throw err;
    }
  }
}
