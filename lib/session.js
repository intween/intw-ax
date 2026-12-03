import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers.js';

export const activeRoles = ['owner', 'editor_all', 'editor', 'member'];
export const allRoles = ['owner', 'editor_all'];

export function appOrigin() {
  try {
    const productionHost = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const origin = productionHost
      ? `https://${productionHost}`
      : process.env.PORTAL_ORIGIN ?? (process.env.VERCEL ? '' : 'http://127.0.0.1:3000');
    const url = new URL(origin);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      return url.origin;
    }
  } catch {}
  return null;
}

export function configured() {
  return Boolean(appOrigin() && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
}

export async function supabase({ readOnly = false } = {}) {
  const store = await cookies();
  return createServerClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: appOrigin()?.startsWith('https:') },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (values) => {
        if (!readOnly) values.forEach(({ name, value, options }) => store.set(name, value, options));
      },
    },
  });
}

export async function portalSession(options) {
  if (!configured()) return { role: 'unavailable' };
  const db = await supabase(options);
  const { data, error } = await db.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) {
    return { role: !error || error.name === 'AuthSessionMissingError' || [400, 401, 403].includes(error.status) ? 'signed_out' : 'unavailable' };
  }
  const { data: role, error: roleError } = await db.rpc('p2_session');
  if (roleError) return { role: 'unavailable' };
  return {
    db,
    role,
    id: claims.sub,
    email: typeof claims.email === 'string' ? claims.email.toLowerCase() : undefined,
  };
}

export const privateHeaders = { 'Cache-Control': 'private, no-store' };

export function reply(body, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

export function sameOrigin(request) {
  const origin = appOrigin();
  return Boolean(origin && request.headers.get('origin') === origin);
}

export function denied(role) {
  if (role === 'unavailable') return reply({ error: '서비스 연결을 확인해 주세요.' }, 503);
  if (role === 'signed_out') return reply({ error: '로그인이 필요합니다.' }, 401);
  return reply({ error: '이 작업을 수행할 권한이 없습니다.' }, 403);
}
