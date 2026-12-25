# Settlements: catch-up for unsettled days + full history

Status: approved by the user on 2026-12-25. Project 1 of 3. Project 2 is the employee screen redesign. Project 3 is using attendance in reports and payroll.

## Why

An employee's commission settlement is created in two cases only:
- the employee presses "finish day" (`EmployeePortal.handleConfirmFinishDay`);
- the admin closes the day (`DayClosingManager` calling `buildDayCloseSettlements`).

If neither happens, that day's commission is never recorded. Nothing comes back for it later, so the money is silently lost.

The settlements screen (`SettlementsScreen.tsx`) shows two long unfiltered lists, unpaid and paid. The admin cannot review old dues by employee, period or status.

## Goals

1. **Detect unsettled past days.** Find every past date before today where an eligible employee has entries whose commission is more than what is already settled for that date. This uses `settledForDay` and counts settlements in any status. Show the result to the admin.
2. **Admin approval.**
   - The admin approves the unsettled days, one by one or with "approve all".
   - Approving creates `pending` settlements through the existing `buildRemainingDailySettlement`.
   - Each new settlement gets a deterministic id (`dailySettlementId`), so two devices approving the same day merge into one record and do not cause a double payout.
3. **History view.** The settlements screen becomes a history:
   - **Filters:** employee; period (this week, this month, custom range, all); status (pending, confirmed, paid, all).
   - **Totals:** a total per employee for the current filter.
   - **Detail dialog per voucher:** voucher number, period, rate, gross revenue, amount, the day's entries it was computed from, created at and by, employee-confirmed at, and admin-paid at.
4. **Existing behaviour stays.** "Confirm disbursement" still works from the list and from the detail dialog.

## Non-goals

- Salary settlements (weekly or monthly). These belong to project 3, together with attendance.
- Changes to the employee portal. Project 2 covers it.
- Auto-creating settlements without the admin (option A, rejected by the user).

## Anti-goals

- Creating a settlement that double-pays a day that is already settled in any status.
- Changing or deleting any existing settlement record.
- Breaking old data. Old settlements lack nothing the new view needs. Where `adminConfirmedAt` or `employeeConfirmedAt` are missing, the view shows "—".

## Approaches

- **A. Auto-create on app start.** Rejected by the user: it produces settlements nobody asked for.
- **B. Detect, then the admin approves.** Chosen. Nothing is lost, the admin stays in control, and the backlog is visible until it is handled.

## Design decisions (my calls)

- **Pure detection function.** Add `findUnsettledDays(entries, employees, settlements, today)` to `src/lib/settlement.ts`. It returns `{ employeeId, date, entriesCount, gross, remainingAmount }[]` sorted by date.
  - It includes inactive employees. A deactivated employee is still owed for past work. `buildDayCloseSettlements` includes them too (since 2.3.1), so the commission saved at day close equals that day's vouchers.
  - It skips employees who are not commission-eligible.
- **Shared approve path.** Approving reuses `buildRemainingDailySettlement`:
  - `createdBy` is `'admin'`;
  - `voucherNo` comes from `nextVoucherNo(date, settlements)`, computed against the list as it grows, so vouchers created in one "approve all" stay unique.
- **Placement.**
  - The backlog card sits at the top of the settlements screen and shows only when there are unsettled days.
  - The sidebar badge on "employee dues" also counts unsettled days, so the admin notices without opening the screen.
- **Filter logic.**
  - Filtering and totals live in a pure helper, `filterSettlements`, with unit tests.
  - The period filter uses `periodEnd`.
  - The default filter is this month, all statuses, all employees.
  - Unpaid items keep showing first.
- **Entries in the detail dialog.** These are the entries for `employeeId` on `periodEnd`. If several settlements exist for the same day (partial settlements), the dialog says the day's entries are shared across those vouchers.
- **i18n.** All new text gets Arabic and English keys.
- **Styling.** Existing brand tokens are used. Per `ui-design-review`:
  - the number is the hero, not icons in colored boxes;
  - thin borders, and no shadow on cards;
  - dates show the month in words.

## Tests

- **Unit tests for `findUnsettledDays`:**
  - no backlog;
  - a day with no settlement;
  - a partially settled day;
  - a fully paid day (no result);
  - an inactive employee (included);
  - a salary-only employee (excluded);
  - today (excluded).
- **Unit tests for the approve path:** approving twice creates no duplicate, and vouchers are unique.
- **Unit tests for `filterSettlements` and the totals.**
- **Component test:** the backlog card shows, approve-all calls `onAddSettlement` N times, and the card disappears.
