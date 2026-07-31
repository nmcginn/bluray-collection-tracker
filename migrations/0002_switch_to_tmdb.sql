-- Switch the collection's metadata source from OMDb to TMDB.
--
-- OMDb keyed rows by IMDb id and stored an IMDb rating; TMDB keys by its own
-- numeric movie id and reports its own rating. There is no offline mapping
-- between an IMDb id and a TMDB id, so the table is rebuilt rather than
-- backfilled: any rows added under the OMDb schema are dropped and those titles
-- have to be re-added through the app.
DROP INDEX IF EXISTS idx_movies_title;
DROP TABLE IF EXISTS movies;

CREATE TABLE movies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tmdb_id INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  year TEXT,
  rated TEXT,
  runtime TEXT,
  genre TEXT,
  director TEXT,
  actors TEXT,
  plot TEXT,
  poster_url TEXT,
  tmdb_rating TEXT,
  barcode TEXT,
  added_at TEXT NOT NULL
);

CREATE INDEX idx_movies_title ON movies(title);
