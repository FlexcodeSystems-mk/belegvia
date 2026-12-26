<p align="center"><img src="assets/brand/logo-community.svg" alt="Belegvia Community" height="72"></p>

<h1 align="center">Belegvia Community: open source e-invoicing for XRechnung and ZUGFeRD</h1>

<p align="center"><strong>Free, self-hosted e-invoice software for one company.</strong><br>
Create, check, send, receive and archive German e-invoices (EN 16931) on your own server.</p>

<p align="center">
<a href="LICENSE"><img alt="Licence: LGPL-3.0" src="https://img.shields.io/badge/licence-LGPL--3.0-0b5552"></a>
<a href="https://github.com/FlexcodeSystems-mk/belegvia/actions/workflows/ci.yml"><img alt="Checks" src="https://github.com/FlexcodeSystems-mk/belegvia/actions/workflows/ci.yml/badge.svg"></a>
<img alt="Node.js 22 or newer" src="https://img.shields.io/badge/node-22%2B-0b5552">
</p>

<p align="center"><a href="https://belegvia.io/en/community/">Website</a> · <a href="#quick-start">Quick start</a> · <a href="#features">Features</a> · <a href="#deutsch">Deutsch</a> · <a href="SUPPORT.md">Support</a> · <a href="SECURITY.md">Security</a> · <a href="DISCLAIMER.md">Responsibility</a></p>

![Overview of open items and turnover](docs/images/dashboard.webp)

## Why Belegvia

German companies must be able to receive e-invoices since 2025 and have to issue them from 2027 or 2028.
Belegvia Community covers that duty for one company:

- **Free of charge.** No licence fee, no invoice limit, no end date, no account with us.
- **Checked before it leaves.** Every invoice runs through the official KoSIT validator, the one public authorities use.
- **Your data stays with you.** The program runs on your server and sends nothing to us.
- **Open source.** Read it, change it, audit it. LGPL, version 3.

![Result of a check, with the consequence and how to repair it](docs/images/check.webp)

## Quick start

With Docker (starts the app and PostgreSQL):

```bash
git clone https://github.com/FlexcodeSystems-mk/belegvia.git
cd belegvia
cp .env.example .env        # set POSTGRES_PASSWORD, PUBLIC_APP_URL and SETUP_TOKEN
docker compose up -d --build
```

The app listens on 127.0.0.1:3000. Put a reverse proxy with TLS in front of it.

Without Docker:

Needs Node.js 22 or newer and Java 21 or newer (for the official validator).

```
npm ci
npm test
npm start
```

Open http://127.0.0.1:3000 and create the company. After the first company, sign-up is closed.

Settings, all optional:

