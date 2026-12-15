import { randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { VideoProcessingQueue } from './video-processing.queue';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from './videos.constants';

const connection = {
  host: process.env.REDIS_HOST ?? 'redis',
  port: Number(process.env.REDIS_PORT ?? 6379),
};

describe('VideoProcessingQueue (integration)', () => {
  const testPrefix = `test-${randomUUID()}`;
  let module: TestingModule;
  let producer: VideoProcessingQueue;
  let queue: Queue<ProcessVideoJobData>;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        BullModule.forRoot({ connection, prefix: testPrefix }),
        BullModule.registerQueue({
          name: VIDEO_PROCESSING_QUEUE,
          defaultJobOptions: VIDEO_PROCESSING_JOB_OPTIONS,
        }),
      ],
      providers: [VideoProcessingQueue],
    }).compile();
    producer = module.get(VideoProcessingQueue);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await module.close();
  });

  it('should add a process-video job keyed by the video id with retry options', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(job?.name).toBe(PROCESS_VIDEO_JOB);
    expect(job?.data).toEqual({ videoId });
    expect(job?.opts.attempts).toBe(3);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 1000 });
  });

  it('should keep a single job when the same video is enqueued twice', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    await expect(queue.count()).resolves.toBe(1);
  });

  it('should not expose test-prefixed jobs to the default worker prefix', async () => {
    const videoId = randomUUID();
    const defaultPrefixQueue = new Queue(VIDEO_PROCESSING_QUEUE, {
      connection,
      prefix: process.env.QUEUE_PREFIX ?? 'streamtube',
    });

    await producer.enqueue(videoId);

    await expect(defaultPrefixQueue.getJob(videoId)).resolves.toBeUndefined();
    await defaultPrefixQueue.close();
  });
});
