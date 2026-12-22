<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.svg">
    <img src="assets/header-light.svg" width="100%" alt="Nexus CRM, a customer database that stays in your browser">
  </picture>
</p>

**A customer database that runs in the tab. No account, no server, and the contact fields are ciphertext at rest.**

**[Open it →](https://omar-mostafa-eg.github.io/nexus-crm/)** then press **Open the demo workspace**. Six customers, a ledger, tasks and an audit log, seeded and encrypted, in about a second. The demo passphrase is printed on the lock screen (`nexus-demo`).

Nexus CRM is a working CRM for a small team: a shared customer directory, a Customer 360 page, a ledger per customer, task handoffs, five access tiers, and an append-only audit log. It is one static page. There is no backend to deploy: the data lives in your browser's `localStorage`, and contact details, notes and record amounts are encrypted with AES-256-GCM through the Web Crypto API before they are stored.

<p align="center"><img src="screenshots/desktop-customers.png" width="900" alt="The customer directory on a desktop browser"></p>

## Try it in a minute

1. Open the live link on a phone or a laptop.
2. Tap **Open the demo workspace**. The workspace seeds itself and unlocks.
3. Search for a customer, open one, log an interaction, add a record, hand off a task.
4. Go to **Settings → Acting as** and switch to `FRONTLINE`, then try to void a record or open the audit log. The refusal is written to the audit log, which you can read as `OWNER`.
5. Press **Lock**. The key leaves memory and the workspace asks for the passphrase again.

Nothing is sent anywhere. Open DevTools and look at `localStorage` to see the ciphertext.

<p align="center">
  <img src="screenshots/customer-360.png" width="49%" alt="A customer page: contact details, lifetime value, ledger and timeline">
  <img src="screenshots/settings.png" width="49%" alt="Settings: acting role, theme and accent, workspace, encryption, backup">
</p>
<p align="center"><img src="screenshots/mobile-customers.png" width="300" alt="The customer directory on a phone"></p>

The same page on a phone, and the two screens that carry the point: the Customer 360 view, where the contact details are decrypted for the signed-in tier, and Settings, where the tier, the masking switch and the backup live.

## What actually works

- **Workspace setup.** Name, currency (EGP, SAR, AED, USD, EUR), workflow preset and a passphrase. The passphrase derives the key; nothing is stored in the clear.
- **Unlock and lock.** The AES key is derived with PBKDF2-SHA256 (150,000 iterations, 16-byte salt) and kept only in memory. Locking drops it. An idle timer locks after ten minutes.
- **Customer directory.** Search across name, contact and code, six seeded customers, create new ones, sequential `NX-` codes, soft delete with a trash bin that ops and owners can restore from.
- **Customer 360.** Contact details decrypted for the signed-in user, lifetime value, record count, open tasks, a timeline of interactions, the ledger, and the tasks for that customer.
- **Interactions.** Notes, calls, meetings and emails, stored encrypted, stamped with who logged them and when.
- **Ledger.** Records with an amount and status, totals computed after decryption, and voiding with a reason (ops manager and above) that keeps the row visible and struck through.
- **Task handoffs.** A pinned, encrypted note, routed to a teammate, completed from the customer page or the Tasks tab, reassignable by team leads and above. Frontline staff can only route inside their own team.
- **Five tiers.** `FRONTLINE`, `TEAM_LEAD`, `OPS_MANAGER`, `IT_ADMIN`, `OWNER`. Every guard is a real check in the store, not a hidden button: the refusal path writes `CLEARANCE_DENIED` to the audit log.
- **Financial masking.** With masking on (the default), the `IT_ADMIN` sees `E£ ••••` where the owner sees the figure. Only the owner can turn it off.
- **Audit log.** Every action appends actor, role, action, target and detail. Readable by `IT_ADMIN` and `OWNER`.
- **Appearance.** Light, dark or auto, eight accent colours, and the choice persists per workspace.
- **Backup.** Export the workspace as one JSON file of ciphertext, and import it back. Without the passphrase the file is useless.
- **Phones.** Mobile-first: a bottom tab bar under 900px, a side rail above it. The whole thing is under 90 KB, no fonts or scripts fetched from anywhere.

## What is stubbed, and what is honestly not there

This is a single-page demo of the product, not a multi-user system. The gaps are real and worth stating plainly:

- **The tiers are not a security boundary.** They are enforced in the client, by the same code the user can read. Anyone with DevTools can switch the acting role. In a real deployment the guards belong on a server that the client cannot edit. The UI says so, and so does this README.
- **There are no accounts.** The six seeded people are rows in the workspace, not logins. "Acting as" is a demo control, not authentication.
- **The data is per browser.** One workspace per browser profile, in `localStorage`. No sync, no multi-device, no shared workspace between two people. Clearing site data deletes it; export a backup first.
- **Encryption is real but the threat model is small.** AES-256-GCM over contact fields, notes, record amounts and line items, with a key derived from the passphrase. It protects the stored JSON if someone reads the browser profile or a backup file. It does not protect against someone who has the passphrase, and it does not hide the customer names, codes, statuses and dates, which stay readable so the app can search and sort them.
- **Ledger items are one line.** Each record has a title and an amount. There is no multi-line basket, no tax, no invoice document.
- **No CSV import or export, no PDF, no printing.** The backup JSON is the only interchange format.
- **No real-time, no notifications, no email.** Tasks change when you change them.
- **The original Windows application is a different thing.** See below.

## Relationship to the original Nexus

There is a Windows desktop CRM called Nexus, a C++17 host with a WebView2 front end, built as a four-person course project led by [Omar Mohamed](https://github.com/Omar-Mohamad/Nexus-CRM-Project). I worked on that project's front end and its documentation.

This repository is a separate, from-scratch browser implementation of the same product idea: the shared directory, the five tiers, the audit log. It shares no code with that application and does not claim to be it. Where the two differ, this one is the smaller and simpler thing: one page, one browser, one user at a time. The original remains the team's work, at [Omar-Mohamad/Nexus-CRM-Project](https://github.com/Omar-Mohamad/Nexus-CRM-Project).

## How it is built

| Layer | Choice |
| :--- | :--- |
| Runtime | One static page, no build step, no framework, no dependencies |
| Rendering | Template strings and a single `render()` pass over a small state object |
| State | `localStorage`, one JSON document per workspace |
| Crypto | Web Crypto: PBKDF2-SHA256 (150,000 iterations) to derive a key, AES-256-GCM with a random 12-byte IV per value |
| Styling | One CSS file with custom properties; paper and ink, a serif display face, mono labels |
| Hosting | GitHub Pages, straight from the repository root |

```
index.html      the page shell
styles.css      design tokens, layout, components
app.js          crypto, storage, permissions, views, events (about 800 lines)
assets/         header pair and the icon
screenshots/    captures of the running app
```

## Run it locally

Any static file server works:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` straight from disk also works in most browsers, but a local server is closer to how it is served.

## Licence

The code in this repository is mine, © 2026 Omar Mostafa. The header artwork belongs to the identity system used across my repositories. The Nexus name and the original application belong to the team that built it; this repository is an independent implementation of the idea, published as a portfolio piece.
