# Contributing

Thank you for helping. This page says how a change gets in.

## Before you start

- **Bug:** open an issue with the version, the steps and what you expected. Never attach a real invoice: replace names, addresses and account numbers.
- **Larger change:** open an issue first, so the work is not done twice.
- **Security problem:** do not open an issue. Follow `SECURITY.md`.

## Making a change

1. Fork the repository and create a branch.
2. `npm ci`, then `npm test`. Node.js 22 and Java 21 are needed.
3. Add a test for what you change. A change to an invoice format needs a test with the official validator.
4. Run `npm run check-all`.
5. Open a pull request and fill in the template. Small, focused changes are reviewed first.

What we look for: one company must be able to issue, receive and archive legal e-invoices with this edition; nothing may weaken the
archive, the sign-in or the checks; texts exist in German and English and are written in plain words.

## Contributor agreement

The project is published under the LGPL, version 3. The maintainer, Codentia Technologies LLC, Cairo, Egypt, also offers an
enterprise edition under a separate licence. For this to work, each contributor agrees to the following in the pull request:

1. **Origin.** I wrote the contribution myself, or I have the right to submit it, including the permission of my employer where that is needed.
   I have named every part that comes from someone else, with its licence.
2. **Licence to everyone.** I license the contribution under the LGPL, version 3.
3. **Licence to the maintainer.** I also grant the maintainer a perpetual, worldwide, non-exclusive, free and irrevocable right to use, change,
   publish and sublicense the contribution, also under other terms, including a licence to patents of mine that the contribution necessarily uses.
4. **I keep my rights.** I remain the author and may use my contribution elsewhere as I like.
5. **No warranty.** I provide the contribution as is. I owe no support for it.
6. **Public record.** My contribution and the name and address in my commits are public and stay in the project history.

To agree, keep this line in your pull request:

> I have read the contributor agreement in CONTRIBUTING.md and agree to it.

A pull request without this line is not merged. The free edition stays free: what is published here under the LGPL cannot be taken back.
