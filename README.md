# Indie Shelf

A place where indie games don't get lost.

In social feeds a new game is gone in a day or two. Here the people who made it add it, wherever it is published, and others can still find it later. No comments, no ratings, no rankings.

## Stack

Node.js, Express, TypeScript, SQLite and EJS pages rendered on the server.

## Run it locally

Needs Node.js 22 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:3100. To sign in, enter any email address: without a mail key the link is printed in the terminal.

To fill the shelf with example games, run `npm run seed -- you@example.com`. They are added to the account with that email address. Set `ADMIN_EMAIL` to the same address to try the admin page.

Settings are optional: copy `sample_env.txt` to `.env` to change them. The database is created in `data/` on the first start.

## Check the code

```bash
npm test
npm run typecheck
```
