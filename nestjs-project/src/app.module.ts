import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import {
  configRootModule,
  databaseRootModule,
  queueRootModule,
} from './infrastructure/root-modules';
import { VideosModule } from './videos/videos.module';

@Module({
  imports: [
    configRootModule(),
    databaseRootModule(),
    queueRootModule(),
    AuthModule,
    VideosModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
