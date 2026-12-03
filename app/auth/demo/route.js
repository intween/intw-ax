import { NextResponse } from 'next/server';
import { appOrigin, sameOrigin } from '../../../lib/session';

export async function POST(request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const fields = await request.formData().catch(() => null);
  const accepted = fields?.get('id') === 'test001' && fields?.get('password') === 'test001';
  const result = NextResponse.redirect(new URL(accepted ? '/demo' : '/?auth=demo', appOrigin()), 303);
  if (accepted) result.cookies.set('ax-demo', 'sample', {
    path: '/demo', maxAge: 3600, httpOnly: true, sameSite: 'lax', secure: appOrigin().startsWith('https:'),
  });
  return result;
}
