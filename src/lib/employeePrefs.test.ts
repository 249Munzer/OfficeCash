import { beforeEach, describe, it, expect, vi } from 'vitest';
import { applyEmployeePrefs, loadEmployeePrefs, saveEmployeePrefs } from './employeePrefs';
import { OfficeSettings } from '../types';

const office = { officeName: 'x', language: 'ar', theme: 'light' } as OfficeSettings;

describe('employee prefs', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it('are kept separately per employee', () => {
    saveEmployeePrefs('a', { theme: 'dark' });
    expect(loadEmployeePrefs('a')).toEqual({ theme: 'dark' });
    expect(loadEmployeePrefs('b')).toEqual({});
  });

  it('override only language and theme, without touching the office settings', () => {
    expect(applyEmployeePrefs(office, { language: 'en' })).toEqual({ ...office, language: 'en' });
    expect(office.language).toBe('ar');
    expect(applyEmployeePrefs(office, {})).toBe(office);
  });

  it('ignore corrupt or unknown stored values', () => {
    localStorage.setItem('officecash_employee_prefs_a', '{broken');
    expect(loadEmployeePrefs('a')).toEqual({});
    localStorage.setItem('officecash_employee_prefs_a', JSON.stringify({ theme: 'pink', language: 'en', officeName: 'hack' }));
    expect(loadEmployeePrefs('a')).toEqual({ language: 'en' });
  });
});
