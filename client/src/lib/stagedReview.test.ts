import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeStagedStructure,
  moduleActionScope,
  pagesForModuleId,
} from './stagedReview';
import { convertSurveyResponseToStructure } from './surveyStructureConverter';

test('reload of a partly generated draft retains outline sections and server module identity', () => {
  const plan: any = { review_stages: true, generation_stage: 'detail',
    pages: [{ id: 'b', title: 'Building', entity_level: 'building' },
      { id: 'd', title: 'Dwelling', entity_level: 'dwelling' }],
    module_approvals: { building: { status: 'pending', version: 0 } },
  };
  const rendered = convertSurveyResponseToStructure({ survey: { pages: [
    { id: 'b', title: 'Old writer title', entity_level: 'building', controls: [
      { id: 'q1', type: 'number', label: { en: 'Floors?' } },
    ] },
  ] } });
  const merged = mergeStagedStructure(rendered, plan);
  assert.equal(merged.sections.length, 2);
  assert.equal(merged.sections[0].entity_level, 'building');
  assert.equal(merged.sections[0].questions[0].text, 'Floors?');
  assert.deepEqual(merged.sections[1].questions, []);
  assert.equal(merged.sections[1].entity_level, 'dwelling');
  assert.equal(merged.sections[0].title, 'Building');
  const reordered = mergeStagedStructure({ sections: [...merged.sections].reverse() }, plan);
  assert.deepEqual(reordered, merged);
});

test('staged reconciliation removes deleted pages without assigning their content by index', () => {
  const merged = mergeStagedStructure({ sections: [{ id: 'removed', questions: [{ text: 'Unrelated' }] }] },
    { review_stages: true, pages: [{ id: 'new', title: 'New', entity_level: 'dwelling' }] as any });
  assert.deepEqual(merged.sections[0].questions, []);
  assert.equal(merged.sections[0].id, 'new');
});

test('server reload keeps option IDs/codes with bilingual labels', () => {
  const converted = convertSurveyResponseToStructure({ survey: { pages: [{ id: 'b', title: 'Building', controls: [
    { id: 'q1', type: 'radio', label: { en: 'Type?', ar: 'النوع؟' }, settings: { props: { options: [
      { id: 'opt-villa', code: 'BLD_VILLA', label: { en: 'Villa', ar: 'فيلا' } },
    ] } } },
  ] }] } });
  assert.equal(converted?.sections[0].questions[0].options?.[0].id, 'opt-villa');
  assert.equal(converted?.sections[0].questions[0].options?.[0].code, 'BLD_VILLA');
});

test('module action scope uses entity_level membership not title matching', () => {
  const pages = [
    { id: 'edu', title: { en: 'Education', ar: 'التعليم' }, entity_level: 'person' },
    { id: 'lab', title: { en: 'Labour', ar: 'العمل' }, entity_level: 'person' },
    { id: 'hlt', title: { en: 'Health', ar: 'الصحة' }, entity_level: 'person' },
    { id: 'dwl', title: { en: 'Dwelling', ar: 'المسكن' }, entity_level: 'dwelling' },
    // Title contains "person" but membership must ignore titles.
    { id: 'decoy', title: 'Person notes decoy', entity_level: 'household' },
  ];
  assert.deepEqual(pagesForModuleId(pages, 'person').map((p) => p.id), ['edu', 'lab', 'hlt']);
  const personEn = moduleActionScope(pages, 'person', 'en');
  assert.equal(personEn?.moduleName, 'Person');
  assert.deepEqual(personEn?.includedTitles, ['Education', 'Labour', 'Health']);
  assert.equal(personEn?.generateLabel, 'Generate questions for Person');
  assert.equal(personEn?.approveLabel, 'Approve Person');
  const personAr = moduleActionScope(pages, 'person', 'ar');
  assert.equal(personAr?.moduleName, 'الفرد');
  assert.deepEqual(personAr?.includedTitles, ['التعليم', 'العمل', 'الصحة']);
  assert.match(personAr!.generateLabel, /إنشاء أسئلة لـ الفرد/);
  assert.equal(personAr?.approveLabel, 'اعتماد الفرد');
  const dwelling = moduleActionScope(pages, 'dwelling', 'en');
  assert.equal(dwelling?.moduleName, 'Dwelling');
  assert.deepEqual(dwelling?.includedTitles, ['Dwelling']);
  assert.equal(dwelling?.generateLabel, 'Generate questions');
  assert.equal(dwelling?.approveLabel, 'Approve section');
});
