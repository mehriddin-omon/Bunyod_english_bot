import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuardModule } from '@my/common';
import { UserWord } from 'src/common/core/entitys/user-word.entity';
import { User } from 'src/common/core/entitys/user.entity';
import { UserWordsService } from './user-words.service';
import { UserWordsController, UserWordsTeacherController } from './user-words.controller';

/**
 * MENING SO'ZLARIM (2026-11): o'quvchi o'z lug'atini qo'shadi (bittalab, matn joylash orqali).
 * Serverda saqlanadi, SRS lentaga qo'shiladi. Coin yo'q, dars balliga kirmaydi.
 */
@Module({
  imports: [GuardModule, TypeOrmModule.forFeature([UserWord, User])],
  providers: [UserWordsService],
  controllers: [UserWordsController, UserWordsTeacherController],
  exports: [UserWordsService],
})
export class UserWordsModule {}
