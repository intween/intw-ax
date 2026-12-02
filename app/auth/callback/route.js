import { appOrigin, configured, privateHeaders, supabase } from '../../../lib/session';

export async function GET(request) {
  if (!configured()) return new Response(null, { status: 503 });
  const callback = new URL(request.url);
  const code = callback.searchParams.get('code');
  const db = await supabase();
  const result = code ? await db.auth.exchangeCodeForSession(code) : { error: true };
  return new Response(null, {
    status: 303,
    headers: { ...privateHeaders, 'Referrer-Policy': 'no-referrer', Location: new URL(result.error ? '/?auth=failed' : '/', appOrigin()).href },
  });
}
