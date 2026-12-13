import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { GuardService } from 'src/common/guard/jwt/jwt-auth.guard';
import { RolesGuard } from 'src/common/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/utils/enum';
import {
  VocabularyCenterService,
  CenterQuery,
} from './vocabulary-center.service';
import {
  CreateCategoryDto,
  UpdateCategoryDto,
  ReorderCategoriesDto,
  AssignCategoryDto,
  AddPairsToLessonDto,
  RemovePairsDto,
  UpdatePairMetaDto,
  AddMeaningLinkDto,
  ImportVocabularyDto,
} from './dto';

/** Lug'at markazi: So'zlar, To'plamlar, bog'lanishlar va Excel yuklash (teacher panel) */
@Controller('teacher/vocabulary')
@UseGuards(GuardService, RolesGuard)
@Roles(Role.teacher, Role.admin)
export class VocabularyCenterController {
  constructor(private readonly center: VocabularyCenterService) {}

  // ─── To'plamlar ────────────────────────────────────────────────────────────

  @Get('categories')
  listCategories() {
    return this.center.listCategories();
  }

  @Post('categories')
  createCategory(@Body() body: CreateCategoryDto) {
    return this.center.createCategory(body);
  }

  @Put('categories/order')
  reorderCategories(@Body() body: ReorderCategoriesDto) {
    return this.center.reorderCategories(body.ids);
  }

  @Patch('categories/:id')
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCategoryDto,
  ) {
    return this.center.updateCategory(id, body);
  }

  @Delete('categories/:id')
  deleteCategory(@Param('id', ParseUUIDPipe) id: string) {
    return this.center.deleteCategory(id);
  }

  // ─── Lug'at markazi ────────────────────────────────────────────────────────

  @Get('center/summary')
  summary() {
    return this.center.centerSummary();
  }

  @Get('center/words')
  words(@Query() q: CenterQuery) {
    return this.center.centerWords(q);
  }

  /** O'ng panel: so'zning barcha ma'nolari */
  @Get('center/word')
  word(@Query('word') word: string) {
    return this.center.wordMeanings(word);
  }

  @Get('center/lessons')
  lessons() {
    return this.center.lessonOptions();
  }

  @Post('center/assign-category')
  assignCategory(@Body() body: AssignCategoryDto) {
    return this.center.assignCategory(body.pairIds, body.categoryId);
  }

  @Post('center/add-to-lesson')
  addToLesson(@Body() body: AddPairsToLessonDto) {
    return this.center.addPairsToLesson(body.pairIds, body.lessonId);
  }

  @Post('center/remove')
  remove(@Body() body: RemovePairsDto) {
    return this.center.removePairs(body.pairIds);
  }

  /** Excel yuklash: dryRun — «Tekshiruv», aks holda yoziladi */
  @Post('center/import')
  importWords(@Body() body: ImportVocabularyDto) {
    return this.center.importVocabulary(body);
  }

  // ─── Ma'no ─────────────────────────────────────────────────────────────────

  /** Turkum, rasm, kollokatsiya, to'plam, tarjima; ?same=1 — shu ma'noning barcha darslardagi nusxasiga */
  @Patch('pairs/:pairId/meta')
  updateMeta(
    @Param('pairId', ParseUUIDPipe) pairId: string,
    @Body() body: UpdatePairMetaDto,
    @Query('same') same?: string,
  ) {
    return this.center.updatePairMeta(
      pairId,
      body,
      same === '1' || same === 'true',
    );
  }

  /** Sinonim/antonim tanlash: faqat bazadagi ma'nolar (exclude — shu juftlik va uning bog'lanishlari chiqmaydi) */
  @Get('meanings/search')
  searchMeanings(@Query('q') q: string, @Query('exclude') exclude?: string) {
    return this.center.searchMeanings(
      q,
      exclude && /^[0-9a-f-]{36}$/i.test(exclude) ? exclude : undefined,
    );
  }

  @Get('pairs/:pairId/links')
  links(@Param('pairId', ParseUUIDPipe) pairId: string) {
    return this.center.getLinks(pairId);
  }

  @Post('pairs/:pairId/links')
  addLink(
    @Param('pairId', ParseUUIDPipe) pairId: string,
    @Body() body: AddMeaningLinkDto,
  ) {
    return this.center.addLink(pairId, body.targetPairId, body.kind);
  }

  @Delete('links/:id')
  removeLink(@Param('id', ParseUUIDPipe) id: string) {
    return this.center.removeLink(id);
  }
}
