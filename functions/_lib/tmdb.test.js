import { describe, it, expect, afterEach, vi } from 'vitest';
import { searchTitles, getMovieDetails, TmdbError } from './tmdb.js';

const ENV = { TMDB_API_KEY: 'k' };

function mockFetch(body, init = {}) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify(body), { status: 200, ...init }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('searchTitles', () => {
  it('throws when the API key is missing', async () => {
    await expect(searchTitles({}, 'heat')).rejects.toThrow(TmdbError);
  });

  it('maps results and builds absolute poster URLs', async () => {
    mockFetch({
      results: [
        { id: 603, title: 'The Matrix', release_date: '1999-03-30', poster_path: '/x.jpg' },
        { id: 604, title: 'The Matrix Reloaded', release_date: '', poster_path: null },
      ],
    });

    const results = await searchTitles(ENV, 'matrix');
    expect(results).toEqual([
      {
        tmdb_id: 603,
        title: 'The Matrix',
        year: '1999',
        poster_url: 'https://image.tmdb.org/t/p/w500/x.jpg',
      },
      { tmdb_id: 604, title: 'The Matrix Reloaded', year: null, poster_url: null },
    ]);
  });

  it('sends the query and key to TMDB', async () => {
    const spy = mockFetch({ results: [] });
    await searchTitles(ENV, 'heat');
    const url = new URL(spy.mock.calls[0][0]);
    expect(url.pathname).toBe('/3/search/movie');
    expect(url.searchParams.get('query')).toBe('heat');
    expect(url.searchParams.get('api_key')).toBe('k');
    expect(url.searchParams.get('include_adult')).toBe('false');
  });

  it('returns [] when nothing matches', async () => {
    mockFetch({ results: [], total_results: 0 });
    expect(await searchTitles(ENV, 'zzzz')).toEqual([]);
  });

  it('wraps network failures in TmdbError', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('boom'));
    await expect(searchTitles(ENV, 'heat')).rejects.toThrow('Could not reach TMDB');
  });

  it('wraps non-2xx responses in TmdbError', async () => {
    mockFetch({}, { status: 503 });
    await expect(searchTitles(ENV, 'heat')).rejects.toThrow('TMDB request failed (503)');
  });

  it('includes the TMDB error body on non-2xx responses', async () => {
    mockFetch({ status_message: 'Invalid API key.' }, { status: 401 });
    await expect(searchTitles(ENV, 'heat')).rejects.toThrow(
      'TMDB request failed (401): Invalid API key.'
    );
  });

  it('handles non-JSON error bodies on non-2xx responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('gateway error', { status: 502 }));
    await expect(searchTitles(ENV, 'heat')).rejects.toThrow('TMDB request failed (502)');
  });
});

describe('getMovieDetails', () => {
  const DETAILS = {
    id: 949,
    title: 'Heat',
    release_date: '1995-12-15',
    runtime: 170,
    genres: [{ name: 'Action' }, { name: 'Crime' }, { name: 'Drama' }],
    overview: 'A group of high-end professional thieves...',
    poster_path: null,
    vote_average: 7.928,
    credits: {
      crew: [
        { job: 'Producer', name: 'Art Linson' },
        { job: 'Director', name: 'Michael Mann' },
      ],
      cast: [
        { name: 'Al Pacino' },
        { name: 'Robert De Niro' },
        { name: 'Val Kilmer' },
        { name: 'Jon Voight' },
        { name: 'Tom Sizemore' },
      ],
    },
    release_dates: {
      results: [
        { iso_3166_1: 'GB', release_dates: [{ certification: '15' }] },
        { iso_3166_1: 'US', release_dates: [{ certification: '' }, { certification: 'R' }] },
      ],
    },
  };

  it('maps full details into the movies-table shape', async () => {
    mockFetch(DETAILS);

    const movie = await getMovieDetails(ENV, 949);
    expect(movie).toEqual({
      tmdb_id: 949,
      title: 'Heat',
      year: '1995',
      rated: 'R',
      runtime: '170 min',
      genre: 'Action, Crime, Drama',
      director: 'Michael Mann',
      actors: 'Al Pacino, Robert De Niro, Val Kilmer, Jon Voight',
      plot: 'A group of high-end professional thieves...',
      poster_url: null,
      tmdb_rating: '7.9',
    });
  });

  it('requests credits and certifications in one call', async () => {
    const spy = mockFetch(DETAILS);
    await getMovieDetails(ENV, 949);
    const url = new URL(spy.mock.calls[0][0]);
    expect(url.pathname).toBe('/3/movie/949');
    expect(url.searchParams.get('append_to_response')).toBe('credits,release_dates');
  });

  it('degrades to nulls when optional fields are missing', async () => {
    mockFetch({ id: 1, title: 'Untitled', vote_average: 0 });

    const movie = await getMovieDetails(ENV, 1);
    expect(movie).toEqual({
      tmdb_id: 1,
      title: 'Untitled',
      year: null,
      rated: null,
      runtime: null,
      genre: null,
      director: null,
      actors: null,
      plot: null,
      poster_url: null,
      tmdb_rating: null,
    });
  });

  it('throws when the id is unknown', async () => {
    mockFetch(
      { status_message: 'The resource you requested could not be found.' },
      { status: 404 }
    );
    await expect(getMovieDetails(ENV, 0)).rejects.toThrow(
      'TMDB request failed (404): The resource you requested could not be found.'
    );
  });
});
