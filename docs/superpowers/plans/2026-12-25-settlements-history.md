# Settlements Catch-up + History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Detect past days where an employee's commission was never settled, and let the admin approve them.
- Turn the settlements screen into a filterable history with a detail dialog for each voucher.

**Architecture:**
- **Pure functions** in `src/lib/` (detection, approval builder, filters and totals) carry all the logic, and each has unit tests.
- **`SettlementsScreen.tsx`** gains a backlog card, a filter bar and a detail dialog.
- **`App.tsx`** passes entries and `addSettlement` to the screen, and adds unsettled days to the admin notification count.

**Tech Stack:**
- React 19, TypeScript, Tailwind 4 (brand tokens in `src/index.css`)
- vitest + @testing-library/react
- lucide-react icons

**Spec:** `docs/superpowers/specs/2026-12-25-settlements-history-design.md`

## Global Constraints

**Data safety**
- Never mutate or delete an existing `Settlement`. Only new `pending` settlements are added.
- A day counts as settled by settlements in **any** status (pending, confirmed or paid), using `settledForDay`.
- New settlement ids come from `dailySettlementId(employeeId, date, seq)`, so the same id on two devices merges instead of double-paying.
- Old records may lack `adminConfirmedAt` or `employeeConfirmedAt`. Show "—" for them.

**Scope rules**
- Excluded: today, non-commission employees (`isEligibleForDailyCommission` false), and salary settlements.
- Included: inactive employees.

**UI rules**
- Every new user-visible string gets a key in both `ar` and `en` in `src/lib/i18n.ts`.
- Styling per `ui-design-review`:
  - the number is the hero;
  - thin `border-slate-200` borders;
  - no shadows on cards;
  - dates via `formatShortDate` (month in words).

**Commands**
- Run tests from PowerShell with `Set-Location F:\OfficeCash; npx vitest run <file>`. They fail from the lowercase `/f/` path.
- Type check: `npx tsc --noEmit`.

## Review Focus

1. **Entry whose employee was deleted from the list.** It cannot be rated, so expect it to be skipped silently with no crash. Test: `findUnsettledDays ignores entries of unknown employees` (Task 1).
2. **Commission rate changed after the day.** The approval uses the employee's *current* contract rate, the same as existing finish-day and close-day behavior. The backlog card must show the amount that will actually be created. Test: `remainingAmount equals the amount approveUnsettledDays creates` (Task 2).
3. **Approve-all over several days for one employee, and several employees on one day.** Vouchers must all be unique and ids must not collide. Test: `approve-all produces unique ids and voucher numbers` (Task 2).
4. **Custom range with start after end, or an empty field.** Expect no crash. An inverted range is swapped, and an empty bound means unbounded. Test: `custom range tolerates inverted and empty bounds` (Task 3).
5. **Large history (100 devices, thousands of entries).** Detection must be a single pass grouped by `employeeId|date`, not entries × days. Test: `findUnsettledDays handles 5000 entries under 50ms` (Task 1).

---

### Task 1: `findUnsettledDays`

**Files:**
- Modify: `src/lib/settlement.ts`
- Test: `src/lib/settlement.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface UnsettledDay {
    employeeId: string; employeeName: string; date: string;
    entriesCount: number; gross: number; remainingAmount: number;
  }
  export function findUnsettledDays(
    entries: FinancialEntry[], employees: Employee[], settlements: Settlement[], today: string
  ): UnsettledDay[]
  ```
  Sorted by `date` ascending, then `employeeName`.

- [ ] **Step 1: Write failing tests** in a new `describe('findUnsettledDays')`. Use the `emp()` helper and an `entry` helper that takes `{date, employeeId, amount}`.
  - **`returns nothing when no past entries`:** all entries are dated `today`, so the result is `[]`.
  - **`detects a past day with no settlement`:**
    - setup: `emp-1` at rate 0.25 has two entries, 100 and 60, on `2026-12-20`; today is `2026-12-25`;
    - expect one result with `entriesCount 2`, `gross 160` and `remainingAmount 40`.
  - **`partially settled day returns only the remainder`:**
    - setup: the same entries, plus an existing `paid` settlement for that day with amount 25;
    - expect `remainingAmount 15`.
  - **`fully settled day (any status) is excluded`:** a `confirmed` settlement with amount 40 gives `[]`.
  - **`includes inactive employees`:** `isActive: false` still appears.
  - **`excludes salary-only employees`:** `contract: { mode: 'salary' }` gives `[]`.
  - **`ignores entries of unknown employees`:** an entry with `employeeId 'ghost'` gives `[]` and does not throw.
  - **`handles 5000 entries under 50ms`:** 5000 entries across 10 employees and 60 days; measure with `performance.now()` and expect under 50.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `npx vitest run src/lib/settlement.test.ts`
  - Expected: FAIL with "findUnsettledDays is not a function".

