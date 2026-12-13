# Daily report in five steps — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the daily report wizard into five steps — Material received, Expenses, Did the site work?, Work done, Photographs — for supervisor and engineer alike, with no Save buttons: moving between steps saves.

**Architecture:** Frontend only. `DprWizardPage` stays the shell; its three step constants become five. The receive-material, add-expense and mark-attendance pages gain an `embed` prop that pins site and date and hides their own pickers, so the same components serve the independent tabs and the report. Records the report shows (receipts, expenses) are read by site + date from the existing list endpoints, which already accept `siteId`, `from`, `to`.

**Tech Stack:** React 18, TypeScript, MUI, TanStack Query, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-13-daily-report-five-steps-design.md`

All paths below are relative to `nirman/frontend/src/` unless they start with `nirman/`.
Run tests from `nirman/frontend`.

## Global Constraints

- Step labels, verbatim and in this order: `Material received`, `Expenses`, `Did the site work?`, `Work done`, `Photographs`.
- Same five steps for supervisor and engineer. A day the site did not work skips `Work done`.
- No button labelled Save / Save draft / Save item on any step. The only state-changing button on the last step is `Hand over` (no `dpr:verify`) or `Sign` (with `dpr:verify`) — today's labels `Submit` / `Send for signature` are replaced by these.
- The engineer's view of `Did the site work?` and the machinery list is read-only (`conditionsWritable` false for him) and his save never sends the supervisor's half — existing rule, must survive.
- A step the user lacks permission for (`inventory:receive`, `expense:create`, `attendance:create`) shows its list read-only with no Add button.
- `npm run lint` runs with `--max-warnings 0`.
- No backend change, no migration.

## Review Focus

1. **Next pressed with no network** — the user moves on; the draft save is retried on the next step change. A server *refusal* (409 stale version, 422) keeps him on the step with the error shown. → Task 6, tests `moves on when the save gets no answer` and `stays on the step when the server refuses the save`.
2. **Next tapped twice quickly on a new report** — exactly one report is created: the report id is fixed when the screen opens, not inside `saveDraft`. → Task 6, test `creates one report however fast Next is pressed`.
3. **Engineer pressing Next through the supervisor's steps** — no `conditions()` fields in his PUT body. → Task 6, test `does not send the supervisor's half when the engineer moves through his steps`.
4. **A report already verified (`blocked`)** — steps navigate, nothing is saved, no Add buttons. → Task 6, test `navigates a signed report without saving it`.
5. **Delivery or expense booked inside the report** — lands on the report's site and date even if the app-wide selected site is a different one. → Tasks 2 and 3, test `books against the report's site and date, not the selected site`.

---

### Task 1: Day lists for receipts and expenses

**Files:**
- Modify: `features/inventory/api.ts`, `features/expenses/api.ts`
- Test: `features/inventory/dayLists.test.tsx` (create)

**Interfaces:**
- Produces: `useDayReceipts(siteId: string | undefined, date: string): UseQueryResult<PageResponse<Receipt>>` in `features/inventory/api.ts`; `useDayExpenses(siteId: string | undefined, date: string): UseQueryResult<PageResponse<Expense>>` in `features/expenses/api.ts`.

- [ ] **Step 1: Write the failing tests** — `asks for one site's receipts on one day` asserts `get` called with `'/inventory/goods-receipts', { params: { siteId: 'S1', from: '2026-12-13', to: '2026-12-13', size: 100 } }`; `asks for one site's expenses on one day` asserts `'/expenses'` with the same params shape. Mock `apiClient` the way `DprWizardPage.test.tsx` does.
- [ ] **Step 2: Run** `npx vitest run src/features/inventory/dayLists.test.tsx` — FAIL, hooks not exported.
- [ ] **Step 3: Implement both hooks.** Query keys must sit under the prefix the existing create mutations invalidate (`useCreateReceipt`, `useCreateExpense`); if their `onSuccess` invalidates something narrower, widen it so a booking refreshes the day list. `enabled: Boolean(siteId)`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `git commit -m "Read one site's deliveries and bills for one day" -- <files>`

### Task 2: Receive-material form embeddable

**Files:**
- Create: `shared/embed.ts`
- Modify: `features/inventory/ReceiveMaterialPage.tsx`
- Test: `features/inventory/ReceiveMaterialPage.test.tsx`

**Interfaces:**
- Produces: `export interface EmbedProps { siteId: string; date: string; onDone: () => void }` in `shared/embed.ts`; `ReceiveMaterialPage({ embed }: { embed?: EmbedProps })`.

- [ ] **Step 1: Write failing tests** — `books against the report's site and date, not the selected site`: render with `embed={{ siteId: 'S2', date: '2026-12-10', onDone }}` while the selected site is S1, fill one line and both photographs, book; assert the POST body's `storeId` is S2's store (mock `useStores('S2')` to return one) and `receiptDate: '2026-12-10'`, and `onDone` called once. `hides the site and date pickers when embedded`: no `Site` / `Date` field. `hides the sign-off queue when embedded`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** With `embed`: site and date come from it and their fields are not rendered; the store picker stays and defaults to the site's first store; the pending-receipts queue is not rendered; on successful create call `embed.onDone()`. Without `embed`, behaviour unchanged.
- [ ] **Step 4: Run** the file — PASS, including existing tests.
- [ ] **Step 5: Commit** `"Let the delivery form open inside the daily report"`.

