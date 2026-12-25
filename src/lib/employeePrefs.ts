/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * تفضيلات العرض الخاصة بكل موظف (لغة/مظهر) على هذا الجهاز.
 * لا تُكتب في إعدادات المكتب، فلا يتغيّر عرض المدير أو موظف آخر على نفس الجهاز.
 */
import { OfficeSettings } from '../types';

export type EmployeePrefs = Partial<Pick<OfficeSettings, 'language' | 'theme'>>;

const keyFor = (employeeId: string) => `officecash_employee_prefs_${employeeId}`;

export function loadEmployeePrefs(employeeId: string): EmployeePrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(keyFor(employeeId)) ?? '{}') ?? {};
    const prefs: EmployeePrefs = {};
    if (raw.language === 'ar' || raw.language === 'en') prefs.language = raw.language;
    if (raw.theme === 'light' || raw.theme === 'dark') prefs.theme = raw.theme;
    return prefs;
  } catch {
    return {};
  }
}

export function saveEmployeePrefs(employeeId: string, prefs: EmployeePrefs): void {
  localStorage.setItem(keyFor(employeeId), JSON.stringify(prefs));
}

export function applyEmployeePrefs(settings: OfficeSettings, prefs: EmployeePrefs): OfficeSettings {
  return prefs.language || prefs.theme ? { ...settings, ...prefs } : settings;
}
