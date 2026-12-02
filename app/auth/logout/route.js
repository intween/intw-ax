import { configured, privateHeaders, sameOrigin, supabase } from '../../../lib/session';

export async function POST(request) {
  if (!configured() || !sameOrigin(request)) return new Response(null, { status: 403 });
  const db = await supabase();
  const { error } = await db.auth.signOut({ scope: 'local' });
  return new Response(null, {
    status: 303,
    headers: { ...privateHeaders, Location: error ? '/?auth=logout' : '/' },
  });
}
