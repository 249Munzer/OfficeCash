/** المعاملة المسجَّلة بلا خدمة: تُحفظ بهذا المعرّف، وباسم مكتوب بلغة الواجهة وقت التسجيل. */
import type { FinancialEntry } from '../types';
import { getTranslation, type Language } from './i18n';

export const AD_HOC_SERVICE_ID = 'ad-hoc';

/** اسم الخدمة للعرض: المعاملة بلا خدمة تظهر باللغة الحالية، وأسماء خدمات المكتب كما كتبها. */
export function entryServiceName(entry: Pick<FinancialEntry, 'serviceId' | 'serviceName'>, lang: Language = 'ar'): string {
  return entry.serviceId === AD_HOC_SERVICE_ID ? getTranslation(lang, 'feUntitledService') : entry.serviceName;
}
