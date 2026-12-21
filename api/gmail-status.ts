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

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ connected: false, error: 'Method not allowed' });
    return;
  }

  try {
    const authHeader = String(req.headers?.authorization || '');
    const userId = await resolveSupabaseUserId(authHeader);
    if (!userId) {
      res.status(200).json({ connected: false });
      return;
    }

    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!supabaseUrl || !serviceKey) {
      res.status(200).json({ connected: Boolean(process.env.GMAIL_REFRESH_TOKEN) });
      return;
    }

    const queryRes = await fetch(
      `${supabaseUrl}/rest/v1/user_gmail_tokens?user_id=eq.${encodeURIComponent(userId)}&select=email&limit=1`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
      }
    );
    if (!queryRes.ok) {
      res.status(200).json({ connected: Boolean(process.env.GMAIL_REFRESH_TOKEN) });
      return;
    }

    const rows = (await queryRes.json()) as Array<{ email?: string }>;
    if (rows.length > 0 && rows[0]?.email) {
      res.status(200).json({ connected: true, email: rows[0].email });
      return;
    }

    res.status(200).json({ connected: Boolean(process.env.GMAIL_REFRESH_TOKEN) });
  } catch {
    res.status(200).json({ connected: false });
  }
}
