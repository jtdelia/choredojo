# ChoreDojo

A family chore and allowance tracker. Parents set up chores and money rules; kids do chores, earn, save, and ask to cash out.

## People and access

**Family**:
The one household a ChoreDojo installation serves, with its time zone and members.
_Avoid_: Account, tenant, household

**Parent**:
An adult member who sets up chores and money rules and approves anything that moves money.
_Avoid_: Admin, manager, guardian

**Kid**:
A child member who does chores and holds money in the app.
_Avoid_: Child, user, member (when a kid specifically is meant)

**Profile**:
The identity of one parent or kid on a device; exactly one profile is active on a device at a time.
_Avoid_: User, account

**PIN**:
A short numeric code that guards switching into a profile on a shared or kid device.
_Avoid_: Password, passcode

**Family board**:
A shared device, such as a fridge tablet, that shows every kid and that parents can unlock with their PIN.
_Avoid_: Kiosk, shared tablet, dashboard

**Kid device**:
A device a parent has linked to the family that only ever shows kid profiles.
_Avoid_: Child device, kid account

## Chores

**Chore**:
A task a parent assigns to one or more kids that earns a set reward when approved.
_Avoid_: Task, job, paid chore

**Habit**:
An item on a kid's daily checklist that resets each morning and earns no money by itself.
_Avoid_: Allowance chore, checklist chore, routine

**Completion**:
A kid's claim that they did a chore on a given local day.
_Avoid_: Submission, check-off

**Approve**:
A parent accepting a completion, request, or cash-out, which is what moves money.
_Avoid_: Accept, confirm

**Send back**:
A parent returning a completion for redo, optionally with a reason. No money moves.
_Avoid_: Reject (reserved for requests), decline

**Request**:
A kid proposing a chore they want to do, or asking to be paid for one they already did.
_Avoid_: Suggestion, ask

**Local day**:
A calendar day in the family's time zone; chores, streaks, and payday all roll over at its midnight.
_Avoid_: Date (alone), UTC day

## Money

**Ledger entry**:
One immutable record of money moving into or out of a kid's money, with a reason.
_Avoid_: Transaction, transfer

**Balance**:
Everything a kid owns in the app: spendable money, goal money, and the vault together.
_Avoid_: Total, net worth

**Vault**:
A kid's parent-held savings, filled by a share of each cash-out and released only by a parent.
_Avoid_: Savings, savings bucket, bank

**Available**:
The part of a kid's spendable money not already claimed by a pending cash-out.
_Avoid_: Balance, spendable (when the pending amount is excluded)

**Goal**:
A named target a kid saves toward, holding the money set aside for it.
_Avoid_: Jar, savings goal, wishlist item

**Cash-out**:
A kid asking for real money from a parent, which reduces their available amount once approved.
_Avoid_: Withdrawal, payout (reserved for parent actions)

**Allowance**:
A fixed weekly amount a kid receives on payday.
_Avoid_: Pocket money, salary

**Payday**:
The weekday on which a kid's allowance arrives.
_Avoid_: Allowance day

## Motivation

**Perfect day**:
A local day on which a kid finished every chore and habit that was due.
_Avoid_: Complete day, clean day

**Streak**:
The number of consecutive perfect days a kid has right now.
_Avoid_: Run, chain

**Badge**:
A one-time award a kid earns for a milestone.
_Avoid_: Achievement, trophy

**Belt**:
A kid's long-term rank, from white to black, set by their total number of perfect days and never lowered.
_Avoid_: Level, rank (alone), tier

**Celebration**:
The moment the app shows a kid good news they haven't seen yet, such as an approval or a new badge.
_Avoid_: Notification, popup
