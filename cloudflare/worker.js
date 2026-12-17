// Cloudflare Worker: 포토부스 업로드/다운로드 API (Workers KV, 무료 플랜)
//
//  POST /api/sessions                      → { id, shareUrl }        (X-Booth-Key 필요)
//  PUT  /api/sessions/<id>/files/<name>    → KV에 저장 (TTL 후 자동 삭제)  (X-Booth-Key 필요)
//  GET  /s/<id>                            → 손님용 다운로드 페이지 (QR이 가리키는 곳)
//  GET  /s/<id>/<name>                     → 파일
//
// 무료 한도: 저장 1GB, 쓰기 1,000회/일(세션당 2회), 파일당 25MiB

const FILES = {
  'photo.jpg': 'image/jpeg',
  'video.mp4': 'video/mp4',
  'video.webm': 'video/webm',
};
const MAX_SIZE = 25 * 1024 * 1024;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Booth-Key',
  'Access-Control-Max-Age': '86400',
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...cors } });
const text = (msg, status) => new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...cors } });

// 기존 16자 QR도 만료될 때까지 지원. 새 ID는 128비트.
const validId = (id) => /^(?:[a-f0-9]{16}|[a-f0-9]{32})$/.test(id);
const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
};

function authorized(req, env) {
  if (!env.BOOTH_KEY) return false; // 키가 설정 안 됐으면 업로드 막음
  const got = req.headers.get('X-Booth-Key') || '';
  if (got.length !== env.BOOTH_KEY.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ env.BOOTH_KEY.charCodeAt(i);
  return diff === 0;
}

function sharePage(id, names) {
  const photo = names.includes('photo.jpg') ? 'photo.jpg' : null;
  const video = names.find((n) => n.startsWith('video.'));
  const base = `/s/${id}/`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>내 네컷 사진</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#f6f3ef;color:#222}
  main{max-width:520px;margin:0 auto;padding:24px 16px 48px}
  h1{font-size:20px;margin:0 0 16px;text-align:center}
  .card{background:#fff;border-radius:16px;padding:12px;margin-bottom:16px;box-shadow:0 4px 18px rgba(0,0,0,.08)}
  img,video{width:100%;display:block;border-radius:8px}
  .actions{display:flex;gap:10px;margin-top:8px}
  a.btn{flex:1;display:block;text-align:center;padding:16px 8px;border-radius:14px;background:#222;color:#fff;text-decoration:none;font-weight:700;font-size:16px}
  a.btn.alt{background:#fff;color:#222;border:2px solid #222}
  p.tip{font-size:13px;color:#777;text-align:center;line-height:1.6}
</style></head>
<body><main>
  <h1>📸 오늘의 네컷</h1>
  ${photo ? `<div class="card"><img src="${base}${photo}" alt="사진"></div>` : ''}
  ${video ? `<div class="card"><video src="${base}${video}" autoplay muted loop playsinline></video></div>` : ''}
  ${photo || video ? `<div class="actions">
    ${photo ? `<a class="btn" href="${base}${photo}?dl=1">사진 다운로드</a>` : ''}
    ${video ? `<a class="btn alt" href="${base}${video}?dl=1">영상 다운로드</a>` : ''}
  </div>` : '<p class="tip">사진이 없거나 보관 기간이 지났어요.</p>'}
  <p class="tip">다운로드가 안 되면 사진/영상을 길게 눌러 저장하세요.<br>사진은 며칠 뒤 자동으로 삭제돼요.</p>
</main></body></html>`;
}

async function serveFile(req, env, id, name, url) {
  const { value, metadata } = await env.BOOTH.getWithMetadata(`${id}/${name}`, 'arrayBuffer');
  if (!value) return text('Not found', 404);
  const type = metadata?.type || FILES[name];
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    ...privateHeaders,
    ...cors,
  };
  if (url.searchParams.has('dl')) {
    headers['Content-Disposition'] = `attachment; filename="photobooth-${id}.${name.split('.').pop()}"`;
  }
  const size = value.byteLength;
  // iOS 영상 재생은 Range 요청 필요
  const range = req.headers.get('Range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, ...cors } });
    }
    return new Response(value.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
    });
  }
  return new Response(value, { headers: { ...headers, 'Content-Length': String(size) } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    // 새 세션 (KV 쓰기 없음 – ID만 발급)
    if (req.method === 'POST' && url.pathname === '/api/sessions') {
      if (!authorized(req, env)) return text('Unauthorized', 401);
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const id = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
      return json({ id, shareUrl: `${url.origin}/s/${id}` });
    }

    // 파일 업로드
    if (req.method === 'PUT' && parts[0] === 'api' && parts[1] === 'sessions' && parts[3] === 'files') {
      if (!authorized(req, env)) return text('Unauthorized', 401);
      const [, , id, , name] = parts;
      if (!validId(id) || !FILES[name]) return text('Bad request', 400);
      const len = Number(req.headers.get('Content-Length') || 0);
      if (len > MAX_SIZE) return text('File too large (max 25MB)', 413);
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_SIZE) return text('File too large (max 25MB)', 413);
      const days = Number(env.TTL_DAYS || 7);
      await env.BOOTH.put(`${id}/${name}`, body, {
        expirationTtl: Math.max(60, Math.round(days * 86400)),
        metadata: { type: FILES[name] },
      });
      return json({ ok: true, size: body.byteLength });
    }

    // 손님용 페이지 / 파일
    if (req.method === 'GET' && parts[0] === 's' && parts[1]) {
      const id = parts[1];
      if (!validId(id)) return text('Not found', 404);
      if (parts[2]) {
        if (!FILES[parts[2]]) return text('Not found', 404);
        return serveFile(req, env, id, parts[2], url);
      }
      const names = [];
      await Promise.all(
        Object.keys(FILES).map(async (n) => {
          const s = await env.BOOTH.get(`${id}/${n}`, 'stream');
          if (s) {
            names.push(n);
            s.cancel();
          }
        })
      );
      return new Response(sharePage(id, names), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          ...privateHeaders,
          'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        },
      });
    }

    if (req.method === 'GET' && url.pathname === '/') return text('photobooth api ok', 200);
    return text('Not found', 404);
  },
};
