import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import queueConfig from './config/queue.config';
import { VideoProcessingProcessor } from './video-processing/video-processing.processor';
import { VIDEO_PROCESSING_QUEUE } from './videos/videos.constants';
import { WorkerModule } from './worker.module';

describe('WorkerModule (integration)', () => {
  it('should boot the processing context with real Postgres and Redis and run the queue worker', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(queueConfig.KEY)
      .useValue({ ...queueConfig(), prefix: `test-${randomUUID()}` })
      .compile();
    await module.init();

    const processor = module.get(VideoProcessingProcessor);

    expect(processor.worker.name).toBe(VIDEO_PROCESSING_QUEUE);
    expect(processor.worker.isRunning()).toBe(true);
    await module.close();
  });
});
