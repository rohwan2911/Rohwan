type EmailProvider = 'gmail' | 'outlook';

interface EmailThreadRequest {
  action?: 'status' | 'search' | 'create_draft';
  provider?: EmailProvider;
  query?: string;
  maxResults?: number;
  // Reply draft fields
  threadId?: string;
  messageId?: string;
  rfcMessageId?: string;
  subject?: string;
  to?: string;
  cc?: string;
  body?: string;
  replyAll?: boolean;
}

interface NormalizedThreadItem {
  provider: EmailProvider;
  threadId: string;
  messageId: string;
  rfcMessageId: string;
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  snippet: string;
}

function isGmailOAuthAppConfigured(): boolean {
  return Boolean(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET);
}

function isGmailConfigured(): boolean {
  return Boolean(isGmailOAuthAppConfigured() && process.env.GMAIL_REFRESH_TOKEN);
}

function isOutlookConfigured(): boolean {
  return Boolean(
    process.env.MS_CLIENT_ID &&
      process.env.MS_CLIENT_SECRET &&
      process.env.MS_REFRESH_TOKEN
  );
}

async function resolveActiveSupabaseUserId(authHeader: string): Promise<string | null> {
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!token || !supabaseUrl || !anonKey) return null;
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id?: string };
    const userId = user?.id ? String(user.id) : '';
    if (!userId) return null;
    const profRes = await fetch(
      `${supabaseUrl}/rest/v1/sys_users?id=eq.${encodeURIComponent(userId)}&select=status&limit=1`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: anonKey,
        },
      }
    );
    if (!profRes.ok) return null;
    const rows = (await profRes.json()) as Array<{ status?: string }>;
    const st = String(rows?.[0]?.status || '').trim().toLowerCase();
    return st === 'active' ? userId : null;
  } catch {
    return null;
  }
}

async function loadUserGmailRefreshToken(userId: string): Promise<string> {
  const fallback = (process.env.GMAIL_REFRESH_TOKEN || '').trim();
  if (!userId) return '';

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) return fallback;

  const res = await fetch(
    `${supabaseUrl}/rest/v1/user_gmail_tokens?user_id=eq.${encodeURIComponent(userId)}&select=refresh_token&limit=1`,
    {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    }
  );
  if (!res.ok) return fallback;
  const rows = (await res.json()) as Array<{ refresh_token?: string }>;
  const userToken = String(rows?.[0]?.refresh_token || '').trim();
  return userToken || fallback;
}

async function getGmailAccessToken(refreshTokenOverride?: string): Promise<string> {
  const refreshToken = (refreshTokenOverride || process.env.GMAIL_REFRESH_TOKEN || '').trim();
  if (!refreshToken) {
    throw new Error('Chưa kết nối Gmail cá nhân. Bấm "Kết nối Gmail" để cấp quyền 1 lần.');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID || '',
      client_secret: process.env.GMAIL_CLIENT_SECRET || '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = (await res.json()) as { access_token?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || 'Không thể lấy access token Gmail / Google Workspace.');
  }
  return data.access_token;
}

async function getOutlookAccessToken(): Promise<string> {
  const tenant = (process.env.MS_TENANT_ID || 'common').trim();
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.MS_CLIENT_ID || '',
      client_secret: process.env.MS_CLIENT_SECRET || '',
      refresh_token: process.env.MS_REFRESH_TOKEN || '',
      grant_type: 'refresh_token',
      scope: 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.ReadWrite offline_access',
    }),
  });
  const data = (await res.json()) as { access_token?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || 'Không thể lấy access token Microsoft Outlook / Office 365.');
  }
  return data.access_token;
}

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  if (!Array.isArray(headers)) return '';
  const match = headers.find((h) => String(h.name || '').toLowerCase() === name.toLowerCase());
  return String(match?.value || '').trim();
}

