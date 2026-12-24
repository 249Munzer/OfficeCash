import { describe, it, expect } from 'vitest';
import {
  buildCategoryGroups,
  groupOfCategory,
  readCustomCategories,
  DEFAULT_CATEGORY_GROUPS,
  OTHER_GROUP,
} from './categories';

describe('service categories by ministry', () => {
  it('every default department appears exactly once', () => {
    const all = DEFAULT_CATEGORY_GROUPS.flatMap((g) => g.items);
    expect(new Set(all).size).toBe(all.length);
  });

  it('old category names stay under their ministry', () => {
    const groups = buildCategoryGroups([], ['الجوازات', 'المرور', 'الترجمة', 'مكتب العمل', 'البلدية', 'العقود', 'التجارة', 'خدمات عامة']);
    expect(groupOfCategory(groups, 'الجوازات')).toBe('وزارة الداخلية');
    expect(groupOfCategory(groups, 'المرور')).toBe('وزارة الداخلية');
    expect(groupOfCategory(groups, 'الترجمة')).toBe('خدمات مكتبية');
    expect(groupOfCategory(groups, 'مكتب العمل')).toBe('وزارة العمل');
    expect(groupOfCategory(groups, 'البلدية')).toBe('وزارة البلدية');
    expect(groupOfCategory(groups, 'العقود')).toBe('وزارة العدل');
    expect(groupOfCategory(groups, 'التجارة')).toBe('وزارة التجارة والصناعة');
    expect(groupOfCategory(groups, 'خدمات عامة')).toBe('خدمات مكتبية');
    // the legacy names are offered in the lists so editing an old service keeps its value
    expect(groups.find((g) => g.group === 'وزارة العدل')!.items).toContain('العقود');
  });

  it('custom departments join an existing ministry or create a new one', () => {
    const groups = buildCategoryGroups(
      [
        { group: 'وزارة الداخلية', name: 'شهادات حسن السيرة' },
        { group: 'هيئة الأشغال العامة', name: 'أشغال' },
      ],
      [],
    );
    expect(groups.find((g) => g.group === 'وزارة الداخلية')!.items).toContain('شهادات حسن السيرة');
    expect(groupOfCategory(groups, 'أشغال')).toBe('هيئة الأشغال العامة');
  });

  it('an unknown category used by a service is never dropped', () => {
    const groups = buildCategoryGroups([], ['قسم قديم غريب']);
    expect(groupOfCategory(groups, 'قسم قديم غريب')).toBe(OTHER_GROUP);
    expect(groups[groups.length - 1].group).toBe(OTHER_GROUP);
  });

  it('a department name is never listed twice', () => {
    const groups = buildCategoryGroups([{ group: 'جهة', name: 'الجوازات' }], ['الجوازات', 'الجوازات']);
    const all = groups.flatMap((g) => g.items);
    expect(all.filter((n) => n === 'الجوازات')).toHaveLength(1);
    expect(groupOfCategory(groups, 'الجوازات')).toBe('وزارة الداخلية');
  });

  it('reads custom categories defensively (synced data from other devices)', () => {
    expect(readCustomCategories(undefined)).toEqual([]);
    expect(readCustomCategories('x')).toEqual([]);
    expect(
      readCustomCategories([
        null,
        { group: '  وزارة   الداخلية ', name: ' قسم  جديد ' },
        { group: 'x', name: 'قسم جديد' },
        { group: '', name: 'y' },
        { group: 'g', name: 'n'.repeat(80) },
      ]),
    ).toEqual([
      { group: 'وزارة الداخلية', name: 'قسم جديد' },
      { group: 'g', name: 'n'.repeat(40) },
    ]);
  });
});