- [ ] **Step 3: Implement it.**
  - Make one pass grouping entries with `date < today` by `` `${employeeId}|${date}` ``.
  - For each group, find the employee by id. Skip the group if the employee is missing or not eligible.
  - Compute `remaining = round2(round2(gross*rate) - settledForDay(...).amount)`.
  - Keep the group only if `remaining > 0`.
  - Index the settlements once by `employeeId|periodEnd` so the function stays linear.

- [ ] **Step 4: Run the tests and confirm they pass.** Same command. Expected: all PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(settlement): detect unsettled past days"` with only these two files.

### Task 2: `approveUnsettledDays`

**Files:**
- Modify: `src/lib/settlement.ts`
- Test: `src/lib/settlement.test.ts`

**Interfaces:**
- Consumes: `UnsettledDay` and `findUnsettledDays` from Task 1.
- Produces:
  ```ts
  export function approveUnsettledDays(args: {
    days: UnsettledDay[]; entries: FinancialEntry[]; employees: Employee[];
    settlements: Settlement[]; now: string;
  }): Settlement[]
  ```
  It returns new `pending` settlements with `createdBy: 'admin'`.

- [ ] **Step 1: Write failing tests.**
  - **`creates one pending settlement per day`:**
    - setup: two unsettled days;
    - expect two settlements with `status 'pending'`, `createdBy 'admin'`, and `periodStart` and `periodEnd` equal to the day's date.
  - **`remainingAmount equals the amount approveUnsettledDays creates`:** for every day, `result[i].amount === days[i].remainingAmount`.
  - **`approve-all produces unique ids and voucher numbers`:**
    - setup: 3 days for `emp-1`, plus 2 employees on the same day;
    - expect `new Set(ids).size === 5` and `new Set(vouchers).size === 5`.
  - **`approving again after merge creates nothing`:**
    - run the function, append its result to `settlements`, then run `findUnsettledDays` again;
    - expect `[]`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `npx vitest run src/lib/settlement.test.ts`
  - Expected: FAIL.

- [ ] **Step 3: Implement it.**
  - For each day, call `buildRemainingDailySettlement` with:
    - that employee's entries for that date;
    - `voucherNo: nextVoucherNo(day.date, working)`;
    - `createdAt: now`;
    - `createdBy: 'admin'`.
  - `working` starts as `[...settlements]` and gets each new settlement appended, so both the seq and the voucher advance.
  - Skip any day for which the function returns `null`.

- [ ] **Step 4: Run the tests and confirm they pass.** Expected: all PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(settlement): approve unsettled days"`.

### Task 3: Filters and totals

**Files:**
- Create: `src/lib/settlementFilters.ts`
- Test: `src/lib/settlementFilters.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type SettlementPeriod = 'week' | 'month' | 'all' | 'custom';
  export interface SettlementFilter {
    employeeId: string | 'all'; status: SettlementStatus | 'all';
    period: SettlementPeriod; from?: string; to?: string;
  }
  export function periodBounds(f: SettlementFilter, today: string): { from?: string; to?: string }
  export function filterSettlements(list: Settlement[], f: SettlementFilter, today: string): Settlement[]
  export interface EmployeeTotal { employeeId: string; employeeName: string; total: number; unpaid: number; paid: number; count: number }
  export function totalsByEmployee(list: Settlement[]): EmployeeTotal[]
  export const DEFAULT_SETTLEMENT_FILTER: SettlementFilter // { employeeId:'all', status:'all', period:'month' }
  ```

- [ ] **Step 1: Write failing tests.**
  - **`month period keeps settlements whose periodEnd is in today's month`:** with today `2026-12-25`, `2026-12-01` is kept and `2026-11-30` is dropped.
  - **`week period starts Saturday`:** with today `2026-12-25` (a Friday), `from` is `2026-12-19` and `to` is `2026-12-25`.
  - **`status and employee filters combine`:** the status filter and the employee filter apply together.
  - **`unpaid sorted first, then newest createdAt`:** checks the sort order.
  - **`custom range tolerates inverted and empty bounds`:**
    - `from '2026-12-20', to '2026-12-10'` behaves the same as the swapped range;
    - an empty `to` means no upper bound.
  - **`totalsByEmployee sums total/unpaid/paid`:**
    - setup: amounts 10 (pending), 5 (confirmed) and 20 (paid);
    - expect `total 35`, `unpaid 15`, `paid 20`, `count 3`;
    - the result is sorted by `unpaid` descending.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `npx vitest run src/lib/settlementFilters.test.ts`
  - Expected: FAIL (module not found).

