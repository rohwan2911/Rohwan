import crypto from 'crypto';

const MAX_STATE_AGE_MS = 15 * 60 * 1000;

function getSigningSecret(): string {
  return (
    process.env.GMAIL_OAUTH_STATE_SECRET ||
    process.env.GMAIL_CLIENT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  );
}

function getBaseUrl(req: any): string {
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').trim();
  const proto = String(req.headers?.['x-forwarded-proto'] || (host.includes('localhost') ? 'http' : 'https')).trim();
  if (host) return `${proto}://${host}`;
  return (process.env.APP_BASE_URL || 'https://greenagri-exports.vercel.app').replace(/\/+$/, '');
}

function verifyState(state: string): string | null {
  const secret = getSigningSecret();
  if (!secret || !state || !state.includes('.')) return null;
  const [payload, sig] = state.split('.');
  if (!payload || !sig) return null;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid?: string; ts?: number };
    if (!parsed.uid || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts > MAX_STATE_AGE_MS) return null;
    return String(parsed.uid);
  } catch {
    return null;
  }
}

export default async function handler(req: any, res: any) {
  const baseUrl = getBaseUrl(req);
  const redirectWith = (query: string) => {
    res.setHeader('Location', `${baseUrl}/?${query}`);
    res.status(302).end();
  };

  try {
    const code = String(req.query?.code || '').trim();
    const state = String(req.query?.state || '').trim();
    const oauthError = String(req.query?.error || '').trim();

    if (oauthError) {
      redirectWith(`gmail=error&reason=${encodeURIComponent(oauthError)}`);
      return;
    }

    const userId = verifyState(state);
    if (!userId || !code) {
      redirectWith('gmail=error&reason=invalid_state');
      return;
    }

    const clientId = (process.env.GMAIL_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GMAIL_CLIENT_SECRET || '').trim();
    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!clientId || !clientSecret || !supabaseUrl || !serviceKey) {
      redirectWith('gmail=error&reason=missing_server_config');
      return;
    }

    const redirectUri = `${baseUrl}/api/gmail-oauth-callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
    };
    if (!tokenRes.ok || !tokenData.access_token || !tokenData.refresh_token) {
      redirectWith('gmail=error&reason=token_exchange_failed');
      return;
    }

    const profileRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = (await profileRes.json()) as { emailAddress?: string };
    const gmailEmail = String(profile?.emailAddress || '').trim().toLowerCase();
    if (!profileRes.ok || !gmailEmail) {
      redirectWith('gmail=error&reason=profile_fetch_failed');
      return;
    }

    const upsertRes = await fetch(`${supabaseUrl}/rest/v1/user_gmail_tokens?on_conflict=user_id`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        user_id: userId,
        email: gmailEmail,
        refresh_token: tokenData.refresh_token,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!upsertRes.ok) {
      redirectWith('gmail=error&reason=token_save_failed');
      return;
    }

    redirectWith('gmail=connected');
  } catch {
    redirectWith('gmail=error&reason=callback_exception');
  }
}
