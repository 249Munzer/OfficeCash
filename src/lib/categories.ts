/**
 * أقسام الخدمات مجمّعة حسب الجهة (الوزارة) ثم الإدارة.
 *
 * - الخدمة تحفظ اسم الإدارة فقط في `category` (نص)، كما كانت تفعل دائماً، فلا تتغير البيانات
 *   ولا المزامنة. الوزارة تُستنتج من اسم الإدارة.
 * - الأسماء القديمة (الجوازات، المرور، الترجمة، مكتب العمل، البلدية، العقود، التجارة، خدمات عامة)
 *   تبقى صالحة وتُعرض تحت وزارتها.
 * - المدير يضيف إدارات خاصة بالمكتب في الإعدادات (`customCategories`)، وتُزامن مع أجهزة المكتب.
 * - أي قسم مستخدم في خدمة ولا يُعرف مكانه يظهر تحت «أقسام أخرى» حتى لا يختفي من القوائم.
 */

export interface CustomCategory {
  /** اسم الجهة / الوزارة */
  group: string;
  /** اسم الإدارة / القسم كما يُحفظ في الخدمة */
  name: string;
}

export interface CategoryGroup {
  group: string;
  items: string[];
}

export const OTHER_GROUP = 'أقسام أخرى';

/** الجهات والإدارات الافتراضية (قطر). */
export const DEFAULT_CATEGORY_GROUPS: readonly CategoryGroup[] = [
  { group: 'وزارة الداخلية', items: ['الجوازات', 'المرور', 'البطاقات الشخصية'] },
  { group: 'وزارة العمل', items: ['مكتب العمل', 'تصاريح العمل'] },
  { group: 'وزارة التجارة والصناعة', items: ['السجل التجاري', 'الرخص التجارية'] },
  { group: 'وزارة البلدية', items: ['الرخص البلدية', 'توثيق عقود الإيجار'] },
  { group: 'وزارة العدل', items: ['التوثيق والعقود'] },
  { group: 'وزارة الخارجية', items: ['التصديقات'] },
  { group: 'وزارة الصحة العامة', items: ['الفحص الطبي', 'الشهادات الصحية'] },
  { group: 'وزارة التربية والتعليم والتعليم العالي', items: ['معادلة الشهادات'] },
  { group: 'جهات حكومية أخرى', items: ['كهرماء', 'جهات أخرى'] },
  { group: 'خدمات مكتبية', items: ['الترجمة', 'الطباعة والتصوير', 'تعبئة الطلبات والنماذج', 'خدمات مكتبية أخرى'] },
];

/** أسماء أقسام الإصدارات السابقة التي لا تطابق إدارة جديدة → الجهة التابعة لها. */
export const LEGACY_CATEGORY_GROUP: Readonly<Record<string, string>> = {
  'البلدية': 'وزارة البلدية',
  'العقود': 'وزارة العدل',
  'التجارة': 'وزارة التجارة والصناعة',
  'خدمات عامة': 'خدمات مكتبية',
};

export const CATEGORY_NAME_MAX = 40;

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/** يقرأ الأقسام المخصّصة من الإعدادات بأمان (قد تصل من جهاز آخر أو إصدار آخر). */
export function readCustomCategories(raw: unknown): CustomCategory[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomCategory[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const group = clean((r as CustomCategory).group).slice(0, CATEGORY_NAME_MAX);
    const name = clean((r as CustomCategory).name).slice(0, CATEGORY_NAME_MAX);
    if (!group || !name || seen.has(name)) continue;
    seen.add(name);
    out.push({ group, name });
  }
  return out;
}

/**
 * يبني قائمة الجهات وإداراتها: الافتراضية + المخصّصة + أي قسم مستخدم فعلاً في خدمة.
 * كل اسم إدارة يظهر مرة واحدة فقط.
 */
export function buildCategoryGroups(custom: CustomCategory[] = [], usedCategories: string[] = []): CategoryGroup[] {
  const groups: CategoryGroup[] = DEFAULT_CATEGORY_GROUPS.map((g) => ({ group: g.group, items: [...g.items] }));
  const placed = new Set(groups.flatMap((g) => g.items));
  const groupFor = (name: string): CategoryGroup => {
    let g = groups.find((x) => x.group === name);
    if (!g) {
      g = { group: name, items: [] };
      groups.push(g);
    }
    return g;
  };

  for (const c of custom) {
    if (placed.has(c.name)) continue;
    groupFor(c.group).items.push(c.name);
    placed.add(c.name);
  }

  for (const raw of usedCategories) {
    const name = clean(raw);
    if (!name || placed.has(name)) continue;
    groupFor(LEGACY_CATEGORY_GROUP[name] || OTHER_GROUP).items.push(name);
    placed.add(name);
  }

  // «أقسام أخرى» دائماً في آخر القائمة
  const otherIdx = groups.findIndex((g) => g.group === OTHER_GROUP);
  if (otherIdx >= 0 && otherIdx !== groups.length - 1) groups.push(groups.splice(otherIdx, 1)[0]);
  return groups.filter((g) => g.items.length > 0);
}

/** الجهة التي تتبعها إدارة معيّنة ضمن قائمة مبنية. */
export function groupOfCategory(groups: CategoryGroup[], category: string): string {
  const name = clean(category);
  if (!name) return '';
  const g = groups.find((x) => x.items.includes(name));
  return g ? g.group : LEGACY_CATEGORY_GROUP[name] || OTHER_GROUP;
}

export function isDefaultCategory(name: string): boolean {
  return DEFAULT_CATEGORY_GROUPS.some((g) => g.items.includes(name));
}
