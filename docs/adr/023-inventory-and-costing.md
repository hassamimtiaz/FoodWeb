# ADR-023: Inventory, recipes and costing ahead of the pilot release

**Date:** 2026-12-31 · **Status:** Accepted

## Context

The spec puts inventory after the MVP. The project owner asked for it now, before M5: the
pilot restaurant prepares items in-house (shami, sauces), wants stock to fall as orders are
sold, wants an alert before key items run out, and wants an approximate gross and net
profit from ingredient costs, wastage and running costs (rent, salaries, electricity, gas).
This changes the data model, so it is recorded here. It is built in five slices:

- **A. Stock:** ingredients, stock per branch, purchases, waste and counts.
- **B. Recipes:** what each item, size and option uses, with a wastage percentage; batches
  for prepared ingredients; stock taken out when an order is completed, at a frozen cost.
- **C. Low-stock alerts.**
- **D. Expenses:** running costs and utilities, spread over the days they cover.
- **E. Profit and loss:** gross and net per day, branch and item.

## Decision

- **Permanent history.** Every change to stock is a new row in `app.stock_movements`
  (purchase, waste, count, sale, batch use, batch made). The app's login can insert and read
  it, never update or delete it. A mistake is corrected with a stock count, which records the
  difference. `app.ingredient_stock` holds the current balance per branch and is locked
  (`select … for update`) while it changes, so two entries at once both count.
- **Per branch.** Stock, costs and history are kept per branch; branch managers work only in
  their branches.
- **Units.** Each ingredient is stored in one base unit: pieces, grams or millilitres. People
  may type kilograms or litres, which convert. The unit can't change after creation.
- **Cost: weighted average.** Each purchase moves the average cost per base unit toward its
  own price: `(stock × average + paid) / (stock + bought)`. If stock was zero or below, the
  new average is the purchase price. Waste, counts and (later) sales are valued at the
  average at that moment. The average is kept as `numeric(20,6)` minor units per base unit,
  because one gram of an ingredient often costs a fraction of a paisa; every stored total
  (`value_minor`) is rounded to whole minor units, as the money rules require.
- **Stock may go below zero.** Sales must never be blocked because a purchase wasn't
  recorded. The screen flags negative stock, and the next purchase or count corrects it.
- **Deduction when an order is completed** (slice B), using the recipe at that moment, with
  the cost frozen on the movement so later price changes don't rewrite past profit.
- **Running costs** (slice D): rent, salaries and electricity are spread evenly over the
  period they cover. Gas is bought several times a month, so each gas purchase is spread
  daily until the next gas purchase (the latest runs until today).
- **Low-stock alerts** (slice C): each ingredient has a full stock level, an alert percentage
  (default 20) and an importance (critical, normal, low). Days left come from the last 14
  days of use. Urgent: below the alert level and critical, or under 1 day left. Soon: under 3
  days left. Watch: below the alert level with more than 3 days left. An email goes out
  through the outbox (ADR-022) when something becomes urgent, plus a daily summary.
- **Who can do what.** New permissions `inventory.read`, `inventory.manage` and
  `inventory.waste`. Owner, admin, branch manager and inventory manager have all three;
  kitchen staff can see stock and record waste; cashiers have none. Profit figures (slice E)
  will be owner and admin only.

## Consequences

- Three new tenant-owned tables in slice A, with the usual tenant rules (composite keys and
  foreign keys, forced RLS, narrow grants, isolation tests). Later slices add their own.
- Profit is an estimate: it is only as good as the recipes, purchases and counts entered.
  The screens say so.
- M5 (pilot release) starts after these slices, or when the project owner chooses.
