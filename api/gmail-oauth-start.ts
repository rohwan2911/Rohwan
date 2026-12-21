import crypto from 'crypto';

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

async function resolveSupabaseUserId(authHeader: string): Promise<string | null> {
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!token || !supabaseUrl || !anonKey) return null;

  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: anonKey,
    },
  });
  if (!res.ok) return null;
  const user = (await res.json()) as { id?: string };
  return user?.id ? String(user.id) : null;
}

function signState(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, ts: Date.now() }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method not allowed' });
    return;
  }

  try {
    const clientId = (process.env.GMAIL_CLIENT_ID || '').trim();
    if (!clientId) {
      res.status(503).json({
        success: false,
        needsConfig: true,
        error: 'Chưa cấu hình GMAIL_CLIENT_ID trên Vercel.',
      });
      return;
    }

    if (!getSigningSecret()) {
      res.status(503).json({
        success: false,
        needsConfig: true,
        error: 'Chưa cấu hình GMAIL_CLIENT_SECRET hoặc SUPABASE_SERVICE_ROLE_KEY trên Vercel.',
      });
      return;
    }

    const authHeader = String(req.headers?.authorization || '');
    const userId = await resolveSupabaseUserId(authHeader);
    if (!userId) {
      res.status(401).json({
        success: false,
        error: 'Vui lòng đăng nhập lại trước khi kết nối Gmail.',
      });
      return;
    }

    const redirectUri = `${getBaseUrl(req)}/api/gmail-oauth-callback`;
    const state = signState(userId);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/gmail.compose',
      ].join(' '),
      state,
    });

    const url = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    res.status(200).json({ success: true, url });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Không thể khởi tạo kết nối Gmail OAuth.',
    });
  }
}
