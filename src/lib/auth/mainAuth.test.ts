// @vitest-environment node
/**
 * توافق التشفير بين العملية الرئيسية (electron/auth.js) والواجهة (credentials.ts)،
 * وفحص صلاحيات AuthGate بقاعدة بيانات وهمية في الذاكرة.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { hashCredential, verifyCredential } from './credentials';
import { normalizeAnswer as tsNormalizeAnswer } from './securityQuestions';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const main = require('../../../electron/auth.js');

type Row = Record<string, unknown>;

function fakeDb(settings: Record<string, string>, employees: Record<string, Row> = {}) {
  return {
    prepare(sql: string) {
      return {
        get(key: string) {
          if (sql.includes('FROM settings')) return key in settings ? { value: settings[key] } : undefined;
          if (sql.includes('FROM employees')) return employees[key];
          return undefined;
        },
        run(key: string, value?: string) {
          if (sql.startsWith('DELETE')) delete settings[key];
          else settings[key] = value as string;
        },
      };
    },
  };
}

function makeGate(initial: Record<string, unknown>, employees: Record<string, Row> = {}) {
  const store: Record<string, string> = {};
  const db = fakeDb(store, employees);
  const readSettings = () => ({ ...initial });
  return { gate: new main.AuthGate({ db, readSettings }), store };
}

describe('electron/auth.js ↔ credentials.ts', () => {
  it('a hash made in the renderer verifies in main', async () => {
    const h = await hashCredential('4826');
    expect(main.verifyCredential(h, '4826').valid).toBe(true);
    expect(main.verifyCredential(h, '4827').valid).toBe(false);
  });

  it('a hash made in main verifies in the renderer', async () => {
    const h = main.hashCredential('9173');
    expect((await verifyCredential(h, '9173')).valid).toBe(true);
    expect((await verifyCredential(h, '0000')).valid).toBe(false);
  });

  it('uses the same iteration count and answer normalization', () => {
    expect(main.PBKDF2_ITERATIONS).toBe(150_000);
    for (const a of ['  JEDDAH ', 'محمد', ' AhaD ']) {
      expect(main.normalizeAnswer(a)).toBe(tsNormalizeAnswer(a));
    }
  });

  it('rejects weak setup PINs', () => {
    expect(main.isValidSetupPin('1111')).toBe(false);
    expect(main.isValidSetupPin('1234')).toBe(false);
    expect(main.isValidSetupPin('12')).toBe(false);
    expect(main.isValidSetupPin('4826')).toBe(true);
  });
});

describe('AuthGate', () => {
  const office = { officeName: 'Test', adminPasswordPin: 'x' };

  it('allows everything during setup (no office)', () => {
    const { gate } = makeGate({});
    expect(() => gate.requireAdmin('wipe')).not.toThrow();
    expect(() => gate.requireSession('write')).not.toThrow();
  });

  it('forbids admin actions without a session once an office exists', () => {
    const { gate } = makeGate(office);
    expect(() => gate.requireAdmin('wipe')).toThrow(/FORBIDDEN:wipe/);
    expect(() => gate.requireSession('write')).toThrow(/FORBIDDEN:write/);
  });

  it('admin session passes; employee session only passes requireSession', () => {
    const { gate } = makeGate(office, { e1: { isActive: 1 } });
    gate.startSession('admin');
    expect(() => gate.requireAdmin('wipe')).not.toThrow();
    gate.startSession('employee', { employeeId: 'e1', employeeName: 'A' });
    expect(() => gate.requireSession('write')).not.toThrow();
    expect(() => gate.requireAdmin('wipe')).toThrow(/FORBIDDEN/);
  });

  it('invalidates sessions for inactive employees, other offices and logout', () => {
    const { gate, store } = makeGate(office, { e1: { isActive: 0 } });
    gate.startSession('employee', { employeeId: 'e1' });
    expect(gate.current()).toBeNull();

    gate.startSession('admin');
    store.authSession = JSON.stringify({ ...JSON.parse(store.authSession), officeName: 'Other' });
    expect(gate.current()).toBeNull();

    gate.startSession('admin');
    gate.endSession();
    expect(gate.current()).toBeNull();
  });

  it('expires admin sessions after 12h', () => {
    const { gate, store } = makeGate(office);
    gate.startSession('admin');
    const old = new Date(Date.now() - 13 * 3600_000).toISOString();
    store.authSession = JSON.stringify({ ...JSON.parse(store.authSession), loginTime: old });
    expect(gate.current()).toBeNull();
  });

  it('throttles after 5 failures and filters employee settings', () => {
    const { gate } = makeGate({ ...office, theme: 'light', taxRate: 5 });
    for (let i = 0; i < 5; i++) expect(gate.attempt('k', () => false).ok).toBe(false);
    const locked = gate.attempt('k', () => true);
    expect(locked.ok).toBe(false);
    expect(locked.lockedMs).toBeGreaterThan(0);

    const next = gate.filterEmployeeSettings({ theme: 'dark', taxRate: 0, adminPasswordPin: 'hack' });
    expect(next.theme).toBe('dark');
    expect(next.taxRate).toBe(5);
    expect(next.adminPasswordPin).toBe('x');
  });
});
