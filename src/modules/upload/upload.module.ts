import { Module } from '@nestjs/common';
import { ChunkedUploadController } from './chunked-upload.controller';
import { ChunkedUploadService } from './chunked-upload.service';
import { UploadController } from './upload.controller';

@Module({
  controllers: [UploadController, ChunkedUploadController],
  providers: [ChunkedUploadService],
})
export class UploadModule {}
