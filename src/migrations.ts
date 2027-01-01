// Database schema, as an ordered list of steps. The database remembers how many
// it has run (PRAGMA user_version), so a new version of the app only runs the
// new ones. Never edit a step that is already live: add a new one at the end.
//
// All times are UTC ISO strings. Dates without a time are YYYY-MM-DD.
export const migrations: string[] = [
  `
  -- A user is also the creator shown on their games. The email is never public.
  CREATE TABLE users (
    id         INTEGER PRIMARY KEY,
    email      TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name       TEXT NOT NULL,
    name_key   TEXT NOT NULL UNIQUE,          -- normalised name, so "Devrim" and "devrim" clash
    slug       TEXT NOT NULL UNIQUE,
    role       TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL,
    last_login TEXT,
    blocked_at TEXT                           -- set = blocked, and all their games are hidden
  );

  -- Only hashes are stored: a leaked database cannot be used to sign in.
  CREATE TABLE login_tokens (
    token_hash TEXT PRIMARY KEY,
    email      TEXT NOT NULL COLLATE NOCASE,
    name       TEXT,                          -- name picked at sign-up, used when the account is created
    expires_at TEXT NOT NULL,
    used_at    TEXT
  );
  CREATE INDEX login_tokens_expiry ON login_tokens (expires_at);

  CREATE TABLE sessions (
    id_hash    TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX sessions_user ON sessions (user_id);
  CREATE INDEX sessions_expiry ON sessions (expires_at);

  CREATE TABLE genres (
    id   INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE
  );
  INSERT INTO genres (slug, name) VALUES
    ('action', 'Action'), ('adventure', 'Adventure'), ('platformer', 'Platformer'), ('puzzle', 'Puzzle'),
    ('retro', 'Retro'), ('simulation', 'Simulation'), ('sports', 'Sports'), ('strategy', 'Strategy');

  -- A game is public as soon as it is added. Only its pictures wait for approval.
  CREATE TABLE games (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    genre_id     INTEGER NOT NULL REFERENCES genres (id),
    slug         TEXT NOT NULL UNIQUE,
    title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
    summary      TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 120),
    about        TEXT NOT NULL DEFAULT '' CHECK (length(about) <= 5000),
    dev_status   TEXT CHECK (dev_status IN ('released', 'demo', 'in_development')),
    price_type   TEXT CHECK (price_type IN ('free', 'paid', 'name_your_price')),
    engine       TEXT CHECK (length(engine) <= 60),
    language     TEXT CHECK (length(language) <= 60),
    release_date TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    hidden_at    TEXT                         -- set by the admin
  );
  CREATE INDEX games_user ON games (user_id);
  CREATE INDEX games_genre ON games (genre_id);
  CREATE INDEX games_created ON games (created_at DESC, id DESC);

  CREATE TABLE game_platforms (
    game_id  INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('web', 'windows', 'mac', 'linux', 'android', 'ios')),
    PRIMARY KEY (game_id, platform)
  ) WITHOUT ROWID;
  CREATE INDEX game_platforms_platform ON game_platforms (platform);

  CREATE TABLE game_links (
    id       INTEGER PRIMARY KEY,
    game_id  INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    store    TEXT NOT NULL CHECK (store IN ('itch', 'steam', 'google_play', 'github', 'website')),
    url      TEXT NOT NULL CHECK (url LIKE 'http://%' OR url LIKE 'https://%'),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (game_id, url)
  );
  CREATE INDEX game_links_store ON game_links (store);

  -- replaces_id: the approved picture stays public until its replacement is approved.
  CREATE TABLE screenshots (
    id            INTEGER PRIMARY KEY,
    game_id       INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    replaces_id   INTEGER REFERENCES screenshots (id) ON DELETE SET NULL,
    file          TEXT NOT NULL UNIQUE,
    width         INTEGER NOT NULL CHECK (width > 0),
    height        INTEGER NOT NULL CHECK (height > 0),
    position      INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reject_reason TEXT,
    created_at    TEXT NOT NULL,
    reviewed_at   TEXT,
    CHECK (status <> 'rejected' OR reject_reason IS NOT NULL)
  );
  CREATE INDEX screenshots_game ON screenshots (game_id, position);
  CREATE INDEX screenshots_status ON screenshots (status, created_at);

  -- Facebook and Instagram groups where creators share their games.
  CREATE TABLE social_groups (
    id       INTEGER PRIMARY KEY,
    name     TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    name_key TEXT NOT NULL UNIQUE,
    slug     TEXT NOT NULL UNIQUE,
    url      TEXT CHECK (url LIKE 'https://%')
  );
  CREATE TABLE game_groups (
    game_id  INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES social_groups (id) ON DELETE CASCADE,
    PRIMARY KEY (game_id, group_id)
  ) WITHOUT ROWID;
  CREATE INDEX game_groups_group ON game_groups (group_id);

  -- A user's private shelf.
  CREATE TABLE saved_games (
    user_id  INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    game_id  INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id)
  ) WITHOUT ROWID;
  CREATE INDEX saved_games_game ON saved_games (game_id);

  CREATE TABLE saved_creators (
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    creator_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    saved_at   TEXT NOT NULL,
    PRIMARY KEY (user_id, creator_id),
    CHECK (user_id <> creator_id)
  ) WITHOUT ROWID;
  CREATE INDEX saved_creators_creator ON saved_creators (creator_id);

  -- Complaints and feedback are read by the admin only.
  CREATE TABLE reports (
    id            INTEGER PRIMARY KEY,
    game_id       INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    user_id       INTEGER REFERENCES users (id) ON DELETE SET NULL,
    message       TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
    contact_email TEXT,
    created_at    TEXT NOT NULL,
    closed_at     TEXT
  );
  CREATE INDEX reports_open ON reports (created_at) WHERE closed_at IS NULL;
  CREATE INDEX reports_game ON reports (game_id);

  CREATE TABLE feedback (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER REFERENCES users (id) ON DELETE SET NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('idea', 'problem', 'other')),
    message       TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
    contact_email TEXT,
    created_at    TEXT NOT NULL,
    closed_at     TEXT
  );
  CREATE INDEX feedback_open ON feedback (created_at) WHERE closed_at IS NULL;

  -- The one place that decides what visitors may see.
  CREATE VIEW public_games AS
    SELECT g.* FROM games g JOIN users u ON u.id = g.user_id
    WHERE g.hidden_at IS NULL AND u.blocked_at IS NULL;

  CREATE VIEW public_screenshots AS
    SELECT s.* FROM screenshots s JOIN public_games g ON g.id = s.game_id
    WHERE s.status = 'approved';
  `,
  `
  -- A game filled in before signing in. It is published when the emailed link is used,
  -- also when the link is opened on another device.
  CREATE TABLE drafts (
    id_hash    TEXT PRIMARY KEY,
    form       TEXT NOT NULL,                 -- JSON GameInput
    pictures   TEXT NOT NULL,                 -- JSON Picture[]
    expires_at TEXT NOT NULL
  );
  ALTER TABLE login_tokens ADD COLUMN draft_hash TEXT REFERENCES drafts (id_hash) ON DELETE SET NULL;

  -- A picture is no longer shown once its replacement is approved.
  CREATE INDEX screenshots_replaces ON screenshots (replaces_id);
  CREATE VIEW current_screenshots AS
    SELECT s.* FROM screenshots s
    WHERE NOT EXISTS (SELECT 1 FROM screenshots n WHERE n.replaces_id = s.id AND n.status = 'approved');
  DROP VIEW public_screenshots;
  CREATE VIEW public_screenshots AS
    SELECT s.* FROM current_screenshots s JOIN public_games g ON g.id = s.game_id
    WHERE s.status = 'approved';
  `,
  `
  -- Groups and pages that tell people about Indie Shelf get a listing with a link.
  -- Someone asks for it with a link to the post, and the admin approves.
  ALTER TABLE social_groups ADD COLUMN about TEXT NOT NULL DEFAULT '';
  ALTER TABLE social_groups ADD COLUMN listed_at TEXT;      -- set = on the list
  CREATE INDEX social_groups_url ON social_groups (url COLLATE NOCASE);

  CREATE TABLE group_requests (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id    INTEGER REFERENCES social_groups (id) ON DELETE SET NULL,
    name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    url         TEXT NOT NULL CHECK (url LIKE 'https://%'),
    about       TEXT NOT NULL CHECK (length(about) BETWEEN 1 AND 160),
    post_url    TEXT NOT NULL CHECK (post_url LIKE 'https://%'),
    status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reject_reason TEXT,
    created_at  TEXT NOT NULL,
    reviewed_at TEXT,
    CHECK (status <> 'rejected' OR reject_reason IS NOT NULL)
  );
  CREATE INDEX group_requests_status ON group_requests (status, created_at);
  CREATE INDEX group_requests_user ON group_requests (user_id);
  `,
  `
  -- A group can have an emblem. It comes with the request, so it is approved together with the group.
  ALTER TABLE group_requests ADD COLUMN emblem TEXT;
  ALTER TABLE social_groups ADD COLUMN emblem TEXT;
  `,
  `
  -- Who asked for a sign-in link, so the admin can see who tried and never got in. Kept for 30 days.
  CREATE TABLE login_requests (
    email    TEXT PRIMARY KEY COLLATE NOCASE,
    asked_at TEXT NOT NULL,                   -- the last time
    times    INTEGER NOT NULL DEFAULT 1,
    sent     INTEGER NOT NULL CHECK (sent IN (0, 1)) -- 0 = the last email could not be sent
  ) WITHOUT ROWID;
  CREATE INDEX login_requests_asked ON login_requests (asked_at);
  `,
  `
  -- A link to a video on YouTube. Only a link: the site itself loads nothing from YouTube.
  ALTER TABLE games ADD COLUMN video TEXT CHECK (video LIKE 'https://www.youtube.com/watch?v=%');
  `,
  `
  -- How long one sitting takes, so people can look for something that fits the time they have.
  ALTER TABLE games ADD COLUMN session_length TEXT CHECK (session_length IN ('short', 'medium', 'long'));
  `,
  `
  -- Games that look for testers. The date is when the creator last said so; it runs out after 30 days.
  ALTER TABLE games ADD COLUMN testers_wanted_at TEXT;
  ALTER TABLE games ADD COLUMN test_note TEXT NOT NULL DEFAULT '' CHECK (length(test_note) <= 200);
  ALTER TABLE games ADD COLUMN test_url TEXT; -- where testers get the game, if not at its normal link
  CREATE INDEX games_testers ON games (testers_wanted_at) WHERE testers_wanted_at IS NOT NULL;

  -- What testers wrote. Only the creator of the game reads it. The admin sees an answer only if the creator reports it.
  CREATE TABLE test_answers (
    id          INTEGER PRIMARY KEY,
    game_id     INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    user_id     INTEGER REFERENCES users (id) ON DELETE SET NULL, -- empty if the tester was not signed in
    name        TEXT NOT NULL CHECK (length(name) <= 40),         -- what the tester typed, may be empty
    answers     TEXT NOT NULL CHECK (json_valid(answers)),        -- [[question, answer], ...], so old answers survive new questions
    comment     TEXT NOT NULL CHECK (length(comment) <= 3000),
    created_at  TEXT NOT NULL,
    read_at     TEXT,
    reported_at TEXT,
    closed_at   TEXT                                              -- the admin is done with the report
  );
  CREATE INDEX test_answers_game ON test_answers (game_id, id);
  CREATE INDEX test_answers_user ON test_answers (user_id);
  `,
  `
  INSERT INTO genres (slug, name) VALUES
    ('cards', 'Card Game'),
    ('educational', 'Educational'),
    ('fighting', 'Fighting'),
    ('horror', 'Horror'),
    ('interactive-fiction', 'Interactive Fiction'),
    ('racing', 'Racing'),
    ('rhythm', 'Rhythm'),
    ('role-playing', 'Role-playing'),
    ('shooter', 'Shooter'),
    ('survival', 'Survival'),
    ('visual-novel', 'Visual Novel'),
    ('other', 'Other');
  `,
  `
  -- When a game that is still being made should come out: a year, or a year and a month. A plan, so never an exact day.
  ALTER TABLE games ADD COLUMN planned_release TEXT CHECK (planned_release GLOB '2[0-9][0-9][0-9]' OR planned_release GLOB '2[0-9][0-9][0-9]-[01][0-9]');
  CREATE INDEX games_status ON games (dev_status, created_at DESC);
  `,
  `
  -- What others may do with a game, and whose name goes in the copyright line if it is not the nickname.
  ALTER TABLE games ADD COLUMN rights TEXT CHECK (rights IN ('reserved', 'open_source', 'creative_commons'));
  ALTER TABLE games ADD COLUMN rights_holder TEXT CHECK (length(rights_holder) BETWEEN 1 AND 80);
  `,
  `
  -- A creator can take a game off the site for a while. Kept apart from hidden_at, so nobody can undo what the admin hid.
  ALTER TABLE games ADD COLUMN away_at TEXT;
  DROP VIEW public_games;
  CREATE VIEW public_games AS
    SELECT g.* FROM games g JOIN users u ON u.id = g.user_id
    WHERE g.hidden_at IS NULL AND g.away_at IS NULL AND u.blocked_at IS NULL;

  -- How often a game's page was opened, and how often someone went on to the game. One row per game and day, and nothing about who it was.
  CREATE TABLE game_visits (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    day     TEXT NOT NULL,
    opened  INTEGER NOT NULL DEFAULT 0,
    went    INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game_id, day)
  ) WITHOUT ROWID;
  CREATE TABLE visits_started (since TEXT NOT NULL);
  INSERT INTO visits_started VALUES (date('now'));

  -- The email that a game is on the shelf goes out once. Games that are on it already do not get one.
  ALTER TABLE games ADD COLUMN shelf_mail_at TEXT;
  UPDATE games SET shelf_mail_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id IN (SELECT game_id FROM screenshots WHERE status = 'approved');
  `,
  `
  -- A few words the creator picks to describe a game. The key is the same for "Rogue-like" and "roguelike".
  CREATE TABLE game_tags (
    game_id  INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    key      TEXT NOT NULL,
    name     TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game_id, key)
  ) WITHOUT ROWID;
  CREATE INDEX game_tags_key ON game_tags (key);
  `,
  `
  -- News from the admin. The key is in the link that stops it, so nobody has to sign in for that.
  ALTER TABLE users ADD COLUMN news_off_at TEXT;
  ALTER TABLE users ADD COLUMN news_key TEXT;
  CREATE UNIQUE INDEX users_news_key ON users (news_key);
  CREATE TABLE letters (
    id         INTEGER PRIMARY KEY,
    subject    TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
    body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
    to_user    INTEGER REFERENCES users (id) ON DELETE CASCADE, -- empty for a letter to everybody
    created_at TEXT NOT NULL
  );
  CREATE TABLE letter_mails (
    letter_id INTEGER NOT NULL REFERENCES letters (id) ON DELETE CASCADE,
    user_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    sent_at   TEXT,
    tries     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (letter_id, user_id)
  ) WITHOUT ROWID;
  `,
  `
  -- A premiere: a game runs on its creator's computer and visitors play it from the browser. One per creator at a time.
  -- "state" holds who booked and what players wrote, as JSON. It is emptied when the creator clears the premiere away,
  -- and only the number of players stays.
  CREATE TABLE premieres (
    id         INTEGER PRIMARY KEY AUTOINCREMENT, -- an address that was shared must never lead to somebody else's premiere
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    game_id    INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    starts_at  TEXT NOT NULL,
    phase      TEXT NOT NULL CHECK (phase IN ('before', 'live', 'over', 'cleared')),
    state      TEXT,
    played     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    ended_at   TEXT
  );
  CREATE UNIQUE INDEX premieres_open ON premieres (user_id) WHERE phase <> 'cleared';
  CREATE INDEX premieres_game ON premieres (game_id);
  `,
];
