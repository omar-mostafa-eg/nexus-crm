# Audit log

One table, written by one function, read by two tiers.

## The table

```sql
CREATE TABLE audit_logs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp      INTEGER NOT NULL,
  actor_id       INTEGER,
  actor_name     TEXT NOT NULL,
  actor_role     TEXT NOT NULL,
  action         TEXT NOT NULL,
  target_type    TEXT,
  target_id      TEXT,
  workstation_ip TEXT,
  details        TEXT
);
CREATE INDEX idx_audit_timestamp ON audit_logs(timestamp DESC);
```

`AuthManager::writeAudit` is the only writer. The actor's name, tier and the workstation address come from the server's session and the socket, not from the client's payload, so a caller cannot sign someone else's name to an entry. `actor_id` is null when the actor is not a real account, which is what happens on a failed sign-in for an unknown username.

## The vocabulary

| Action | Written when |
| :--- | :--- |
| `LOGIN_SUCCESS` | a password or PIN sign-in succeeds |
| `LOGIN_FAILED` | a wrong password or PIN |
| `LOGIN_LOCKOUT` | the fifth consecutive failure locks the account for 60 seconds |
| `SESSION_LOCKED` | a session is locked manually or by the idle timer |
| `CLEARANCE_DENIED` | a tier check refuses an action, including a refused role assignment |
| `CUSTOMER_CREATED`, `CUSTOMER_UPDATED` | a customer is created or edited |
| `INTERACTION_LOGGED` | a note or interaction is added to a customer |
| `BUSINESS_RECORD_UPDATED`, `BUSINESS_RECORD_VOIDED` | a ledger record changes state or is voided with a reason |
| `ACCOUNT_DELETED`, `ACCOUNT_RESTORED` | a customer moves to the trash bin or comes back |
| `TASK_HANDOFF`, `TASK_COMPLETED` | work is routed to a person or team, or finished |
| `CSV_EXPORT` | the customer list is exported |
| `BACKUP_CREATED`, `BACKUP_RESTORED` | a snapshot is written or restored |
| `USER_UPDATED` | a user is created, has a tier changed, has credentials reset, or is deactivated |
| `BRANDING_UPDATED` | company name, logo or accent changes |

## Reading it

`get_audit_logs` is limited to `IT_ADMIN` and `OWNER`. It filters by action, by start timestamp and by a free-text match across actor, target and details, and returns the newest rows first. The interface shows it as a table with the actor, tier, action, target and workstation.

## Append-only, with an honest caveat

The application never issues an `UPDATE` or a `DELETE` against `audit_logs`. There is no purge, no retention window and no edit path in the UI or the router. The audit write happens in the same request as the change, right after the change's transaction commits. A change that fails leaves no entry. If the process dies between the commit and the audit write, the change is there without its entry; the window is one function call wide, and nothing closes it.

That is append-only behaviour, not tamper evidence. The log is a table in the same SQLite file as everything else. Someone with the file and a SQLite client can rewrite it, and nothing in the schema would notice. Making it tamper-evident would need a hash chain or an external sink, and the project does not have one.
