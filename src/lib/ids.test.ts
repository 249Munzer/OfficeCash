import { describe, it, expect } from 'vitest';
import { newId, dayClosingId } from './ids';

describe('ids', () => {
  it('لا يتكرر المعرّف حتى في نفس الملّي ثانية', () => {
    const ids = new Set(Array.from({ length: 5000 }, () => newId('ent')));
    expect(ids.size).toBe(5000);
  });
  it('يحتفظ بالبادئة', () => {
    expect(newId('exp')).toMatch(/^exp-\d+-[0-9a-f]{12}$/);
  });
  it('معرّف الإقفال ثابت لكل تاريخ', () => {
    expect(dayClosingId('2026-12-24')).toBe('close-2026-12-24');
  });
});
