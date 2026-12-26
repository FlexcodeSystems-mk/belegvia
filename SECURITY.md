# Security

## Reporting a problem

Please do not open a public issue for a security problem.

Report it [privately on GitHub](https://github.com/FlexcodeSystems-mk/belegvia/security/advisories/new), or send it to **hello@belegvia.io** with the word "Security" in the subject. Say what you found, how to reproduce it, and which version or commit you tested. You will get an answer within five working days.

We ask for 90 days to fix a problem before details are published. We name reporters in the release notes if they wish.

## What counts

- Reading or changing another company's data
- Getting past sign-in, roles or the approval step
- Running code in another user's browser (the pages send a content security policy; a way around it counts)
- Changing an archived file or the archive log without the check noticing
- Making the server fetch addresses it should not reach

## Running your own server

- Set `REQUIRE_EMAIL_CONFIRMATION=1` when sign-up is open to the public.
- Set `TRUST_PROXY=1` behind a reverse proxy, so the login limit sees the real caller.
- Set `SECURITY_CONTACT` to your address. The server then answers at `/.well-known/security.txt`.
- Keep the data folder and the database backups private. They hold every invoice.
- Run `npm audit` regularly, or keep the weekly workflow in this repository switched on.

## Supported versions

Fixes go into the newest release only.
