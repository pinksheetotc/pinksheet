// Vercel function for /charts/:symbol (see vercel.json): the same price history the site's own server answers.
import { handleChart } from '../chart-core.mjs';
import { DEFAULT_API_ORIGIN } from '../proxy-core.mjs';

async function handle(request) {
  const url = new URL(request.url);
  return handleChart({ symbol: url.searchParams.get('symbol'), range: url.searchParams.get('range') ?? '1D', apiOrigin: process.env.API_ORIGIN || DEFAULT_API_ORIGIN });
}

export const GET = handle;
export const HEAD = handle;
