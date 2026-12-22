# Architecture

Nexus is one Windows process with an embedded browser for its interface, a service layer behind a single message bridge, and SQLite underneath. There is no server component to deploy and no cloud dependency at runtime.

```text
Win32 window (src/main.cpp)
  └── WebView2  →  https://nexus.local  →  ui/index.html
        │  window.chrome.webview.postMessage(envelope)
        ▼
  ApiRouter  (src/net/ApiRouter.cpp)     41 actions, one dispatch table
        ├── AuthManager  (src/core/AuthManager.cpp)   sessions, tiers, audit
        ├── CrmService   (src/core/CrmService.cpp)    customers, ledgers, tasks, CSV, backups
        └── Database     (src/core/Database.cpp)      SQLite, schema, transactions
              └── CryptoEngine (src/core/CryptoEngine.cpp)   CNG, DPAPI
```

## Startup

1. The process resolves its data directory, `%ProgramData%\Nexus`, and opens `nexus.db`.
2. The schema is created if missing, then `ensureColumn` adds any column introduced since an older database was written. That is the whole migration story: additive columns with defaults, applied at every start, idempotent.
3. If the workspace is unconfigured the interface opens the three-step setup wizard; otherwise it opens the sign-in screen.
4. In host or standalone mode the LAN server starts on TCP `8443` and listens on `0.0.0.0`; in workstation mode it does not start at all.

## The bridge

The page never talks to the network. `ui/js/bridge.js` wraps every call into one envelope:

```json
{ "requestId": "req-12-1766...", "sessionToken": "...", "action": "search_customers", "payload": { "query": "nile" } }
```

The host replies with `{ requestId, ok, error, data }`. Calls carry a 15-second timeout and are matched back to the caller by `requestId`. The same envelope is used locally and across the LAN, which is why a workstation and the host share one code path.

## The LAN server

Workstations send the envelope as `POST /api/rpc` with the body `{ "packet": "<hex>" }`. The packet is the envelope sealed with the workspace pairing key (AES-256-GCM). The handler:

1. decrypts the packet, or answers `403` if the key is wrong;
2. rejects the request if the nonce is shorter than 16 bytes or the timestamp is more than 60 seconds away from the host clock;
3. keeps seen nonces for 120 seconds and answers `403` on a repeat;
4. dispatches the action, then seals the response with the same key.

`cpp-httplib` serves plain HTTP. The seal is what protects the body; see [security.md](security.md) for what that does and does not cover.

## Database

Ten tables: `teams`, `users`, `workspace_config`, `customers`, `tasks`, `business_records`, `recent_views`, `interactions`, `notifications`, `audit_logs`.

- WAL mode, foreign keys on, `CHECK` constraints on roles, currencies, statuses and record kinds.
- Every statement is prepared and bound; there is no string-built SQL with user values in it.
- Nested work runs inside `SAVEPOINT` blocks that release on success and roll back to the savepoint on failure, so a failed import or a failed user update does not leave half a change behind.
- Indexes cover the lookup hashes, task routing, records per customer and the audit timestamp.
- Customers carry `version` for optimistic concurrency: an edit submits the version it read and is rejected if the row has moved on.

## Data on disk

| Path | Contents |
| :--- | :--- |
| `%ProgramData%\Nexus\nexus.db` | the database, including wrapped keys |
| `%ProgramData%\Nexus\branding\` | the uploaded company logo, capped at 256 px |
| `%ProgramData%\Nexus\backups\` | `nexus_<unix>.bak` snapshots and temporary restore files |

Backups are produced with SQLite's online backup API into a temporary file, which is read into memory, encrypted with the master key and written as one JSON header line followed by ciphertext. Restore reverses it: the header's recovery-wrapped key is unwrapped with the recovery key, the master key comes out, and the database is decrypted into a temporary file before it replaces the live one.

## Shutdown

The Win32 message loop tracks in-flight bridge calls with a counter and a condition variable. On `WM_CLOSE` it sets a shutdown flag, stops accepting new calls, waits for the counter to reach zero, then releases the WebView and exits, so a call cannot land on a destroyed window.

## Packaging

CMake builds one executable against the static CRT (`MultiThreaded`), linking `WebView2LoaderStatic.lib`, `bcrypt`, `crypt32` and `ws2_32`. The result depends only on Windows system DLLs, which is what lets Inno Setup ship it without a redistributable. The installer checks for the WebView2 runtime by its product GUID and creates the firewall rule for `8443` on the host.
