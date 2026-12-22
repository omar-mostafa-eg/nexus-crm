# Security model

This is what Nexus actually does, read from the code, and what it does not do. The second list matters as much as the first.

## Key hierarchy

```text
recovery key (24 chars, printed once)
   └── PBKDF2-HMAC-SHA256, fixed salt "NX-RECOVERY-V1"
        └── recovery KEK  ──decrypts──▶  recovery_wrapped_key
                                              │
master key (32 random bytes)  ◀───────────────┘
   ├── AES-256-GCM over the encrypted columns
   ├── AES-256-GCM over each backup file
   └── wrapped by DPAPI (machine scope) in workspace_config.wrapped_master_key

pairing key (32 random bytes)
   ├── AES-256-GCM over every LAN packet
   ├── wrapped by DPAPI (machine scope)
   └── SHA-256 hash stored for verification
```

The master key exists in memory while the workspace is open. The recovery key is the only thing that can rebuild it from a backup on a different machine, which is why the setup wizard asks the owner to store it somewhere other than the host PC.

## Field encryption

AES-256-GCM through Windows CNG. Each value is sealed into `[12-byte nonce][16-byte tag][ciphertext]` and stored as a BLOB.

| Column | Holds |
| :--- | :--- |
| `customers.contact_email_enc` | e-mail address |
| `customers.contact_phone_enc` | phone number |
| `customers.custom_slots_enc` | the four configurable customer attributes |
| `tasks.handoff_note_enc` | the pinned internal handoff note |
| `business_records.total_amount_enc` | record total |
| `business_records.items_json_enc` | line items |
| `interactions.body_enc` | interaction body |

Names, company labels, customer codes, statuses, timestamps and the audit log are plaintext, because the application searches, sorts and joins on them.

## Duplicate detection

`email_lookup_hash` and `phone_lookup_hash` are SHA-256 over the normalized value with a purpose-specific derivation. Creating a customer whose address already exists is caught by an indexed hash comparison instead of a scan over decrypted rows.

The trade-off is deliberate and worth stating: equal inputs produce equal hashes. Someone reading the file learns which customers share an address, though not what the address is.

## Credentials and sessions

- Passwords and PINs are stretched with PBKDF2-HMAC-SHA256 at 100,000 iterations over a 16-byte random salt per user, and compared in constant time.
- A successful sign-in mints a 32-byte random session token, held in memory on the host and sent with every call.
- Five failed attempts lock the account for 60 seconds and write `LOGIN_LOCKOUT`.
- The idle lock is enforced by the interface's own timer against the workspace's `idleTimeoutSec` (900 by default). When it expires the page calls `lock_session`, which revokes the token on the host and writes `SESSION_LOCKED`. Because the timer runs in the page, a caller that bypasses the interface is not idle-locked; the token itself has no server-side expiry.

## LAN traffic

Each `/api/rpc` request and response is sealed with the pairing key. The envelope carries a 16-byte nonce and a Unix timestamp; the host rejects anything more than 60 seconds off its own clock and remembers nonces for 120 seconds. Failures answer `403` with a generic message.

There is no TLS. `cpp-httplib` serves plain HTTP on `8443`, and the pairing key is the only credential. The seal protects packet contents; it does not hide that two machines are talking, how much, or when.

## Backups

A backup is the entire database, encrypted with the master key, prefixed with one JSON line: `{ version, createdAt, recoveryWrappedKey }`. Restoring requires the recovery key, which is stretched and used to unwrap the master key from the header. The header is not secret: it holds a wrapped key, not a key.

## What this design does not protect against

- **A local attacker with code execution.** DPAPI is used at machine scope, so any process on the host PC, as any user, can unwrap the master key. This is a deliberate trade for unattended service operation, and it means at-rest encryption protects the file, not the machine.
- **A database file plus a SQLite client.** The audit log is append-only in the application. It is not signed or chained, so a file-level editor can rewrite it.
- **Metadata.** Row counts, timestamps, names, statuses and file sizes are readable.
- **A stolen workstation.** A workstation holds no database, but a signed-in session and the pairing key live in its memory while it runs.
- **Phishing inside the office.** Tiers are enforced server-side on every action, but a valid credential is a valid credential.
- **Supply chain.** `third_party/` vendors SQLite, `nlohmann/json` and `cpp-httplib` as source files checked into the repository; their versions should be tracked and updated by hand.

The honest summary: this is a well-built small-business CRM with real field encryption, not a system designed against a determined attacker with access to the machine. For a regulator, read this page first.
