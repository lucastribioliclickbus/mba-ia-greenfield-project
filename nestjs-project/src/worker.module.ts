import { Module } from '@nestjs/common';
import {
  configRootModule,
  databaseRootModule,
  queueRootModule,
} from './infrastructure/root-modules';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './video-processing/video-processing.module';

@Module({
  imports: [
    configRootModule(),
    databaseRootModule(),
    queueRootModule(),
    UsersModule,
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