- `PORT`, `HOST`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_SECURE=1` to send invoices and password mails
- `PUBLIC_APP_URL` for links in mails. Required with `NODE_ENV=production`.
- `DATABASE_URL` to keep the data in PostgreSQL instead of files (one row per record; only changed rows are written)
- `REQUIRE_EMAIL_CONFIRMATION=1` so a new account must confirm its address by mail before it can send or invite (takes effect once mail is set up)
- `SETUP_TOKEN` so that only someone who knows this code can create the company
- `PUBLIC_CHECKER=1` for the public check page
- `SECURITY_CONTACT` to answer at `/.well-known/security.txt`
- `TRUST_PROXY=1` behind a reverse proxy
- `SESSION_DAYS` (default 30), `LOGIN_MAX_ATTEMPTS` (default 5)

## Features

### Create

- Invoices, credit notes, corrections, partial and final invoices, and quotes
- ZUGFeRD (MINIMUM, BASIC WL, BASIC, EN 16931, EXTENDED) and XRechnung, as XML and as PDF/A-3 with embedded XML
- Charges and discounts on the whole invoice, service period, cash discount (Skonto), order, contract and project reference, attached files
- PDF in German or English; screens in German or English
- Quote, order confirmation and delivery note as PDF; hours that become invoices; price lists; purchase orders compared with bills
- Tax cases: standard rates, reverse charge, EU deliveries, exports, exempt and out-of-scope sales, line discounts. The exemption reason is printed on the PDF.

### Check

- Every invoice is checked by its own rules and by the official KoSIT validator
- Check result sorted into format, content and business rule errors, with the consequence and a repair note; a check certificate as PDF per invoice
- ZUGFeRD: the visible PDF is compared with the data. A second validator can give a second opinion.
- A public check page without an account (`PUBLIC_CHECKER=1`, then `/check.html`)
- A check light in the entry form, presets for tax cases and payment terms, labour share for trades (section 35a EStG)

### Receive and archive

- An inbox for the receiving side, bulk approval, internal notes, a warning for gaps in the invoice numbers
- Receiving by upload of XML or PDF and by pasted email. The original file is kept unchanged.
- Rejecting a received invoice with a reason and a reply for the supplier
- Hash-chain archive with audit export and a check of the chain

### Work with it

- Sales report by month, customer, service and tax; exchange rates for foreign currency
- Made for phones: bottom bar, entry form in steps, cards instead of tables, installable on the home screen
- Sending by download or through your own SMTP server
- Contacts, products, open items, GiroCode, CSV export and import
- Import of contacts and products from CSV files of other tools, with a preview
- Sign-in with roles, invitations, second factor, sign-in limits
- One company, up to three users, no invoice limit, no end date

## Community and Cloud

| | Community | Cloud |
|---|:---:|:---:|
| XRechnung and ZUGFeRD, create and receive | ✓ | ✓ |
| Official KoSIT check before sending | ✓ | ✓ |
| Archive with a hash chain | ✓ | ✓ |
| Number of invoices | no limit | see plans |
| Users | up to 3 | see plans |
| Runs on | your server | our server in Germany |
| Updates and backup | you | included |
| DATEV export, reminders, recurring invoices | | ✓ |
| Bank import and SEPA files | | ✓ |
| API keys, webhooks, approvals, several companies | | ✓ |
| Price | free | [see prices](https://belegvia.io/en/pricing/) |

None of the Cloud code is in this repository, neither on the server side nor in the browser files.
Both editions use the same data format, so a company can move to the hosted edition without conversion.

## Before a server goes live

```bash
cp .env.example .env        # then fill it in
npm run preflight           # says what blocks going live and what is only a warning
npm run check-all           # types, tests, PDF/A-3, browser run, known vulnerabilities
```

With Docker: `docker compose up -d --build` starts the app and PostgreSQL (set `POSTGRES_PASSWORD` in `.env`).
The app listens on 127.0.0.1:3000; put a reverse proxy with TLS in front of it.

## Data and backup

`data/state.json` holds the records, `data/state.json.bak` the save before the last one, and `data/blobs/` every archived file once, named by its SHA-256.
Back up the whole `data/` folder. If `state.json` is damaged, the app refuses to start and names the backup file.

## Checks

```
npm test               # unit and API tests, with the official KoSIT validator
npm run format-check   # PDF/A-3 and the reduced ZUGFeRD profiles, with the Mustang validator (downloads it once)
npm run build && npm run browser-check   # a real browser: editor, receiving, import, every screen, English
npm run openapi        # writes docs/openapi.json from the routes
```

`npm test` also runs the database tests when `TEST_DATABASE_URL` points at an empty PostgreSQL database.
The browser check scans for accessibility problems when axe-core is present: `npm install --no-save axe-core`.
The same checks run on every push (`.github/workflows/ci.yml`), and once a week a workflow looks for known
vulnerabilities and for newer XRechnung rules.

The API is described in `docs/openapi.json`: every path with its purpose. Request and response fields are not described yet.

## Limits you should know

- The PDF output passes the Mustang validator (veraPDF) as PDF/A-3. It carries no certificate from a testing body.
- MINIMUM and BASIC WL are not invoices in the sense of the German e-invoice duty. The app says so when you choose them.
- A final invoice lists each partial payment with its net and tax share. Have your tax adviser confirm the layout for your case.
- Accessibility: an automated scan finds no problems. No test with a screen reader was made.
- A server with `NODE_ENV=production` belongs behind a reverse proxy that serves HTTPS.

## Responsibility and liability

Whoever runs this software is responsible for it: for the invoices, the taxes, the archive, data protection, security and
backups. It is provided free of charge, "as is" and without any warranty. To the extent permitted by law,
Codentia Technologies LLC and the contributors are not liable for damage from using it or from not being able to use it.
It is a tool and gives no tax or legal advice. The full text is in [DISCLAIMER.md](DISCLAIMER.md).

## Deutsch

Belegvia Community ist eine kostenlose, quelloffene E-Rechnungssoftware für den eigenen Server. Sie erstellt, prüft,
versendet, empfängt und archiviert XRechnung und ZUGFeRD für eine Firma mit bis zu drei Benutzern, ohne Rechnungslimit
und ohne Ablaufdatum. Jede Rechnung läuft vor dem Versand durch den amtlichen KoSIT-Validator. Die Oberfläche gibt es auf
Deutsch und Englisch. Mehr dazu: [belegvia.io/community](https://belegvia.io/community/).

## Contributing and support

Bug reports, ideas and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).
Questions: [SUPPORT.md](SUPPORT.md). Security problems: please follow [SECURITY.md](SECURITY.md) and do not open an issue.

## Licence

Copyright (C) 2026 Codentia Technologies LLC, Cairo, Egypt.

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU Lesser General Public License, version 3, as published by the Free Software Foundation.
It comes without any warranty. See `LICENSE`.

If you pass on the program or a changed version of it, the licence requires you to pass on the source code of the
Belegvia parts under the same licence. Running it on your own server, also for others, does not trigger that duty.

Third-party parts keep their own licences. See `legal/` and `THIRD-PARTY-NOTICES.txt` (written by `npm run license-check`).
The official validator and its rule sets are downloaded at install time and are not part of this repository.