### Task 3: Add-expense form embeddable

**Files:**
- Modify: `features/expenses/AddExpensePage.tsx`
- Test: `features/expenses/AddExpensePage.test.tsx`

**Interfaces:**
- Consumes: `EmbedProps` (Task 2).
- Produces: `AddExpensePage({ embed }: { embed?: EmbedProps })`.

- [ ] **Step 1: Write failing tests** — `books against the report's site and date, not the selected site` (POST body `siteId: 'S2'`, `expenseDate: '2026-12-10'`, `onDone` called); `hides the site and date pickers when embedded`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Same rule as Task 2: pinned site/date, pickers hidden, anything that is not the booking form (lists of earlier bills, the editing flow's entry points) not rendered; `onDone` after a successful create. The duplicate-candidate question and bill photo stay — they are part of booking.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `"Let the bill form open inside the daily report"`.

### Task 4: Muster embeddable, saved by its host

**Files:**
- Modify: `features/attendance/MarkAttendancePage.tsx`
- Test: `features/attendance/MarkAttendancePage.test.tsx`

**Interfaces:**
- Produces: `export interface MusterHandle { flush(): Promise<void> }`; `MarkAttendancePage` becomes `forwardRef<MusterHandle, { embed?: { siteId: string; date: string; readOnly?: boolean } }>`. `flush()` saves the unsaved marks through the existing `useSaveAttendance` (offline-queued) and resolves immediately when there are none.

- [ ] **Step 1: Write failing tests** — `saves the marks when its host asks`: embedded, tap a worker Present, call `ref.current.flush()`, assert the attendance POST carries that worker. `shows no save button when embedded`: no button matching `/Save .* mark/`. `flush does nothing with no marks`: no POST.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Embedded: site/date pinned, pickers hidden, the `Save N mark(s)` button not rendered; `Send for verification` stays (it changes the muster's state, it is not a save). `readOnly` locks the marks.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `"Let the daily report save the muster it shows"`.

### Task 5: Work item closes with Done, not Save item

**Files:**
- Modify: `features/worklog/WorkItemEditor.tsx`, `features/worklog/WorkDoneStep.tsx`
- Test: `features/worklog/WorkDoneStep.test.tsx`

- [ ] **Step 1: Update tests** — replace every `Save item` query with `Done`; add `has no Save item button`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Rename the button `Done` (check icon), same save-then-return behaviour; `Cancel` becomes `Discard`. No other change.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `"Close a work item with Done"`.

### Task 6: Five steps, saved by moving

**Files:**
- Modify: `features/dpr/DprWizardPage.tsx`
- Test: `features/dpr/DprWizardPage.test.tsx`

**Interfaces:**
- Consumes: `MarkAttendancePage` + `MusterHandle` (Task 4), `WorkDoneStep` (existing), `OutsourcedLabourCard` (existing, `dpr/DayEntry.tsx`).
- Produces: `stepsFor(operational: boolean): string[]` (no longer takes `canVerify`); `goTo(next: number): Promise<void>` inside the page — the only way the step changes.

Step contents (Material received and Expenses are placeholders until Task 7):

| Step | Body |
|---|---|
| Did the site work? | `DayStatusCard`, weather/temperature/hours lost, contradictions warning; when operational, `<MarkAttendancePage embed={{ siteId, date: reportDate, readOnly: !conditionsWritable }} ref={muster} />` |
| Work done | `WorkDoneStep`, then `OutsourcedLabourCard`, then `MachineryEditor` (read-only for the engineer) |
| Photographs | `PrefillStep` as the day in figures; `PhotoCard`; for `canVerify` the two observation fields; the photograph-missing warning; `Hand over` / `Sign` |

`goTo(next)`: if not `blocked`, `await muster.current?.flush()` (when leaving `Did the site work?`), then `await saveDraft()`, then `savePlantRates`; a network failure (no response) is shown as a non-blocking note and navigation proceeds; a response error (409/422) is shown and navigation does not happen. Next, Back and a tap on a step all call it. The step bar uses `StepButton` and is shown on phones too.

- [ ] **Step 1: Rewrite the wizard tests** for the new shape. Keep every existing rule test, moved to the step that now holds its content. New tests: `shows the same five steps to supervisor and engineer`; `skips Work done on a day the site did not work`; `saves when Next is pressed` (PUT/POST fired, step advances); `saves when a step is tapped`; `has no Save draft button`; `labels the last button Hand over for the supervisor and Sign for the engineer`; and the Review Focus tests owned here: `moves on when the save gets no answer`, `stays on the step when the server refuses the save`, `creates one report however fast Next is pressed`, `does not send the supervisor's half when the engineer moves through his steps`, `navigates a signed report without saving it`.
- [ ] **Step 2: Run** `npx vitest run src/features/dpr/DprWizardPage.test.tsx` — FAIL.
- [ ] **Step 3: Implement.** Move the report id into `useState(() => crypto.randomUUID())` and use it in `saveDraft`'s create. Remove `Save draft`, `ExpenseCard` and `MaterialElsewhere` from the wizard (delete `MaterialElsewhere`; delete `ExpenseCard` and its tests if nothing else imports it). `saveAndSubmit` keeps saving before it hands over.
- [ ] **Step 4: Run** the file, then `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `"Walk the daily report in five steps, saved as you move"`.

### Task 7: Material received and Expenses steps

**Files:**
- Create: `features/dpr/DayRecordsStep.tsx`
- Modify: `features/dpr/DprWizardPage.tsx`
- Test: `features/dpr/DayRecordsStep.test.tsx`

**Interfaces:**
- Consumes: `useDayReceipts`, `useDayExpenses` (Task 1); `ReceiveMaterialPage`, `AddExpensePage` with `embed` (Tasks 2–3).
- Produces: `MaterialReceivedStep({ siteId, date, canAdd }: { siteId: string; date: string; canAdd: boolean })` and `ExpensesStep({ siteId, date, canAdd })`, both in `DayRecordsStep.tsx`.

- [ ] **Step 1: Write failing tests** — `lists the day's deliveries` (card shows supplier, challan, materials with quantities); `lists the day's bills` (head, description, amount, status); `opens the delivery form and refreshes the list when it is booked`; `offers no Add without the permission`; `says nothing was received yet when the list is empty` (text: `Nothing received today yet.` / `No expenses today yet.`).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Cards list; `Add delivery` / `Add expense` opens a `Dialog` (`fullScreen` below `sm`) hosting the embedded page; `onDone` closes it. Wire both into the wizard's first two steps; `canAdd` = `hasPermission('inventory:receive')` / `hasPermission('expense:create')` and not `blocked`.
- [ ] **Step 4: Run** this file and `DprWizardPage.test.tsx` — PASS.
- [ ] **Step 5: Commit** `"Show and add the day's deliveries and bills inside the report"`.

### Task 8: Photographs go up when picked

**Files:**
- Modify: `features/dpr/DprWizardPage.tsx`
- Test: `features/dpr/DprWizardPage.test.tsx`

- [ ] **Step 1: Write failing test** — `sends a photograph as soon as it is picked`: on `Photographs`, pick a file; assert the draft is saved (if new) and the photo POST fires without any other button pressed.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `PhotoCard.onChange` → `saveDraft()` then `uploadPhotos(id)`; failures keep the existing "did not go up" warning.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `"Send report photographs as soon as they are picked"`.

### Task 9: Rules text and full check

**Files:**
- Modify: `nirman/CLAUDE.md`, `nirman/docs/11-record-work-by-item.md`

- [ ] **Step 1:** Rewrite the CLAUDE.md rules that name the old steps — *Material is entered where a delivery is a document* (the full form now opens inside the report's first step; the reasons stand), *The daily report has two authors* (plant on step 4, day-level, still the supervisor's), *Work is recorded by item* (step 4, `Done`), *A report is handed over with a photograph* (step 5) — and add one line to docs/11 pointing at the spec.
- [ ] **Step 2: Run** `npm run lint && npm run typecheck && npm run test` — all pass, zero warnings.
- [ ] **Step 3: Commit** `"Say where each part of the daily report lives now"`.