- [ ] **Step 3: Implement it.**
  - Compare dates as `YYYY-MM-DD` strings.
  - The week starts on Saturday, which is the Qatar office week.
  - Round sums with `round2` from `./settlement`.

- [ ] **Step 4: Run the tests and confirm they pass.** Expected: all PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(settlement): history filters and per-employee totals"`.

### Task 4: Backlog card + App wiring

**Files:**
- Modify: `src/components/SettlementsScreen.tsx`
- Modify: `src/App.tsx` (the `pendingSettlementsCount` memo near line 390, and the `<SettlementsScreen>` element near line 650)
- Modify: `src/lib/i18n.ts`
- Test: `src/components/SettlementsScreen.test.tsx` (create)

**Interfaces:**
- Consumes: `findUnsettledDays` and `approveUnsettledDays` from Tasks 1 and 2.
- Produces: new required props on `SettlementsScreen`:
  ```ts
  entries: FinancialEntry[];
  onAddSettlement: (settlement: Settlement) => void;
  ```

- [ ] **Step 1: Write failing component tests.** Render inside `ToastProvider`, the same way `EmployeePortal.test.tsx` does.
  - **`shows backlog card listing unsettled days`:**
    - setup: one past-day entry for an eligible employee and no settlements;
    - expect the text for `t('unsettledDaysTitle')` and the employee name to be visible.
  - **`approve all adds one settlement per day and hides the card`:**
    - setup: two unsettled days;
    - click `t('approveAllUnsettled')`;
    - expect `onAddSettlement` to be called twice;
    - rerender with those settlements added, and expect the card to be gone.
  - **`approve single day adds one settlement`:** a per-row approve button calls `onAddSettlement` once.
  - **`no card when nothing is unsettled`:** the card is absent.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `npx vitest run src/components/SettlementsScreen.test.tsx`
  - Expected: FAIL.

- [ ] **Step 3: Build the card.**
  - **Computation:** in `SettlementsScreen`, compute `unsettled = useMemo(() => findUnsettledDays(entries, employees, settlements, getTodayDateString()), [...])`.
  - **Header:** the card sits at the top of the screen, above the existing banner. Its header shows:
    - the title `unsettledDaysTitle`;
    - the total `remainingAmount` as the large number;
    - the count of days.
  - **Rows:** one per day, showing the employee name, `formatShortDate(date)`, `entriesCount`, the amount, and a button `approveUnsettled`.
  - **Buttons:** an "approve all" button `approveAllUnsettled` opens the existing `ConfirmModal` first.
  - **On approve:** call `approveUnsettledDays(...)` and pass each result to `onAddSettlement`, then show the toast `unsettledApprovedToast` with `{count}`.

- [ ] **Step 4: Add i18n keys (ar and en).**
  - `unsettledDaysTitle`: 'أيام سابقة غير مُصفّاة'
  - `unsettledDaysHint`: 'معاملات أيام انتهت دون إنهاء دوام أو إقفال يوم. اعتمدها لتُضاف كمستحقات بانتظار الصرف.'
  - `approveUnsettled`: 'اعتماد'
  - `approveAllUnsettled`: 'اعتماد الكل'
  - `approveAllUnsettledConfirm`: 'سيتم إنشاء {count} تصفية بانتظار الصرف. متابعة؟'
  - `unsettledApprovedToast`: 'تم اعتماد {count} تصفية'
  - `unsettledDaysCount`: '{count} يوم'
  - English translations are equivalent.

- [ ] **Step 5: Wire up `App.tsx`.**
  - Pass `entries={entries}` and `onAddSettlement={addSettlement}` to `SettlementsScreen`.
  - Add an `unsettledDaysCount` memo built from `findUnsettledDays(entries, employees, settlements, today).length`.
  - Admin `notificationCount` (header bell, ~line 401) and the Sidebar prop `settlementsPendingCount` (~line 476) both become `pendingSettlementsCount + unsettledDaysCount`; compute `unsettledDaysCount` only when `currentUserRole === 'admin'` (return 0 otherwise).

- [ ] **Step 6: Verify.**
  - Run `npx vitest run src/components/SettlementsScreen.test.tsx`; all tests must PASS.
  - Run `npx tsc --noEmit`; it must report no errors.

- [ ] **Step 7: Commit.** `git commit -m "feat(settlements): unsettled-days backlog with admin approval"`.

### Task 5: Filterable history + voucher detail dialog

**Files:**
- Modify: `src/components/SettlementsScreen.tsx`
- Create: `src/components/SettlementDetailModal.tsx`
- Modify: `src/lib/i18n.ts`
- Test: `src/components/SettlementsScreen.test.tsx`