function encodeBase64Url(str: string): string {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function extractEmailList(raw: string): string[] {
  return raw
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function searchGmailThreads(query: string, maxResults: number, refreshToken?: string): Promise<NormalizedThreadItem[]> {
  const token = await getGmailAccessToken(refreshToken);
  const q = query.trim() || 'quotation OR quote OR freight OR booking';
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/threads?q=${encodeURIComponent(q)}&maxResults=${Math.min(10, Math.max(1, maxResults))}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const listData = (await listRes.json()) as { threads?: Array<{ id: string }>; error?: { message?: string } };
  if (!listRes.ok) {
    throw new Error(listData.error?.message || 'Lỗi tìm kiếm thread trên Gmail API.');
  }
  const threads = listData.threads || [];
  const results = await Promise.all(
    threads.map(async (t): Promise<NormalizedThreadItem | null> => {
      const detailRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(t.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Date&metadataHeaders=Message-ID`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!detailRes.ok) return null;
      const detail = (await detailRes.json()) as {
        id: string;
        messages?: Array<{
          id: string;
          snippet?: string;
          payload?: { headers?: Array<{ name?: string; value?: string }> };
        }>;
      };
      const msgs = detail.messages || [];
      if (msgs.length === 0) return null;
      const latest = msgs[msgs.length - 1];
      const headers = latest.payload?.headers;
      return {
        provider: 'gmail',
        threadId: detail.id,
        messageId: latest.id,
        rfcMessageId: getHeader(headers, 'Message-ID'),
        subject: getHeader(headers, 'Subject') || '(Không có tiêu đề)',
        from: getHeader(headers, 'From'),
        to: getHeader(headers, 'To'),
        cc: getHeader(headers, 'Cc'),
        date: getHeader(headers, 'Date'),
        snippet: String(latest.snippet || '').trim(),
      };
    })
  );
  return results.filter((x): x is NormalizedThreadItem => x !== null);
}

async function createGmailReplyDraft(body: EmailThreadRequest, refreshToken?: string) {
  const token = await getGmailAccessToken(refreshToken);
  const rawSubject = String(body.subject || 'Booking Request').trim();
  const subject = /^re:/i.test(rawSubject) ? rawSubject : `Re: ${rawSubject}`;
  const to = String(body.to || '').trim();
  const cc = body.replyAll ? String(body.cc || '').trim() : String(body.cc || '').trim();
  const rfcId = String(body.rfcMessageId || '').trim();

  const headers = [
    to ? `To: ${to}` : '',
    cc ? `Cc: ${cc}` : '',
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    rfcId ? `In-Reply-To: ${rfcId}` : '',
    rfcId ? `References: ${rfcId}` : '',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
  ].filter(Boolean);

  const mime = `${headers.join('\r\n')}\r\n\r\n${String(body.body || '')}`;
  const payload: Record<string, unknown> = {
    message: {
      raw: encodeBase64Url(mime),
      ...(body.threadId ? { threadId: body.threadId } : {}),
    },
  };

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    id?: string;
    message?: { id?: string; threadId?: string };
    error?: { message?: string };
  };
  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || 'Không thể tạo Gmail Reply Draft.');
  }
  const tid = data.message?.threadId || body.threadId || '';
  return {
    provider: 'gmail' as const,
    draftId: data.id,
    threadId: tid,
    draftUrl: tid
      ? `https://mail.google.com/mail/u/0/#drafts/${encodeURIComponent(data.id)}`
      : 'https://mail.google.com/mail/u/0/#drafts',
  };
}

async function searchOutlookThreads(query: string, maxResults: number): Promise<NormalizedThreadItem[]> {
  const token = await getOutlookAccessToken();
  const q = query.trim().replace(/"/g, '') || 'quotation';
  const select = 'id,conversationId,internetMessageId,subject,from,toRecipients,ccRecipients,receivedDateTime,bodyPreview';
  const url = `https://graph.microsoft.com/v1.0/me/messages?$search="${encodeURIComponent(q)}"&$top=${Math.min(10, Math.max(1, maxResults))}&$select=${select}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      ConsistencyLevel: 'eventual',
    },
  });
  const data = (await res.json()) as {
    value?: Array<{
      id: string;
      conversationId?: string;
      internetMessageId?: string;
      subject?: string;
      from?: { emailAddress?: { name?: string; address?: string } };
      toRecipients?: Array<{ emailAddress?: { address?: string } }>;
      ccRecipients?: Array<{ emailAddress?: { address?: string } }>;
      receivedDateTime?: string;
      bodyPreview?: string;
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || 'Lỗi tìm kiếm email trên Microsoft Graph (Outlook).');
  }
  return (data.value || []).map((m) => ({
    provider: 'outlook',
    threadId: String(m.conversationId || m.id),
    messageId: m.id,
    rfcMessageId: String(m.internetMessageId || ''),
    subject: String(m.subject || '(Không có tiêu đề)'),
    from: m.from?.emailAddress?.address
      ? `${m.from.emailAddress.name || ''} <${m.from.emailAddress.address}>`.trim()
      : '',
    to: (m.toRecipients || []).map((r) => r.emailAddress?.address).filter(Boolean).join(', '),
    cc: (m.ccRecipients || []).map((r) => r.emailAddress?.address).filter(Boolean).join(', '),
    date: String(m.receivedDateTime || ''),
    snippet: String(m.bodyPreview || '').trim(),
  }));
}

async function createOutlookReplyDraft(body: EmailThreadRequest) {
  const token = await getOutlookAccessToken();
  const messageId = String(body.messageId || '').trim();
  if (!messageId) {
    throw new Error('Vui lòng chọn 1 email báo giá gốc trong Outlook trước khi tạo Reply Draft.');
  }

  const endpoint = body.replyAll ? 'createReplyAll' : 'createReply';
  const createRes = await fetch(
    `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/${endpoint}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    }
  );
  const draft = (await createRes.json()) as {
    id?: string;
    conversationId?: string;
    webLink?: string;
    body?: { content?: string };
    error?: { message?: string };
  };
  if (!createRes.ok || !draft.id) {
    throw new Error(draft.error?.message || 'Không thể tạo Outlook Reply Draft.');
  }

  const htmlReply = escapeHtml(String(body.body || '')).replace(/\n/g, '<br/>');
  const existingHtml = String(draft.body?.content || '');
  const patchBody: Record<string, unknown> = {
    body: {
      contentType: 'HTML',
      content: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px;">${htmlReply}</div><br/>${existingHtml}`,
    },
  };
  if (body.to) {
    patchBody.toRecipients = extractEmailList(body.to).map((address) => ({ emailAddress: { address } }));
  }
  if (body.cc) {
    patchBody.ccRecipients = extractEmailList(body.cc).map((address) => ({ emailAddress: { address } }));
  }
  if (body.subject) {
    const rawSubject = String(body.subject).trim();
    patchBody.subject = /^re:/i.test(rawSubject) ? rawSubject : `Re: ${rawSubject}`;
  }

  const patchRes = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draft.id)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(patchBody),
  });
  const patched = (await patchRes.json()) as { id?: string; webLink?: string; error?: { message?: string } };
  if (!patchRes.ok) {
    throw new Error(patched.error?.message || 'Đã tạo draft nhưng lỗi cập nhật nội dung Outlook.');
  }

  return {
    provider: 'outlook' as const,
    draftId: draft.id,
    threadId: draft.conversationId || body.threadId || '',
    draftUrl: patched.webLink || draft.webLink || 'https://outlook.office.com/mail/drafts',
  };
}

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method not allowed' });
    return;
  }

  try {
    const body: EmailThreadRequest = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const action = body.action || 'status';

    if (action === 'status') {
      res.status(200).json({
        success: true,
        providers: {
          gmail: isGmailConfigured(),
          outlook: isOutlookConfigured(),
        },
      });
      return;
    }

    const userId = await resolveActiveSupabaseUserId(
      String(req.headers?.authorization || req.headers?.Authorization || '')
    );
    if (!userId) {
      res.status(401).json({
        success: false,
        error: 'Unauthorized: vui lòng đăng nhập bằng tài khoản Active để sử dụng email.',
      });
      return;
    }

    const provider: EmailProvider = body.provider === 'outlook' ? 'outlook' : 'gmail';
    let gmailRefreshToken = '';
    if (provider === 'gmail') {
      if (!isGmailOAuthAppConfigured()) {
        res.status(503).json({
          success: false,
          needsConfig: true,
          provider: 'gmail',
          error:
            'Chưa cấu hình Gmail / Google Workspace OAuth trên Vercel (cần GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET). Bạn vẫn có thể dùng nút mở Gmail / mailto bên dưới.',
        });
        return;
      }
      gmailRefreshToken = await loadUserGmailRefreshToken(userId);
      if (!gmailRefreshToken) {
        res.status(503).json({
          success: false,
          needsConfig: true,
          provider: 'gmail',
          error:
            'Bạn chưa kết nối Gmail cá nhân. Hãy bấm nút "Kết nối Gmail" ở khung email để cấp quyền 1 lần.',
        });
        return;
      }
    }
    if (provider === 'outlook' && !isOutlookConfigured()) {
      res.status(503).json({
        success: false,
        needsConfig: true,
        provider: 'outlook',
        error:
          'Chưa cấu hình Microsoft Outlook / Office 365 OAuth trên Vercel (cần MS_CLIENT_ID, MS_CLIENT_SECRET, MS_REFRESH_TOKEN, MS_TENANT_ID). Bạn vẫn có thể dùng nút mở mailto bên dưới.',
      });
      return;
    }

    if (action === 'search') {
      const threads =
        provider === 'outlook'
          ? await searchOutlookThreads(String(body.query || ''), Number(body.maxResults || 8))
          : await searchGmailThreads(String(body.query || ''), Number(body.maxResults || 8), gmailRefreshToken);
      res.status(200).json({ success: true, provider, threads });
      return;
    }

    if (action === 'create_draft') {
      const draft =
        provider === 'outlook'
          ? await createOutlookReplyDraft(body)
          : await createGmailReplyDraft(body, gmailRefreshToken);
      res.status(200).json({ success: true, ...draft });
      return;
    }

    res.status(400).json({ success: false, error: `Action không hợp lệ: ${action}` });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Lỗi xử lý API email thread.',
    });
  }
}
