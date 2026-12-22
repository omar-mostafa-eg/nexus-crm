<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.svg">
    <img src="assets/header-light.svg" width="100%" alt="Nexus CRM, a local-first encrypted CRM for Windows">
  </picture>
</p>

**A customer database that stays in the office. The sensitive fields are encrypted one by one, and every action is written down.**

Nexus is a CRM for Windows that a small team can run without a cloud account. One PC holds the database and serves the rest of the office over the local network. Contact details, notes, ledgers and backups are encrypted with AES-256-GCM through Windows CNG, the master key is wrapped by Windows DPAPI, five access tiers decide who can see and change what, and an audit log records who did it.

I built this with Omar Mohamed, who led the project. This repository is my documentation of the work. The source code lives in the team's original repository, which stays canonical: [Omar-Mohamad/Nexus-CRM-Project](https://github.com/Omar-Mohamad/Nexus-CRM-Project).

`1.0.0` · Windows 10/11 (64-bit) · no cloud account, no subscription, no telemetry

<p align="center"><img src="screenshots/01-deployment%20(4).png" width="880" alt="First run: choosing whether this PC is the host, a workstation, or standalone"></p>

First run on a clean PC: one office machine becomes the host, the others pair with it. Captured from the app's own `ui/` folder.

## What it is

The customer list is shared property, not a set of personal books. Any employee with the right tier can search the whole directory, open a customer and see the full history, then go back to the search. Nobody "owns" a customer, so a call that arrives while the account manager is out still gets answered.

Each customer has a **Customer 360 workspace**: contact details, custom attribute slots, an interaction log, and a ledger of business records that follows the company's workflow preset (orders, subscriptions, projects, services or quotes). Totals and line items are encrypted, and the ledger shows the figures in the workspace's single currency.

Work that cannot be finished on the spot becomes a **task with a handoff**: a pinned internal note, routed to a teammate, a team lead or an ops manager, with escalation, reassignment and notifications. Every record carries a stamp of who handled it last and when.

Five tiers separate the front desk from the owner, an append-only audit log records sign-ins, refusals, edits and backups, and everything runs offline on the office LAN.

## How it runs

![How Nexus runs: workstations pair with one host PC over the LAN, and the host holds the database and the encryption engine](assets/architecture.svg)

There is one native process. It is a C++17 Win32 shell that hosts the interface in Microsoft Edge WebView2 and answers calls from it. On the host PC the same process also listens on TCP `8443` for paired workstations.

| Mode | What it does |
| :--- | :--- |
| **Host** | Creates the workspace, holds `%ProgramData%\Nexus\nexus.db`, and accepts paired workstations on the LAN. |
| **Workstation** | No local database. Sends each call to the host's IP and port, sealed with the shared pairing key. |
| **Standalone** | Host and workstation in one process, bound to `127.0.0.1`, for a single desk or a trial. |

The interface is not a web app on a server. WebView2 maps the virtual host `https://nexus.local` to the `ui/` folder, so the page loads from disk with no network request, and `branding.nexus.local` serves the uploaded company logo. Every action crosses one bridge: `{ requestId, sessionToken, action, payload }` in, `{ requestId, ok, error, data }` back. There are 41 actions in the router, from `login_password` and `search_customers` to `get_customer_360`, `handoff_task`, `export_csv` and `restore_backup`.

## The encryption model

