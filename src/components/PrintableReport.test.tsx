import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PrintableReport } from './PrintableReport';
import { translations } from '../lib/i18n';
import type { OfficeSettings } from '../types';

const t = translations.ar;
const settings = { officeName: 'مكتب الأمل', currency: 'ر.ق', language: 'ar', theme: 'light' } as OfficeSettings;
const onClose = vi.fn();
const reportPdf = vi.fn();
const saveReportPdf = vi.fn();
const offEscape = vi.fn();

const show = () =>
  render(<PrintableReport settings={settings} title="تقرير" entries={[]} employees={[]} settlements={[]} onClosePrint={onClose} />);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('PrintableReport preview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(window, { electronAPI: { reportPdf, saveReportPdf, onReportEscape: () => offEscape } });
    Object.assign(document, { fonts: [] });
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    delete window.electronAPI;
  });

  it('shows progress, then the generated PDF, and frees it on close', async () => {
    let finish!: (bytes: Uint8Array) => void;
    reportPdf.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { unmount } = show();
    expect(screen.getByText(t.previewPreparing)).toBeTruthy();
    expect(button(t.print).disabled).toBe(true);
    expect(button(t.savePdfBtn).disabled).toBe(true);
    await waitFor(() => expect(reportPdf).toHaveBeenCalled());
    finish(new Uint8Array([1]));
    expect((await screen.findByTitle('تقرير')).getAttribute('src')).toMatch(/^blob:report#/);
    expect(button(t.print).disabled).toBe(false);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:report');
    expect(offEscape).toHaveBeenCalled();
  });

  it('explains a failed preview, keeps printing available, and retries', async () => {
    reportPdf.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(new Uint8Array([1]));
    show();
    expect((await screen.findByRole('alert')).textContent).toContain(t.previewFailed);
    expect(button(t.print).disabled).toBe(false);
    fireEvent.click(button(t.previewRetry));
    expect(await screen.findByTitle('تقرير')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reports a failed save', async () => {
    reportPdf.mockResolvedValue(new Uint8Array([1]));
    saveReportPdf.mockRejectedValue(new Error('EBUSY'));
    show();
    await screen.findByTitle('تقرير');
    fireEvent.click(button(t.savePdfBtn));
    expect(await screen.findByText(t.savePdfFailed)).toBeTruthy();
  });

  it('starts on the close button and closes with Escape', () => {
    reportPdf.mockReturnValue(new Promise(() => {}));
    show();
    expect(document.activeElement).toBe(button(t.close));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the sheet itself in a browser, without PDF saving', () => {
    delete window.electronAPI;
    show();
    expect(screen.queryByRole('button', { name: t.savePdfBtn })).toBeNull();
    expect(screen.queryByText(t.previewPreparing)).toBeNull();
    expect(document.querySelector('.print-paper')!.classList.contains('print-only')).toBe(false);
  });
});
