/**
 * قسم أسئلة الأمان في الإعدادات: عرض الأسئلة المحفوظة، وتعديلها/إضافتها/حذفها.
 * الإجابات تُشفَّر هنا قبل تمريرها للأب عبر onSave.
 */
import React, { useState } from 'react';
import { PencilLine, Plus, ShieldQuestion, Trash2, X } from 'lucide-react';
import type { OfficeSettings } from '../../types';
import type { makeT } from '../../lib/i18n';
import {
  SECURITY_QUESTIONS,
  getSecurityQuestion,
  validateSecurityQuestionSet,
  hashAnswer,
  MIN_SECURITY_QUESTIONS,
  MAX_SECURITY_QUESTIONS,
} from '../../lib/auth/securityQuestions';
import { useToast } from '../Toast';

type SecurityQuestions = NonNullable<OfficeSettings['securityQuestions']>;

interface SecurityQuestionsSectionProps {
  t: ReturnType<typeof makeT>;
  lang: 'ar' | 'en';
  saved: OfficeSettings['securityQuestions'];
  onSave: (questions: SecurityQuestions) => void;
}

export const SecurityQuestionsSection: React.FC<SecurityQuestionsSectionProps> = ({ t, lang, saved, onSave }) => {
  const { showSuccess, showError } = useToast();
  const [editingSecurity, setEditingSecurity] = useState<boolean>(false);
  const [securityRows, setSecurityRows] = useState<Array<{ questionId: string; answer: string }>>(() =>
    (saved || []).map((sq) => ({ questionId: sq.questionId, answer: '' }))
  );
  const [securityErrors, setSecurityErrors] = useState<Record<string, string>>({});

  const savedSecurityQuestions = (saved || []).map((sq) => {
    const def = getSecurityQuestion(sq.questionId);
    return { questionId: sq.questionId, label: def ? (lang === 'en' ? def.en : def.ar) : sq.questionId };
  });

  const usedSecurityIds = new Set(securityRows.map((row) => row.questionId).filter((id) => id));

  const startSecurityEdit = () => {
    const existing = (saved || []).map((sq) => ({
      questionId: sq.questionId,
      answer: '',
    }));
    const base =
      existing.length > 0
        ? existing
        : [
            { questionId: '', answer: '' },
            { questionId: '', answer: '' },
          ];
    setSecurityRows(base);
    setSecurityErrors({});
    setEditingSecurity(true);
  };

  const addSecurityRow = () => {
    if (securityRows.length >= MAX_SECURITY_QUESTIONS) return;
    setSecurityRows((prev) => [...prev, { questionId: '', answer: '' }]);
    setSecurityErrors({});
  };

  const removeSecurityRow = (index: number) => {
    if (securityRows.length <= MIN_SECURITY_QUESTIONS) return;
    setSecurityRows((prev) => prev.filter((_, i) => i !== index));
    setSecurityErrors({});
  };

  const securityRowError = (index: number, field: 'questionId' | 'answer'): string | null => {
    const code = securityErrors[`question.${index}.${field}`];
    if (!code) return null;
    if (field === 'questionId') {
      return code === 'taken' ? t('regErrSecurityDuplicate') : t('regErrSecurityQuestionRequired');
    }
    return t('regErrSecurityAnswerRequired');
  };

  const updateRow = (index: number, patch: Partial<{ questionId: string; answer: string }>) => {
    const next = [...securityRows];
    next[index] = { ...next[index], ...patch };
    setSecurityRows(next);
    setSecurityErrors({});
  };

  const handleSaveSecurityQuestions = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateSecurityQuestionSet(securityRows);
    if (Object.keys(validation).length > 0) {
      setSecurityErrors(validation);
      return;
    }
    setSecurityErrors({});
    try {
      const hashed = await Promise.all(
        securityRows.map(async (row) => ({
          questionId: row.questionId,
          answerHash: await hashAnswer(row.answer),
        }))
      );
      onSave(hashed);
      setEditingSecurity(false);
      showSuccess(t('savedSuccessfully'));
    } catch {
      showError(t('regErrStorage'));
    }
  };

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs space-y-4">
      <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider border-b border-slate-100 pb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <ShieldQuestion className="w-4 h-4 text-blue-600" />
          <span>{t('settingsSecurityTitle')}</span>
        </span>

        {!editingSecurity && (
          <button
            type="button"
            onClick={startSecurityEdit}
            className="flex items-center gap-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-full transition-colors cursor-pointer"
          >
            <PencilLine className="w-3.5 h-3.5" />
            {t('settingsSecurityManageBtn')}
          </button>
        )}
      </h3>

      <p className="text-xs text-slate-500">{t('settingsSecurityDesc')}</p>

      {!editingSecurity ? (
        savedSecurityQuestions.length === 0 ? (
          <div className="text-center py-8 border border-dashed border-slate-200 rounded-2xl space-y-1.5">
            <ShieldQuestion className="w-7 h-7 mx-auto text-slate-300" />
            <p className="text-xs font-bold text-slate-500">{t('settingsSecurityNone')}</p>
            <p className="text-[11px] text-slate-400">{t('settingsSecurityNoneHint')}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {savedSecurityQuestions.map((q, i) => (
              <div key={q.questionId} className="flex items-center gap-3 py-2.5 px-3 bg-slate-50 rounded-xl text-xs">
                <span className="w-6 h-6 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-extrabold shrink-0">
                  {i + 1}
                </span>
                <span className="font-bold text-slate-800">{q.label}</span>
              </div>
            ))}
          </div>
        )
      ) : (
        <form onSubmit={handleSaveSecurityQuestions} className="space-y-4">
          <div className="space-y-3">
            {securityRows.map((row, index) => (
              <div key={index} className="space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-500">
                    {t('regSecurityQuestionLabel', { count: index + 1 })}
                  </span>
                  {securityRows.length > MIN_SECURITY_QUESTIONS && (
                    <button
                      type="button"
                      onClick={() => removeSecurityRow(index)}
                      className="w-6 h-6 rounded-lg bg-rose-50 text-rose-500 hover:bg-rose-100 flex items-center justify-center transition-colors cursor-pointer"
                      title={t('regSecurityRemoveBtn')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={row.questionId}
                  onChange={(e) => updateRow(index, { questionId: e.target.value })}
                  className="w-full bg-white border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-800 dark:text-white rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="">{t('regSecuritySelectPlaceholder')}</option>
                  {SECURITY_QUESTIONS.map((sq) => (
                    <option
                      key={sq.id}
                      value={sq.id}
                      disabled={usedSecurityIds.has(sq.id) && sq.id !== row.questionId}
                    >
                      {lang === 'en' ? sq.en : sq.ar}
                    </option>
                  ))}
                </select>
                {securityRowError(index, 'questionId') && (
                  <span className="text-xs text-rose-600 dark:text-rose-400 block mt-1">
                    {securityRowError(index, 'questionId')}
                  </span>
                )}

                <input
                  type="text"
                  value={row.answer}
                  onChange={(e) => updateRow(index, { answer: e.target.value })}
                  placeholder={t('settingsSecurityAnswerReenter')}
                  className="w-full bg-white border border-slate-300 text-slate-900 dark:bg-slate-950 dark:border-slate-800 dark:text-white rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {securityRowError(index, 'answer') && (
                  <span className="text-xs text-rose-600 dark:text-rose-400 block mt-1">
                    {securityRowError(index, 'answer')}
                  </span>
                )}
              </div>
            ))}
          </div>

          {securityErrors.count === 'min' && (
            <span className="text-xs text-rose-600 dark:text-rose-400 block mt-1">
              {t('regErrSecurityMin')}
            </span>
          )}

          {securityRows.length < MAX_SECURITY_QUESTIONS && (
            <button
              type="button"
              onClick={addSecurityRow}
              className="w-full py-2.5 border border-dashed border-blue-300 text-blue-600 dark:border-blue-700 dark:text-blue-400 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {t('regSecurityAddBtn')}
            </button>
          )}

          <p className="text-xs text-slate-400">{t('settingsSecurityReenterHint')}</p>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="submit"
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-6 py-2.5 rounded-xl shadow-xs transition-all cursor-pointer"
            >
              {t('saveSettingsBtn')}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingSecurity(false);
                setSecurityErrors({});
              }}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-5 py-2.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