| Layer | Mechanism | Where |
| :--- | :--- | :--- |
| Field encryption | AES-256-GCM via Windows CNG, 32-byte key, 12-byte nonce, 16-byte tag, stored as `[nonce][tag][ciphertext]` | `src/core/CryptoEngine.cpp` |
| Master key | 32 random bytes at setup, wrapped with DPAPI machine scope and stored in `workspace_config.wrapped_master_key` | `CryptoEngine::dpapiProtect` |
| Recovery key | 24 characters from a 32-symbol alphabet (no `I`, `O`, `0`, `1`), stretched with PBKDF2 into a key that wraps the master key | `generateRecoveryKey`, `deriveRecoveryKek` |
| Passwords and PINs | PBKDF2-HMAC-SHA256, 100,000 iterations, 16-byte per-user salt, constant-time comparison | `Config.hpp`, `hashSecret` |
| LAN packets | The whole request and response sealed with the pairing key, 16-byte nonce, 60-second timestamp window, nonce replay cache | `src/net/ApiRouter.cpp` |
| Backups | The SQLite file encrypted as one AES-256-GCM blob, with a JSON header carrying the recovery-wrapped key so another PC can restore it | `CrmService::createBackup` |

**What gets encrypted.** `contact_email_enc`, `contact_phone_enc`, `custom_slots_enc`, `handoff_note_enc`, `total_amount_enc`, `items_json_enc` and the interaction `body_enc`. Names, company labels, customer codes, statuses and timestamps stay readable, because the app searches, sorts and links on them.

**Duplicate detection without decrypting.** E-mail and phone also get a deterministic lookup hash (`sha256` over the normalized value with a purpose salt). Creating a customer with an address that already exists is caught by comparing hashes, not by scanning decrypted rows.

**What it does not do.** These are worth knowing before trusting the design:

- DPAPI is used at **machine** scope (`CRYPTPROTECT_LOCAL_MACHINE`), so any process running on that PC as any user can unwrap the master key. It protects a database file that leaves the machine, not a machine someone already has code execution on.
- The lookup hashes are deterministic. Two customers with the same e-mail produce the same hash, so equality leaks to anyone reading the file.
- LAN traffic is plain HTTP with sealed bodies. Packet contents are protected, packet sizes, timing and addresses are not. There is no TLS and no certificate: the pairing key is the whole of the trust.
- The audit log is append-only in the application, which never issues an `UPDATE` or `DELETE` against it. It is not tamper-evident: someone holding the `.db` file and a SQLite client can rewrite history.

## Five access tiers

| Tier | Can do | Cannot do |
| :--- | :--- | :--- |
| `FRONTLINE` | Search and open any customer, log interactions, create and edit customers, open records, complete their own tasks, hand work to their own team | Route a task to another team, see the trash bin, void a record, reach the audit log or user administration |
| `TEAM_LEAD` | Everything above, plus team overview for their own team and task reassignment | Void records, delete customers, manage users, read the audit log |
| `OPS_MANAGER` | Team overview across teams, void business records, soft-delete and restore customers, CSV import and export | Manage users, read the audit log, create or restore backups |
| `IT_ADMIN` | User administration, workspace settings and branding, backups and restores, the audit log | Assign the `OWNER` or `IT_ADMIN` tier, deactivate the last owner, see money when masking is on |
| `OWNER` | Everything, including the financial masking switch itself | Nothing in the app; the last active owner cannot be deactivated or demoted |

Financial masking is a workspace setting, on by default. When it is on, `IT_ADMIN` sees totals as `E£ ••••` while the owner, ops managers and the front desk see the figures. Two guards sit behind the tier table: nobody can assign a tier at or above their own, and the last active owner is protected from demotion and deactivation. Every refused attempt is written to the audit log as `CLEARANCE_DENIED`.

<p align="center"><img src="screenshots/02-branding%20(4).png" width="880" alt="Branding step: company name, currency, logo upload, eight brand accents and a live preview"></p>

Setup step two: the workspace is co-branded with the company's own name, logo and accent, and Nexus stays visible as the platform underneath.

## The audit log

One table, ten columns, no updates: `timestamp`, `actor_id`, `actor_name`, `actor_role`, `action`, `target_type`, `target_id`, `workstation_ip`, `details`, plus the row id. Every write goes through a single `writeAudit` call, so the actor, their tier and the workstation address are recorded by the server, not by the client.

