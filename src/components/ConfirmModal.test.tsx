import { useEffect, useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmModal } from './ConfirmModal';
import { translations } from '../lib/i18n';

const ar = translations.ar;

/** نافذة تحتها تُغلق بـ Escape من window كما في بقية نوافذ التطبيق */
function Host({ onOuterClose = vi.fn(), onConfirm = vi.fn(), next = false }: { onOuterClose?: () => void; onConfirm?: () => void; next?: boolean }) {
  const [open, setOpen] = useState(false);
  const [after, setAfter] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onOuterClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOuterClose]);
  return (
    <>
      <button onClick={() => setOpen(true)}>افتح</button>
      <ConfirmModal
        isOpen={open}
        title="عنوان"
        message="رسالة"
        confirmText="نعم"
        onConfirm={() => {
          onConfirm();
          setAfter(next);
        }}
        onClose={() => setOpen(false)}
      />
      {after && <button autoFocus>التالي</button>}
    </>
  );
}
const button = (name: string) => screen.getByRole('button', { name });

describe('ConfirmModal accessibility', () => {
  it('is a labelled modal dialog with a named close button', async () => {
    render(<Host />);
    await userEvent.click(button('افتح'));
    const dialog = screen.getByRole('dialog', { name: 'عنوان' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('رسالة');
    expect(button(ar.close)).toBeInTheDocument();
  });

  it('focuses Cancel, keeps Tab inside, and gives focus back on close', async () => {
    render(<Host />);
    await userEvent.click(button('افتح'));
    expect(button(ar.cancel)).toHaveFocus();
    await userEvent.tab();
    expect(button('نعم')).toHaveFocus();
    await userEvent.tab();
    expect(button(ar.close)).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(button('نعم')).toHaveFocus();
    (document.activeElement as HTMLElement).blur(); // نقرة على الخلفية
    await userEvent.tab();
    expect(button(ar.close)).toHaveFocus();
    await userEvent.click(button(ar.cancel));
    expect(button('افتح')).toHaveFocus();
  });

  it('Escape closes it alone, then belongs to the window below again', async () => {
    const onOuterClose = vi.fn();
    const onConfirm = vi.fn();
    render(<Host onOuterClose={onOuterClose} onConfirm={onConfirm} />);
    await userEvent.click(button('افتح'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onOuterClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOuterClose).toHaveBeenCalledTimes(1);
  });

  it('does not take focus back from what confirming opened', async () => {
    render(<Host next />);
    await userEvent.click(button('افتح'));
    await userEvent.click(button('نعم'));
    expect(button('التالي')).toHaveFocus();
  });
});
