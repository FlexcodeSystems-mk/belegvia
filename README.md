<p><img src="assets/brand/logo-community.svg" alt="Belegvia Community" height="72"></p>

# Belegvia Community

E-Rechnungen, die stimmen.

Free, self-hosted software to create, check, send, receive and archive German e-invoices.
It covers what one company needs to meet the e-invoice duty.

## What it does

- Invoices, credit notes, corrections, partial and final invoices, and quotes
- ZUGFeRD (MINIMUM, BASIC WL, BASIC, EN 16931, EXTENDED) and XRechnung, as XML and as PDF/A-3 with embedded XML
- Charges and discounts on the whole invoice, service period, cash discount (Skonto), order, contract and project reference, attached files
- PDF in German or English; screens in German or English
- Every invoice is checked by its own rules and by the official KoSIT validator
- Check result sorted into format, content and business rule errors, with the consequence and a repair note; a check certificate as PDF per invoice
- ZUGFeRD: the visible PDF is compared with the data. A second validator can give a second opinion.
- A public check page without an account (`PUBLIC_CHECKER=1`, then `/check.html`)
- A check light in the entry form, presets for tax cases and payment terms, labour share for trades (section 35a EStG)
- An inbox for the receiving side, bulk approval, internal notes, a warning for gaps in the invoice numbers
- Sales report by month, customer, service and tax; exchange rates for foreign currency
- Quote, order confirmation and delivery note as PDF; hours that become invoices; price lists; purchase orders compared with bills
- Made for phones: bottom bar, entry form in steps, cards instead of tables, installable on the home screen
- Tax cases: standard rates, reverse charge, EU deliveries, exports, exempt and out-of-scope sales, line discounts. The exemption reason is printed on the PDF.
- Sending by download or through your own SMTP server
- Receiving by upload of XML or PDF and by pasted email. The original file is kept unchanged.
- Rejecting a received invoice with a reason and a reply for the supplier
- Hash-chain archive with audit export and a check of the chain
- Contacts, products, open items, GiroCode, CSV export and import
- Import of contacts and products from CSV files of other tools, with a preview
- Sign-in with roles, invitations, second factor, sign-in limits
- One company, up to three users, no invoice limit, no end date

## What it does not do

The hosted edition adds automation, team controls, integrations and operation:
recurring invoices, reminders, bank import and SEPA files, DATEV export, Peppol, a company mailbox,
a supplier portal, AI reading of plain PDFs, custom fields, API keys, webhooks, a sales pipeline, several companies,
approval by mail link, a duplicate warning, an export for tax audits, a generated procedure documentation,
a free seat for the tax adviser, inbox sorting, a monthly check report and a customer portal.
None of that code is in this repository, neither on the server side nor in the browser files.

Both editions use the same data format. A company can move its data to the hosted edition without conversion.

## Run it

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
- `REQUIRE_EMAIL_CONFIRMATION=1` so a new account must confirm its address by mail before it can send or invite
- `SECURITY_CONTACT` to answer at `/.well-known/security.txt`
- `TRUST_PROXY=1` behind a reverse proxy
- `SESSION_DAYS` (default 30), `LOGIN_MAX_ATTEMPTS` (default 5)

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

## Limits you should know

- The PDF output passes the Mustang validator (veraPDF) as PDF/A-3. It carries no certificate from a testing body.
- MINIMUM and BASIC WL are not invoices in the sense of the German e-invoice duty. The app says so when you choose them.
- A final invoice lists each partial payment with its net and tax share. Have your tax adviser confirm the layout for your case.
- Accessibility: an automated scan finds no problems. No test with a screen reader was made.
- You are responsible for your tax and archive duties. This software is a tool, not tax advice.
- A server with `NODE_ENV=production` belongs behind a reverse proxy that serves HTTPS.

## Responsibility and liability

You run this software yourself, on your own responsibility. The people who publish it do not operate your server,
do not see your data and do not check your invoices. In particular you are responsible for:

- the content, the tax treatment and the timely sending of every invoice, also when a check in the software reports no error
- meeting the rules that apply to you (e-invoice duty, VAT, bookkeeping, retention periods, data protection)
- security, updates, access rights and backups of your installation

The software is provided "as is", free of charge and without any warranty. To the extent permitted by law,
Codentia Technologies LLC and the contributors are not liable for any damage from the use of the software or from not
being able to use it, including wrong or rejected invoices, tax claims, penalties, lost data and lost profit.
Liability that the law does not allow to be excluded, for example for intent, stays unaffected.
Sections 15 to 17 of the GNU General Public License, version 3, which are part of the licence, apply.

A passed check, also by the official KoSIT validator, says that a file follows the technical rules. It does not say that
the invoice is correct for tax purposes. When in doubt, ask a tax adviser.

## Licence

Copyright (C) 2026 Codentia Technologies LLC, Cairo, Egypt.

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU Lesser General Public License, version 3, as published by the Free Software Foundation.
It comes without any warranty. See `LICENSE`.

If you pass on the program or a changed version of it, the licence requires you to pass on the source code of the
Belegvia parts under the same licence. Running it on your own server, also for others, does not trigger that duty.

Third-party parts keep their own licences. See `legal/` and `THIRD-PARTY-NOTICES.txt` (written by `npm run license-check`).
The official validator and its rule sets are downloaded at install time and are not part of this repository.

## Contributing

Contributions are welcome. So that the project can keep offering a hosted edition, contributors are asked to agree to
`CONTRIBUTING.md` before a change is merged.