The vocabulary covers sign-in and lockout (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_LOCKOUT`, `SESSION_LOCKED`), refusals (`CLEARANCE_DENIED`), customer and record work (`CUSTOMER_CREATED`, `CUSTOMER_UPDATED`, `INTERACTION_LOGGED`, `BUSINESS_RECORD_UPDATED`, `BUSINESS_RECORD_VOIDED`, `ACCOUNT_DELETED`, `ACCOUNT_RESTORED`), task routing (`TASK_HANDOFF`, `TASK_COMPLETED`), data movement (`CSV_EXPORT`, `BACKUP_CREATED`, `BACKUP_RESTORED`) and administration (`USER_UPDATED`, `BRANDING_UPDATED`). Reading it is limited to `IT_ADMIN` and `OWNER`, with filters by action, date and free text.

## The rest of the app

- **Customer 360**, with instant search, recently accessed customers per employee, and a shared directory instead of assigned books.
- **Optimistic concurrency.** Every customer and task carries a `version`; an edit sends the version it read and is rejected if someone else got there first.
- **Sequential customer codes** in the `NX-` series, generated from the highest existing code.
- **Five workflow presets** (orders, subscriptions, projects, services, quotes), each with its own statuses and KPIs.
- **Five currencies** (`EGP`, `SAR`, `AED`, `USD`, `EUR`), one per workspace, applied to every total and export.
- **Soft delete with a 30-day trash bin**, restorable by ops or the owner.
- **CSV import and export.** Import maps columns and skips duplicates; export neutralizes spreadsheet formula injection by prefixing `=`, `+`, `-`, `@`, tab and carriage return with an apostrophe.
- **Encrypted backups** written beside the database, restorable on another PC with the recovery key.
- **Bilingual interface**, English and Arabic with a real RTL layout, light and dark themes, eight accent colours, company logo upload capped at 256 px, and keyboard shortcuts (`/`, `N`, `1`, `2`, `3`, `Esc`). No external fonts, scripts or CDNs: the page makes no network request of its own.

<p align="center"><img src="screenshots/03-workflow%20(4).png" width="880" alt="Workflow step: five business presets, four custom customer attributes and optional sample data"></p>

Setup step three: the preset decides each customer's KPIs, ledger and record form. The same screen in Arabic, right to left:

<p align="center"><img src="screenshots/04-arabic%20(4).png" width="880" alt="The same setup screen in Arabic, laid out right to left"></p>

## Stack

| Layer | Technologies |
| :--- | :--- |
| Shell and IPC | C++17, Win32, Microsoft Edge WebView2 (`WebView2LoaderStatic.lib`) |
| Storage | SQLite 3 (WAL, parameterized statements, savepoint-backed nested transactions, `ensureColumn` migrations) |
| Cryptography | Windows CNG (`bcrypt.lib`), Windows DPAPI (`crypt32.lib`) |
| Network and JSON | `cpp-httplib`, `ws2_32.lib`, `nlohmann/json` |
| Interface | HTML5, CSS3 (`tokens.css`, `app.css`), vanilla JavaScript (`bridge.js`, `state.js`, `views.js`) |
| Build and packaging | CMake, MSVC x64 with the static CRT, Inno Setup 6 |

About 11,000 lines: 5,000 of C++ across six modules, 3,900 of JavaScript and 1,800 of CSS.

## Run it

Nexus is a Windows application. It needs Windows 10 or 11 (64-bit) and the WebView2 runtime, which ships with current Windows and is checked by the installer.

**From the built installer.** The original repository carries a compiled `NexusSetup.exe` at `installer/Output/`. Run it as administrator, and on the host PC allow the inbound firewall rule for TCP `8443` on private networks. The build is not code-signed, so SmartScreen will ask for confirmation. Keep the recovery key and pairing key the setup wizard prints: the recovery key is the only way to restore a backup on another machine.

**From source.** You need Visual Studio with the C++ workload and CMake tools, plus Inno Setup 6 for the installer.

```powershell
cmake -S . -B build -A x64
cmake --build build --config Release

$iscc = @(
  "${env:ProgramFiles}\Inno Setup 6\ISCC.exe",
  "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
& $iscc installer\nexus_setup.iss
```

Runtime data lives in `%ProgramData%\Nexus`: `nexus.db`, the `branding` folder and the `backups` folder. Installer upgrades leave it in place.

## What is in this repository

```text
nexus-crm/
├── README.md
├── LICENSE
├── assets/
│   ├── header-light.svg      the header above, light
│   ├── header-dark.svg       the same header for dark mode
│   └── architecture.svg      the diagram in "How it runs"
├── docs/
│   ├── architecture.md       process model, IPC, schema, transactions
│   ├── security.md           key hierarchy, field encryption, what it does not protect
│   ├── access-control.md     the tier matrix and the guards behind it
│   └── audit-log.md          the table, the action vocabulary, how to read it
└── screenshots/              first-run setup, captured from ui/
```

## How the claims here were checked

Every technical statement above comes from the original repository's code or its README, not from memory. The short version:

| Claim | Where it was checked |
| :--- | :--- |
| AES-256-GCM, 12-byte nonce, 16-byte tag, 32-byte key | `src/core/CryptoEngine.cpp`, packet layout comment and `BCRYPT_CHAIN_MODE_GCM` setup |
| DPAPI machine scope, master and pairing keys wrapped | `CryptoEngine.cpp` `CryptProtectData` flags; `workspace_config` columns |
| PBKDF2 100,000 iterations, 5 attempts, 60-second lockout, 900-second idle | `src/core/Config.hpp` |
| Recovery key shape and stretching | `generateRecoveryKey`, `deriveRecoveryKek` |
| Encrypted column list | `src/core/Database.cpp` schema |
| Tier guards, masking, last-owner protection, role-scoped user lists | `src/core/AuthManager.cpp`, `src/core/CrmService.cpp`, `src/net/ApiRouter.cpp` |
| Audit table and its append-only use | `Database.cpp` schema, `AuthManager::writeAudit`, no `UPDATE` or `DELETE` on `audit_logs` |
| LAN sealing, nonce and 60-second window | `src/net/ApiRouter.cpp`, `/api/rpc` handler |
| WebView2 virtual host, IPC envelope, shutdown drain | `src/main.cpp` |
| Static CRT, linked libraries | `CMakeLists.txt` |

The screenshots are the real interface, rendered from the app's own `ui/` folder in a browser. The data views need the Windows host and its database, so what you see here is the first-run setup, which is the part that renders without one.

## Team

Nexus was a four-person course project at the Faculty of Computers and Information Technology, Innovation University. The original repository is Omar Mohamed's, and he led the build.

| Member | Contribution |
| :--- | :--- |
| **Omar Mohamed** (listed in the original README as Omar Wahba) | Team lead. Security and encryption, database, API router, LAN RPC, admin services, build scaffold. |
| **Omar Fouad** | Customer services, Customer 360 ledgers, tasks and notifications, CSV import and export. |
| **Mazen Abd El Moaty** | Frontend design system, app shell, onboarding, Customer 360 interface, RTL and responsive layouts. |
| **Omar Mostafa** *(me)* | Frontend collaboration with Mazen, the presentation deck, the original repository README and the app documentation. |

This repository is my own write-up of the project: the documentation, the diagrams and the screenshots. It does not re-publish the source code.

## Licence

The original repository carries no licence file, so no open-source licence has been granted for the application or its source, and all rights to them stay with the team. Nothing here grants you a right to use, copy or redistribute the application.

The text, diagrams and screenshots in this repository are mine, © 2026 Omar Mostafa, and may be quoted with a link back. The interface they show belongs to the team.

Nexus is a course project, not a certified or audited security product. If you are handling customer data that a regulator cares about, have someone read `docs/security.md` first.