**Interfaces:**
- Consumes: `filterSettlements`, `totalsByEmployee`, `periodBounds` and `DEFAULT_SETTLEMENT_FILTER` from Task 3.
- Produces:
  ```ts
  SettlementDetailModal: React.FC<{
    settlement: Settlement; entries: FinancialEntry[]; siblings: Settlement[];
    employees: Employee[]; settings: OfficeSettings;
    onClose: () => void; onPay?: () => void;
  }>
  ```
  - `entries` are already filtered to that employee and `periodEnd`.
  - `siblings` are the other daily settlements for the same employee and date.

- [ ] **Step 1: Write failing tests.**
  - **`defaults to this month and all statuses`:** a settlement from last month is hidden, and one from this month is shown.
  - **`status filter shows only paid`:** selecting `t('settlementStatusPaid')` in the status select hides the pending ones.
  - **`employee totals reflect current filter`:** the totals strip shows the employee's unpaid sum for the filtered list.
  - **`clicking a voucher opens detail with its entries`:**
    - click the row;
    - the dialog shows the voucher number, each entry's service name and amount, and "—" where `adminConfirmedAt` is missing.
  - **`pay from detail marks paid`:**
    - click `t('confirmDisbursementBtn')` (the existing key) in the dialog, then confirm;
    - expect `onUpdateSettlement` to be called with `status 'paid'` and an `adminConfirmedAt` value.

- [ ] **Step 2: Run the tests and confirm they fail.** Expected: FAIL.

- [ ] **Step 3: Build the filter bar.**
  - It replaces the existing single search box. The search box stays and is applied after the filters.
  - **Controls:**
    - an employee select (all, plus every employee including inactive);
    - period chips (this week, this month, custom, all);
    - when custom is chosen, two `<input type="date">` fields;
    - a status select.
  - **Below the bar:** a totals strip, one compact row per employee from `totalsByEmployee(filtered)`, showing the unpaid amount as the hero and paid and total as small text.
  - **List:**
    - one list of `filtered` settlements;
    - each row has a status badge;
    - unpaid rows keep the pay button;
    - clicking a row opens `SettlementDetailModal`.
  - **Remove** the old separate unpaid and paid sections.

- [ ] **Step 4: Build `SettlementDetailModal`.**
  - **Header:** the voucher, the employee and the status badge.
  - **Facts grid:**
    - period;
    - rate;
    - gross;
    - amount (hero);
    - created (date and `createdBy`, shown as `system` / `admin` / the employee name);
    - employee confirmed;
    - admin paid.
  - **Entries:** a table with time, service, payment method and amount.
  - **Shared-day note:** when `siblings.length > 0`, show the note `detailSharedDayNote`.
  - **Pay button:** shown only when the settlement is not paid. It calls `onPay`, and the screen reuses its existing confirm flow.

- [ ] **Step 5: Add i18n keys (ar and en).**
  - `filterEmployeeAll`: 'كل الموظفين'
  - `filterStatusAll`: 'كل الحالات'
  - `periodWeek`: 'هذا الأسبوع'
  - `periodMonth`: 'هذا الشهر'
  - `periodAll`: 'الكل'
  - `periodCustom`: 'فترة مخصصة'
  - `fromDate`: 'من'
  - `toDate`: 'إلى'
  - `totalsUnpaid`: 'غير مصروف'
  - `totalsPaid`: 'مصروف'
  - `totalsAll`: 'الإجمالي'
  - `detailTitle`: 'تفاصيل السند'
  - `detailCreated`: 'أُنشئ'
  - `detailEmployeeConfirmed`: 'تأكيد الموظف'
  - `detailAdminPaid`: 'الصرف'
  - `detailEntries`: 'المعاملات المحسوبة'
  - `detailSharedDayNote`: 'هذا اليوم له أكثر من سند؛ المعاملات أدناه هي معاملات اليوم كاملة.'
  - `createdBySystem`: 'إقفال اليوم'
  - `createdByAdmin`: 'الإدارة'
  - `noSettlementsInFilter`: 'لا توجد مستحقات ضمن هذا الفلتر'
  - Before adding, reuse any key that already exists with the same meaning. Grep `i18n.ts` first.

- [ ] **Step 6: Verify.**
  - Run: `npx vitest run`. The full suite must PASS, 255 + the new tests.
  - Run: `npx tsc --noEmit`. It must report no errors.

- [ ] **Step 7: Check it visually.**
  - Run the scratchpad screenshot script against the settlements view in light and dark mode, at widths 1366 and 390.
  - Seed it with: two past unsettled days; settlements in pending, confirmed and paid status across two months.
  - Confirm three things:
    - no overflow;
    - the totals strip wraps on mobile;
    - the dialog scrolls on 390.

- [ ] **Step 8: Commit.** `git commit -m "feat(settlements): filterable history and voucher detail"`.
