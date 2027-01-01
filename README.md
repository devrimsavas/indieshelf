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

`npm run tidy` takes games off the shelf from the command line, or marks one as unfinished. How to use it is at the top of `src/tidy.ts`.

Settings are optional: copy `sample_env.txt` to `.env` to change them. The database is created in `data/` on the first start.

## Check the code

```bash
npm test
npm run typecheck
```

## Premiere Helper

`helper` holds a small Windows program in C#. In a premiere it gives the player's mouse and keys to the window of a Windows game, and to nothing else. The site hands out the finished file, `public/PremiereHelper.exe`. After a change, build it again with the .NET SDK and commit it:

```bash
dotnet build helper -c Release
cp helper/bin/Release/net48/PremiereHelper.exe public/
```

For the Microsoft Store, `helper/store/pack.py` makes the package. Raise `Version` in `helper/store/AppxManifest.xml` first.

To try it with a site on your own computer: `PremiereHelper.exe --site http://localhost:3100`

## Put it online

The site runs in Docker and only listens on `127.0.0.1:3100`. A Cloudflare Tunnel on the server forwards the domain to that address. The public address is set in `docker-compose.yml`.

On the server:

```bash
git clone https://github.com/devrimsavas/indieshelf.git
cd indieshelf
nano .env
docker compose up -d --build
```

`.env` needs these lines. The admin signs in at `/admin` with this email and password:

```
ADMIN_EMAIL=you@example.com
ADMIN_PASSWORD=at_least_12_characters
RESEND_API_KEY=re_your_api_key
MAIL_FROM=Indie Shelf <noreply@example.com>
```

To update: `git pull && docker compose up -d --build`. The database and the pictures are on the `indieshelf-data` volume and stay where they are.

### Backups

`scripts/backup.sh` saves the database and the pictures to `~/indieshelf-backups` while the site is running, and keeps the newest 14. Run it once by hand, then add the line at the top of the script to `crontab -e`. Copy the folder to another machine as well: a backup on the same server is lost together with it.

`scripts/restore.sh <folder>` puts a backup back.
