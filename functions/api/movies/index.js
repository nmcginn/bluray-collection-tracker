import { requireAuth } from '../../_lib/auth.js';
import { listMovies, insertMovie } from '../../_lib/db.js';
import { getMovieDetails, TmdbError } from '../../_lib/tmdb.js';
import { isValidBarcode } from '../../_lib/upc.js';

export async function onRequestGet(context) {
  const unauthorized = await requireAuth(context);
  if (unauthorized) return unauthorized;

  const { request, env } = context;
  const q = new URL(request.url).searchParams.get('q') || undefined;

  try {
    const movies = await listMovies(env, { q });
    return Response.json({ movies });
  } catch (err) {
    return Response.json({ error: 'Failed to load collection' }, { status: 500 });
  }
}

export async function onRequestPost(context) {
  const unauthorized = await requireAuth(context);
  if (unauthorized) return unauthorized;

  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request body' }, { status: 400 });
  }

  // TMDB movie ids are positive integers; accept them as a number or a string.
  const tmdbId = Number(body && body.tmdb_id);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    return Response.json({ error: 'tmdb_id is required' }, { status: 400 });
  }

  // Optional: set when the movie was added via the barcode scan flow.
  const barcode = body.barcode ?? null;
  if (barcode !== null && !isValidBarcode(barcode)) {
    return Response.json({ error: 'barcode must be 8-14 digits' }, { status: 400 });
  }

  let details;
  try {
    details = await getMovieDetails(env, tmdbId);
  } catch (err) {
    if (err instanceof TmdbError) {
      return Response.json({ error: err.message }, { status: 502 });
    }
    return Response.json({ error: 'Failed to fetch movie details' }, { status: 500 });
  }

  try {
    const movie = await insertMovie(env, { ...details, barcode });
    return Response.json({ movie }, { status: 201 });
  } catch (err) {
    if (err.code === 'DUPLICATE') {
      return Response.json(
        { error: 'Already in your collection', movie: err.existing },
        { status: 409 }
      );
    }
    return Response.json({ error: 'Failed to save movie' }, { status: 500 });
  }
}
