# Access control

Five tiers, checked on the host for every action. The interface hides what a tier cannot use, but the decision is always made in the service layer, not in the page.

## The matrix

| Capability | FRONTLINE | TEAM_LEAD | OPS_MANAGER | IT_ADMIN | OWNER |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Search and open any customer | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create and edit customers, log interactions, open records | ✓ | ✓ | ✓ | ✓ | ✓ |
| Hand a task to yourself or your own team | ✓ | ✓ | ✓ | ✓ | ✓ |
| Hand a task to another team or person | | ✓ | ✓ | ✓ | ✓ |
| Reassign an open task | | ✓ | ✓ | ✓ | ✓ |
| Team overview | | own team | all teams | all teams | all teams |
| Void a business record | | | ✓ | ✓ | ✓ |
| Soft-delete, restore, browse the trash bin | | | ✓ | ✓ | ✓ |
| CSV import and export | | | ✓ | ✓ | ✓ |
| Workspace settings and branding | | | | ✓ | ✓ |
| Create and restore backups | | | | ✓ | ✓ |
| Read the audit log | | | | ✓ | ✓ |
| Create users, change tiers, reset credentials, deactivate | | | | ✓ | ✓ |
| Turn financial masking on or off | | | | | ✓ |

Each row is a `requireRole` call in `src/core/CrmService.cpp` or `src/net/ApiRouter.cpp`. Refusals are audited as `CLEARANCE_DENIED` with the action, the target and the workstation address.

## User administration

- Only `IT_ADMIN` and `OWNER` reach the user endpoints.
- Nobody can assign a tier at or above their own: an `IT_ADMIN` cannot create or promote to `OWNER` or `IT_ADMIN`, and cannot manage an existing `IT_ADMIN` or `OWNER`.
- The last active `OWNER` cannot be demoted or deactivated.
- You cannot deactivate your own account.
- Deactivating a user requires a destination for their open tasks. Tasks routed to the person are reassigned inside the same transaction; tasks routed to a team stay with the team. The number moved is recorded in the audit details.

## User lists are scoped

`list_users` returns everything to `OWNER` and `IT_ADMIN`, including lock state and failed attempts. Every other tier gets active users only, with name, tier and team, and no account state. The front desk needs the directory to route a handoff; it does not need the account table.

## Financial masking

`workspace_config.mask_financials_for_it` defaults to on. When it is on and the caller is `IT_ADMIN`, totals and averages come back masked (`E£ ••••`) from a single `formatMoneyValue` path, so every screen and every CSV export shows the mask rather than the figure. Only `OWNER` can change the switch, and the change is audited as a workspace settings update.

The point is separation of duties: the person who can reset a password should not be able to read the ledger.

## What the tiers are for

`FRONTLINE` is the front desk: answer, log, route. `TEAM_LEAD` adds the team's own picture and the right to move work around inside it. `OPS_MANAGER` runs the ledger and the customer list. `IT_ADMIN` runs the workspace and the people in it, without the money. `OWNER` is the business itself.

The workspace also enforces one more thing that is not a tier: a `FRONTLINE` user can only route work to themselves or their own team, so escalations move up the chain rather than sideways across the office.
