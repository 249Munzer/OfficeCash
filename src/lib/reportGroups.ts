/** تجميع معاملات الفترة لتقريري الموظفين والخدمات، بلا إسقاط أي معاملة. */
import type { FinancialEntry } from '../types';

export interface EntryGroup<T> {
  id: string;
  /** السجل المسجَّل حالياً، أو null لمحذوف أو لمعاملة بلا خدمة */
  record: T | null;
  /** فارغة لسجل بلا معاملات في الفترة */
  entries: FinancialEntry[];
}

/**
 * مجموعة لكل سجل حالي، ثم مجموعة لكل معرّف في المعاملات لا سجل له.
 * الربط بالمعرّف وحده: اسمان متطابقان بمعرّفين مختلفين يبقيان صفين.
 */
export function groupEntries<T extends { id: string }>(
  entries: FinancialEntry[],
  records: T[],
  key: 'serviceId' | 'employeeId'
): EntryGroup<T>[] {
  const groups = new Map<string, EntryGroup<T>>(records.map((record) => [record.id, { id: record.id, record, entries: [] }]));
  for (const entry of entries) {
    const id = entry[key];
    const group = groups.get(id) ?? { id, record: null, entries: [] };
    group.entries.push(entry);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** أحدث معاملة في المجموعة: منها يؤخذ اسم السجل المحذوف كما كان آخر مرة */
export function latestEntry(entries: FinancialEntry[]): FinancialEntry {
  return entries.reduce((a, b) => (`${b.date} ${b.time}` > `${a.date} ${a.time}` ? b : a));
}
