import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Lesson } from 'src/common/core/entitys/lesson.entity';
import { GrammarContent } from 'src/common/core/entitys/grammar-content.entity';
import { ReadingContent } from 'src/common/core/entitys/reading-content.entity';
import { ListeningContent } from 'src/common/core/entitys/listening-content.entity';
import { ListeningTranscript } from 'src/common/core/entitys/listening-transcript.entity';
import { QuizContent } from 'src/common/core/entitys/quiz-content.entity';
import { Exercise } from 'src/common/core/entitys/exercise.entity';
import { ExerciseDocument } from 'src/common/core/entitys/exercise-document.entity';
import { ExerciseDocumentsService } from './exercise-documents.service';
import { ExerciseDocumentsController } from './exercise-documents.controller';
import { ExerciseItem } from 'src/common/core/entitys/exercise-item.entity';
import { Unit } from 'src/common/core/entitys/unit.entity';
import { LessonVideo } from 'src/common/core/entitys/lesson-video.entity';
import { LessonSpeakingTask } from 'src/common/core/entitys/lesson-speaking-task.entity';
import { LessonWritingTask } from 'src/common/core/entitys/lesson-writing-task.entity';
import { TeacherLessonsService } from './teacher-lessons.service';
import { BlocksService } from './blocks.service';
import { TeacherLessonsController } from './teacher-lessons.controller';
import { BlocksController } from './blocks.controller';
import { TeacherUnitsController } from './teacher-units.controller';
import { TeacherUnitsService } from './teacher-units.service';
import { TtsModule } from 'src/modules/tts/tts.module';

@Module({
  imports: [
    // Reading ovozi: matn saqlanganda talaffuz (TtsService)
    TtsModule,
    TypeOrmModule.forFeature([
      Lesson,
      Unit,
      GrammarContent,
      ReadingContent,
      ListeningContent,
      ListeningTranscript,
      QuizContent,
      Exercise,
      ExerciseDocument,
      ExerciseItem,
      LessonVideo,
      LessonSpeakingTask,
      LessonWritingTask,
    ]),
  ],
  providers: [TeacherLessonsService, BlocksService, TeacherUnitsService, ExerciseDocumentsService],
  // TeacherUnitsController — `teacher/units` (bo'limlar CRUD)
  controllers: [TeacherUnitsController, TeacherLessonsController, BlocksController, ExerciseDocumentsController],
})
export class TeacherLessonsModule {}
