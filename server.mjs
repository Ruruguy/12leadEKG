import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile?.(); } catch {}

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.OPENAI_MODEL || 'gpt-5.6-sol';
const MAX_BODY = 15 * 1024 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.pdf': 'application/pdf'
};

const schema = {
  type: 'object', additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['suspected_stemi', 'criteria_not_met', 'uninterpretable'] },
    image_quality: { type: 'string', enum: ['adequate', 'limited', 'poor'] },
    is_complete_12_lead: { type: 'boolean' },
    calibration_visible: { type: 'boolean' },
    suspected_elevated_leads: { type: 'array', items: { type: 'string' } },
    contiguous_leads_met: { type: 'boolean' },
    suspected_territory: { type: ['string', 'null'] },
    suspected_artery: { type: ['string', 'null'] },
    confidence: { type: 'string', enum: ['low', 'moderate', 'high'] },
    reasons: { type: 'array', items: { type: 'string' } },
    limitations: { type: 'array', items: { type: 'string' } },
    recommended_action: { type: 'string' }
  },
  required: ['status','image_quality','is_complete_12_lead','calibration_visible',
    'suspected_elevated_leads','contiguous_leads_met','suspected_territory','suspected_artery','confidence',
    'reasons','limitations','recommended_action']
};

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('圖片資料超過 15 MB 限制。');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function extractOutputText(response) {
  for (const item of response.output || []) {
    for (const content of item.content || []) {
      if (content.type === 'output_text' && content.text) return content.text;
    }
  }
  return '';
}

async function analyzeECG(req, res) {
  if (!process.env.OPENAI_API_KEY) {
    return json(res, 503, { error: '伺服器尚未設定 OPENAI_API_KEY。' });
  }

  let body;
  try { body = await readJson(req); }
  catch (error) { return json(res, 400, { error: error.message || '上傳資料格式錯誤。' }); }

  const { imageDataUrl, gender = 'unknown', ageGroup = 'unknown' } = body;
  if (typeof imageDataUrl !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/i.test(imageDataUrl)) {
    return json(res, 400, { error: '僅接受 JPG、PNG 或 WebP 圖片。' });
  }

  const prompt = `
你是成人 12 導程心電圖的教學初篩助手，不是診斷醫材。
患者性別：${gender}；年齡群組：${ageGroup}。

依序執行：
1. 先確認是否為完整、可辨識的成人 12 導程 ECG，導程標籤、校正訊號、走紙速度與增益是否足以判讀。
2. 若模糊、嚴重傾斜、裁切、導程無法配對、校正不明或無法可靠量測，status 必須為 uninterpretable，不可猜測。
3. 以 J point 相對 TP/PR 基線評估 ST elevation；需至少兩個解剖相鄰導程達門檻才可回 suspected_stemi。
4. 除 V2-V3 外，一般門檻為 >=1 mm。V2-V3：男性 >=40歲為 >=2 mm、男性 <40歲為 >=2.5 mm、女性為 >=1.5 mm。
5. 說明疑似抬高導程、相鄰性、可能梗塞壁別與可能相關冠狀動脈。下壁 II/III/aVF 常見 RCA（亦可能 LCx）；前間壁 V1-V4 常見 LAD；高側壁/側壁 I/aVL/V5/V6 可能 LCx 或 LAD 對角支；V7-V9 支持後壁，可能 RCA 或 LCx；V3R-V4R 支持右心室，常見近端 RCA。不得只憑導程宣稱確定罪犯血管。
6. 未達典型條件只能回 criteria_not_met，且明確說明不能排除 ACS、NSTEMI、後壁或早期 STEMI。
7. 不得宣稱確診、不得提供虛構毫米數、不得因單一導程判定 STEMI。
8. recommended_action 僅能建議由合格醫療人員立即覆核並依症狀與在地 ACS/STEMI 流程處置。

使用繁體中文，嚴格依 JSON schema 回覆。`;

  let apiResponse;
  try {
    apiResponse = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        input: [{ role: 'user', content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: imageDataUrl, detail: 'high' }
        ] }],
        text: { format: { type: 'json_schema', name: 'ecg_stemi_screening', strict: true, schema } }
      })
    });
  } catch {
    return json(res, 502, { error: '目前無法連線至 AI 服務。' });
  }

  const raw = await apiResponse.json().catch(() => ({}));
  if (!apiResponse.ok) {
    const message = raw?.error?.message || 'AI 服務回傳錯誤。';
    return json(res, apiResponse.status >= 500 ? 502 : 400, { error: message });
  }

  try {
    const parsed = JSON.parse(extractOutputText(raw));
    return json(res, 200, parsed);
  } catch {
    return json(res, 502, { error: 'AI 回傳格式無法解析，請重新分析。' });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const safe = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^[/\\]+/, '');
  const path = join(ROOT, safe);
  if (!path.startsWith(ROOT)) return json(res, 403, { error: 'Forbidden' });
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Error();
    const data = await readFile(path);
    res.writeHead(200, { 'Content-Type': MIME[extname(path).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch {
    json(res, 404, { error: 'Not found' });
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/api/analyze-ecg') return analyzeECG(req, res);
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
  json(res, 405, { error: 'Method not allowed' });
});

server.listen(PORT, () => {
  console.log(`ECG training server: http://localhost:${PORT}`);
  console.log(`AI model: ${MODEL}`);
});
