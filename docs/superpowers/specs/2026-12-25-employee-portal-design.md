# Employee portal redesign

Project 2 of 3. Project 3 uses attendance in reports and payroll.

## Why

Feedback from the owner: the portal is crowded, the black name banner has no purpose, and employees cannot see old records or manage their own password, language and theme.

## Design

The banner becomes one quiet row: three tabs, the employee name and "switch account".

- **Today:** a workday line (state, hours, break and finish), the entry form as the main task, and one day ledger. The ledger is led by today's sales, with cash, card, transfer and commission as quieter lines under it. Today's entries sit below. Dues awaiting confirmation show as one notice.
- **My records:** entries grouped by day, dues, and attendance, for this week, this month, all time or a custom range. Pending dues can be confirmed here at any time. Previously this was only possible in the moment after finishing the day.
- **My account:** change password (needs the current one), language, theme, switch account, log out.

## Decisions

- Language and theme are saved per employee on the device (`localStorage`), so they do not change the admin's view or another employee's.
- The password change is verified and saved in the main process for the signed-in employee only, with the same attempt limit as login. An admin viewing the portal does not get this form; admins set passwords in Employees.
- The old "card / transfers" card counted card payments only. The ledger shows card and transfer separately.
- A past day without a clock-out shows "not recorded" and is left out of the hours total.

## References (see DESIGN.md)

Mercury for calm rows and aligned amounts, the paper daybook for a fixed amount column and day totals. The double rule stays reserved for closing.

## Out of scope

Payroll and reports from attendance; correcting old attendance.
