import { appOrigin, configured, privateHeaders, sameOrigin, supabase } from '../../../lib/session';

export async function POST(request) {
  if (!configured() || !sameOrigin(request)) return new Response(null, { status: 403 });
  const db = await supabase();
  const { data, error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: new URL('/auth/callback', appOrigin()).href, skipBrowserRedirect: true },
  });
  return new Response(null, {
    status: 303,
    headers: { ...privateHeaders, Location: error ? '/?auth=failed' : data.url },
  });
}
