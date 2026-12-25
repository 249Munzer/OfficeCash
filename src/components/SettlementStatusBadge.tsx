/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { SettlementStatus } from '../types';
import { Language, makeT } from '../lib/i18n';

const badgeClass: Record<SettlementStatus, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  confirmed: 'bg-blue-50 text-blue-700 border-blue-200',
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export const SettlementStatusBadge: React.FC<{ status: SettlementStatus; language?: Language }> = ({ status, language }) => {
  const t = makeT(language);
  const label: Record<SettlementStatus, string> = {
    pending: t('settlementStatusPending'),
    confirmed: t('settlementStatusConfirmed'),
    paid: t('settlementStatusPaid'),
  };
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${badgeClass[status]}`}>
      {label[status]}
    </span>
  );
};
