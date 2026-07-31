// Thin wrapper around The Movie Database (TMDB) API. Called only from Worker
// code so the key never reaches the browser. See CLAUDE.md — TMDB can
// search/fetch by title or its own numeric movie id, but cannot resolve a UPC
// barcode.

const BASE_URL = 'https://api.themoviedb.org/3';
// TMDB serves images from a separate CDN. The host and size slugs are stable
// (the /configuration endpoint exposes them, but fetching it on every call
// would double our request count for no benefit).
const POSTER_BASE_URL = 'https://image.tmdb.org/t/p/w500';

export class TmdbError extends Error {}

function posterUrl(path) {
  return path ? `${POSTER_BASE_URL}${path}` : null;
}

function yearOf(releaseDate) {
  return releaseDate ? releaseDate.slice(0, 4) : null;
}

async function callTmdb(env, path, params = {}) {
  if (!env.TMDB_API_KEY) {
    throw new TmdbError('TMDB API key is not configured');
  }

  const url = new URL(`${BASE_URL}${path}`);
  url.searchParams.set('api_key', env.TMDB_API_KEY);
  url.searchParams.set('language', 'en-US');
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new TmdbError('Could not reach TMDB');
  }
  if (!res.ok) {
    // TMDB sends errors like "Invalid API key: You must be granted a valid key."
    // as JSON alongside the 4xx status — surface them so failures are diagnosable.
    let detail;
    try {
      detail = (await res.json()).status_message;
    } catch {
      // non-JSON body; fall back to the status-only message
    }
    throw new TmdbError(
      detail
        ? `TMDB request failed (${res.status}): ${detail}`
        : `TMDB request failed (${res.status})`
    );
  }
  return res.json();
}

// Title search: returns lightweight candidates for the user to pick from,
// ordered by TMDB's own relevance/popularity ranking.
export async function searchTitles(env, title) {
  const data = await callTmdb(env, '/search/movie', {
    query: title,
    include_adult: 'false',
  });
  return (data.results || []).map((item) => ({
    tmdb_id: item.id,
    title: item.title,
    year: yearOf(item.release_date),
    poster_url: posterUrl(item.poster_path),
  }));
}

// TMDB keeps age ratings per country under release_dates; the collection only
// cares about the US certification, and only when one is actually filled in.
function usCertification(releaseDates) {
  const us = (releaseDates?.results || []).find((entry) => entry.iso_3166_1 === 'US');
  const rated = (us?.release_dates || []).find((entry) => entry.certification);
  return rated ? rated.certification : null;
}

function directorsOf(credits) {
  const names = (credits?.crew || [])
    .filter((person) => person.job === 'Director')
    .map((person) => person.name);
  return names.length > 0 ? names.join(', ') : null;
}

function topCastOf(credits) {
  const names = (credits?.cast || []).slice(0, 4).map((person) => person.name);
  return names.length > 0 ? names.join(', ') : null;
}

// Full details for a single title, in the shape the `movies` table expects.
// One request pulls credits and certifications alongside the core fields.
export async function getMovieDetails(env, tmdbId) {
  const data = await callTmdb(env, `/movie/${tmdbId}`, {
    append_to_response: 'credits,release_dates',
  });

  const genre = (data.genres || []).map((g) => g.name).join(', ');
  return {
    tmdb_id: data.id,
    title: data.title,
    year: yearOf(data.release_date),
    rated: usCertification(data.release_dates),
    runtime: data.runtime ? `${data.runtime} min` : null,
    genre: genre || null,
    director: directorsOf(data.credits),
    actors: topCastOf(data.credits),
    plot: data.overview || null,
    poster_url: posterUrl(data.poster_path),
    tmdb_rating: data.vote_average ? data.vote_average.toFixed(1) : null,
  };
}
