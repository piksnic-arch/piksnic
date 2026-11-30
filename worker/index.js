// Server code for piksnic (Cloudflare Worker + D1).
import { createHash } from 'node:crypto';
import { detectMedia, rawPhoto, unsupportedMedia } from '../src/app/import-types.js';
import { fetchImportSource } from './imports.js';
import { packageInfo, packageRoute } from './packages.js';
import { eventCloudRoute, cloudReminders } from './event-cloud.js';
import { liveRoute, liveLog } from './live.js';
import { fastUploadRoute } from './fast-upload.js';
import { videoRoute, videosFor, quotaBytes, projectBytes, mediaBytes } from './videos.js';
import { clientIp, rateLimit, clearLimit, mailOn, sendEmail, emailLayout, siteOrigin, trashPhotos, trashProject, restorePhotos, listTrash, maintenance, backupStatus } from './launch.js';
// Keep the Worker self-contained: the publishing target uploads one ES module.
// Quotations and public-source imports. No provider credentials are stored or accepted.
const image = v => typeof v === 'string' && ((/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= 650000) || /^\/api\/quote-images\/[a-f0-9]{48}$/.test(v) || /^\/demo\/wedding-[a-z-]+\.jpg$/.test(v)) ? v : '';
const colorHex = (v, fallback = '') => /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
const clamp = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n)) * 100) / 100 : fallback; };
export const QUOTE_FONTS = ['classic','bodoni','cormorant','playfair','lora','inter','montserrat','arial','script','hand','italiana'];
const font = (v, fallback) => QUOTE_FONTS.includes(v) ? v : fallback;
const cleanLayer = (x, pages) => {
  if (!x || !/^[a-z0-9-]{1,40}$/.test(x.id) || !pages.includes(x.page)) return null;
  const l = { id: x.id, page: x.page, type: ['text','shape'].includes(x.type) ? x.type : 'photo', x: clamp(x.x, -100, 200, 10), y: clamp(x.y, -100, 300, 10), w: clamp(x.w, 2, 200, 40), h: clamp(x.h, x.type==='shape'?.1:2, 300, 30), z: Math.round(clamp(x.z, 0, 1000, 1)), rotate: clamp(x.rotate, -180, 180, 0), opacity: clamp(x.opacity, 5, 100, 100) };
  if (l.type === 'shape')Object.assign(l,{bg:colorHex(x.bg,'#ffffff'),stroke:colorHex(x.stroke),stroke_width:clamp(x.stroke_width,0,5,0),radius:clamp(x.radius,0,50,0),shape:['rect','circle','torn'].includes(x.shape)?x.shape:'rect'});
  else if (l.type === 'photo') { l.src = image(x.src); if (!l.src) return null; Object.assign(l, { fit: x.fit === 'contain' ? 'contain' : 'cover', fx: clamp(x.fx, 0, 100, 50), fy: clamp(x.fy, 0, 100, 50), zoom: clamp(x.zoom, 100, 400, 100), radius: clamp(x.radius, 0, 50, 0),shape:['rect','arch','circle'].includes(x.shape)?x.shape:'rect',mono:!!x.mono,frame:['thin','polaroid'].includes(x.frame)?x.frame:'' }); }
  else Object.assign(l, { text: text(x.text, 4000), font: font(x.font, 'classic'), size: clamp(x.size, 0.5, 20, 3), color: colorHex(x.color, '#292623'), bg: colorHex(x.bg), align: ['left','center','right'].includes(x.align) ? x.align : 'left', bold: !!x.bold, italic: !!x.italic, line: clamp(x.line, 0.8, 3, 1.4), spacing: clamp(x.spacing, -0.1, 0.5, 0), upper: !!x.upper });
  if(Number.isInteger(x.photo_slot)&&x.photo_slot>=0&&x.photo_slot<=8&&l.type==='photo')l.photo_slot=x.photo_slot;
  if(Number.isInteger(x.delivery_index)&&x.delivery_index>=0&&x.delivery_index<12)l.delivery_index=x.delivery_index;
  if(['client','contact','discount','tax'].includes(x.visibility))l.visibility=x.visibility;
  if(x.logo_fallback===true)l.logo_fallback=true;
  if(l.type==='text'){
    if(['title','heading','body'].includes(x.font_role))l.font_role=x.font_role;
    if(['studio','client','contact','date','venue','title','intro','about','footer','terms','total','pricing_note','total_label','discount_label','email','phone','number','valid_until','signature','discount-value','tax-value'].includes(x.binding)||/^item-(name|description|price|qty):[0-9]{1,2}$/.test(x.binding)||/^heading:(story|events|deliverables|pricing|terms)$/.test(x.binding)||/^event-(name|date|venue|guests|photo|video|drone|assistants):[0-9]{1,2}$/.test(x.binding)||/^delivery-(title|description):[0-9]{1,2}$/.test(x.binding)||/^custom-(title|body):[0-9]{1,2}$/.test(x.binding))l.binding=x.binding;
  }
  return l;
};
const text = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const number = (v, max = 1e8) => Math.round(Math.min(max, Math.max(0, Number(v) || 0)) * 100) / 100;
export function cleanQuote(b) {
  const d = {};
  for (const k of ['title','number','studio','contact','client','email','phone','event','date','venue','valid_until','currency']) d[k] = text(b[k]);
  if (!d.client || !d.title) throw new Error('Add a title and client name.');
  d.intro = text(b.intro, 4000); d.terms = text(b.terms, 6000); d.footer = text(b.footer, 1000);
  d.color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#5e1d18';
  d.font = b.font === 'modern' ? 'modern' : 'classic'; d.layout = b.layout === 'minimal' ? 'minimal' : 'editorial';
  d.currency = ['INR','USD','EUR','GBP','AED'].includes(d.currency) ? d.currency : 'INR';
  d.logo = image(b.logo); d.photos = Array.isArray(b.photos) ? b.photos.slice(0, b.template ? 8 : 3).map(image) : [];
  if (!b.template) d.photos = d.photos.filter(p => p.startsWith('data:'));
  if (['white','burgundy'].includes(b.template)) {
    d.template=b.template;
    for(const k of ['pricing_note','about','signature','discount_label','total_label'])d[k]=text(b[k],k==='about'?6000:1000);
    d.paper=/^#[0-9a-f]{6}$/i.test(b.paper)?b.paper:'#ffffff';
    d.text_color=/^#[0-9a-f]{6}$/i.test(b.text_color)?b.text_color:'#ffffff';
    d.text_size=Math.min(120,Math.max(80,Number(b.text_size)||100));
    d.image_y=Math.min(100,Math.max(0,Number(b.image_y)||0));
    d.show_client=b.show_client!==false;d.show_contact=b.show_contact!==false;
    d.events=Array.isArray(b.events)?b.events.slice(0,18).map(e=>({name:text(e.name),date:text(e.date,10),venue:text(e.venue),guests:number(e.guests,100000),photo:number(e.photo,100),video:number(e.video,100),drone:number(e.drone,100),assistants:number(e.assistants,100)})):[];
    d.deliverables=Array.isArray(b.deliverables)?b.deliverables.slice(0,12).map(x=>({title:text(x.title),description:text(x.description,4000)})):[];
    d.headings={};for(const k of ['story','events','deliverables','pricing','terms'])d.headings[k]=text(b.headings?.[k]);
    d.custom_sections=Array.isArray(b.custom_sections)?b.custom_sections.slice(0,40).map((x,i)=>({id:/^custom-[a-z0-9-]{1,50}$/.test(x.id)?x.id:'custom-'+i,kind:x.kind==='blank'?'blank':'text',title:text(x.title),body:text(x.body,6000)})):[];
    const keys=['story','events','deliverables','pricing','terms','closing',...d.custom_sections.map(x=>x.id)];
    d.sections=Array.isArray(b.sections)?[...new Set(b.sections.filter(k=>keys.includes(k)))]:['events','deliverables','pricing','terms','closing'];
    if(['editorial','columns','minimal','pdf-white','pdf-burgundy'].includes(b.canvas_template)){d.canvas_template=b.canvas_template;d.reference_version=1;d.reference_item_count=clamp(b.reference_item_count,0,60,0);}
    if(d.canvas_template?.startsWith('pdf-'))d.pdf_generated=Array.isArray(b.pdf_generated)?[...new Set(b.pdf_generated.filter(k=>typeof k==='string'&&/^[a-z0-9-]{1,70}$/.test(k)))].slice(0,450):[];
    d.preset=['white','burgundy','ivory','noir'].includes(b.preset)?b.preset:d.template;
    d.ink=colorHex(b.ink,'#292623');
    const legacyTitle=b.font==='modern'?'arial':'classic';
    d.title_font=font(b.title_font,legacyTitle);d.heading_font=font(b.heading_font,'arial');d.body_font=font(b.body_font,'arial');
    d.photo_adjust=Array.isArray(b.photo_adjust)?b.photo_adjust.slice(0,8).map(a=>({x:clamp(a?.x,0,100,50),y:clamp(a?.y,0,100,50)})):[];
    d.page_bg={};for(const k of ['cover',...keys])if(colorHex(b.page_bg?.[k]))d.page_bg[k]=b.page_bg[k];
    d.layers=Array.isArray(b.layers)?b.layers.slice(0,400).map(x=>cleanLayer(x,['cover',...keys])).filter(Boolean):[];
  }
  d.items = Array.isArray(b.items) ? b.items.slice(0, 60).map(x => ({ name: text(x.name, 500), description: text(x.description, 1000), qty: number(x.qty, 10000), rate: number(x.rate, 1e7) })) : [];
  if (b.template) d.show_rates = !!b.show_rates;
  if (!d.items.length || d.items.some(x => !x.name || !x.qty)) throw new Error('Add at least one service with a name and quantity.');
  d.tax = number(b.tax, 100); d.discount = number(b.discount);
  return d;
}
// Only known public photo CDNs/providers. Revalidate every redirect; never fetch arbitrary hosts.
export function sourceURL(value) {
  const u = new URL(value);
  const allowed = ['drive.google.com','drive.usercontent.google.com','googleusercontent.com','dropbox.com','dropboxusercontent.com','pixieset.com','pictime.com','pic-time.com','shootproof.com','smugmug.com','zenfolio.com','1drv.ms','onedrive.live.com','api.onedrive.com'];
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || !allowed.some(h => u.hostname === h || u.hostname.endsWith('.' + h))) throw new Error('Use a public Google Drive, Dropbox or supported photography-site photo link.');
  if (u.hostname === 'drive.google.com') {
    const id = u.pathname.match(/\/file\/d\/([\w-]+)/)?.[1] || u.searchParams.get('id');
    if (!id || !/^[\w-]+$/.test(id)) throw new Error('Use an individual Google Drive file link, not a folder link.');
    return new URL('https://drive.usercontent.google.com/download?id=' + id + '&export=download');
  }
  if (u.hostname === 'www.dropbox.com' || u.hostname === 'dropbox.com') { u.searchParams.delete('raw'); u.searchParams.set('dl','1'); }
  return u;
}
export async function toolsRoute(req, env, user, path, { json, need, requirePhotographer, randomHex }) {
  const method = req.method;
  let m;
  if ((m = path.match(/^\/q\/([a-f0-9]{48})$/)) && method === 'GET') {
    const q = await env.DB.prepare('SELECT document FROM quotations WHERE share_token = ?').bind(m[1]).first();
    need(q, 404, 'This quotation is no longer shared.');
    return json({ document: JSON.parse(q.document) });
  }
  if ((m = path.match(/^\/quote-images\/([a-f0-9]{48})$/)) && method === 'GET') {
    const img = await env.DB.prepare('SELECT studio_id, mime, data FROM quote_images WHERE token = ?').bind(m[1]).first();
    need(img, 404, 'Photo not found');
    // Only the studio itself, or anyone holding a quotation that is still shared and shows this photo.
    const own = user?.studio_id === img.studio_id;
    const shared = own || await env.DB.prepare('SELECT 1 FROM quotations WHERE studio_id = ? AND share_token IS NOT NULL AND instr(document, ?) > 0 LIMIT 1').bind(img.studio_id, m[1]).first();
    need(shared, 404, 'Photo not found');
    return new Response(img.data, { headers: { 'content-type': img.mime, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } });
  }
  if (path === '/portfolio') {
    requirePhotographer(user);
    need(user.studio_id, 403, 'A studio is required.');
    if (method === 'GET') {
      const row = await env.DB.prepare('SELECT document FROM portfolios WHERE studio_id = ?').bind(user.studio_id).first();
      return json({ document: row ? JSON.parse(row.document) : null });
    }
    if (method === 'PUT') {
      need(req.headers.get('origin') === new URL(req.url).origin && req.headers.get('content-type')?.startsWith('application/json'), 403, 'Please save from this website.');
      const raw = await req.text();
      need(raw.length <= 3000000, 413, 'Portfolio is too large.');
      let b; try { b = JSON.parse(raw); } catch { need(false, 400, 'Invalid portfolio.'); }
      need(b && typeof b === 'object' && !Array.isArray(b), 400, 'Invalid portfolio.');
      const document = {
        title: text(b.title, 200), tagline: text(b.tagline, 500), about: text(b.about, 4000), contact: text(b.contact, 300),
        eyebrow: text(b.eyebrow ?? 'PHOTOGRAPHY & STORIES', 120), about_heading: text(b.about_heading ?? 'Our story', 120), gallery_heading: text(b.gallery_heading ?? 'Selected work', 120),
        show_about: b.show_about !== false, show_gallery: b.show_gallery !== false,
        layout: ['editorial','grid','minimal','truth','adventure','filmstrip','north','portrait','stories','floral','wedding','evora','masonry'].includes(b.layout) ? b.layout : 'editorial',
        font: ['classic','modern','editorial-serif','geometric','humanist','typewriter'].includes(b.font) ? b.font : 'classic',
        color: colorHex(b.color, '#59433b'), background: colorHex(b.background, '#faf7f2'),
        photos: Array.isArray(b.photos) ? b.photos.slice(0, 6).map(image).filter(Boolean) : [],
        photo_adjust: Array.isArray(b.photo_adjust) ? b.photo_adjust.slice(0, 6).map(p => ({ x: clamp(p?.x, 0, 100, 50), y: clamp(p?.y, 0, 100, 50), zoom: clamp(p?.zoom, 100, 200, 100) })) : [],
        section_order: Array.isArray(b.section_order) && b.section_order.length === 2 && new Set(b.section_order).size === 2 && b.section_order.every(s => ['gallery','about'].includes(s)) ? b.section_order : ['gallery','about'],
        hero_align: ['left','center','right'].includes(b.hero_align) ? b.hero_align : 'center',
        hero_size: clamp(b.hero_size, 70, 150, 100),
      };
      await env.DB.prepare('INSERT INTO portfolios (studio_id, document) VALUES (?, ?) ON CONFLICT(studio_id) DO UPDATE SET document = excluded.document, updated_at = CURRENT_TIMESTAMP').bind(user.studio_id, JSON.stringify(document)).run();
      return json({ document });
    }
    need(false, 405, 'Method not allowed');
  }
  if (!path.startsWith('/quotations') && path !== '/imports/source') return null;
  requirePhotographer(user);
  if (path === '/quotations/images' && method === 'POST') {
    need(req.headers.get('origin') === new URL(req.url).origin && req.headers.get('content-type')?.startsWith('application/json'), 403, 'Please upload from this website.');
    need(Number(req.headers.get('content-length') || 0) <= 2700000, 413, 'This photo is too large. Use a photo under 2 MB.');
    let b; try { b = await req.json(); } catch { need(false, 400, 'Invalid photo'); }
    const match = typeof b?.data === 'string' && b.data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    need(match, 400, 'Choose a JPG, PNG or WebP photo.');
    const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
    need(bytes.length <= 1900000, 413, 'This photo is too large. Use a photo under 2 MB.');
    const magic = { jpeg: bytes[0] === 0xff && bytes[1] === 0xd8, png: bytes[0] === 0x89 && bytes[1] === 0x50, webp: bytes[8] === 0x57 && bytes[9] === 0x45 };
    need(magic[match[1]], 400, 'This file is not a real photo.');
    const count = await env.DB.prepare('SELECT COUNT(*) n FROM quote_images WHERE studio_id = ?').bind(user.studio_id).first();
    need(count.n < 5000, 413, 'Your quotation photo library is full.');
    const token = randomHex(24);
    await env.DB.prepare('INSERT INTO quote_images (token, studio_id, mime, data) VALUES (?, ?, ?, ?)').bind(token, user.studio_id, 'image/' + match[1], bytes).run();
    return json({ url: '/api/quote-images/' + token }, 201);
  }
  if (path === '/imports/source' && method === 'POST') {
    return fetchImportSource(await req.json(), { sourceURL, need, json });
  }
  if (path === '/quotations' && method === 'GET') {
    const {results} = await env.DB.prepare('SELECT id, document, share_token, updated_at FROM quotations WHERE studio_id = ? ORDER BY id DESC').bind(user.studio_id).all();
    return json(results.map(q => ({ id:q.id, document:JSON.parse(q.document), shared:!!q.share_token, updated_at:q.updated_at })));
  }
  m = path.match(/^\/quotations\/(\d+)(\/share)?$/);
  const id = m ? +m[1] : 0;
  let q;
  if (id) { q = await env.DB.prepare('SELECT * FROM quotations WHERE id = ? AND studio_id = ?').bind(id,user.studio_id).first(); need(q,404,'Quotation not found'); }
  if (q && m[2] && method === 'POST') {
    const b = await req.json(), token = b.enabled ? randomHex(24) : null;
    await env.DB.prepare('UPDATE quotations SET share_token = ? WHERE id = ?').bind(token,id).run();
    return json({ url: token ? '/q/' + token : null });
  }
  if (q && !m[2] && method === 'GET') return json({ id, document:JSON.parse(q.document), shared:!!q.share_token });
  if ((path === '/quotations' && method === 'POST') || (q && !m[2] && method === 'PUT')) {
    need(Number(req.headers.get('content-length') || 0) <= 3000000,413,'Quotation images are too large');
    const raw = await req.text(); need(new TextEncoder().encode(raw).length <= 1850000,413,'Quotation images are too large together. Use smaller images.');
    let document;
    try { document = cleanQuote(JSON.parse(raw)); } catch(e) { need(false,400,e.message); }
    if (id) await env.DB.prepare("UPDATE quotations SET document = ?, updated_at = datetime('now') WHERE id = ?").bind(JSON.stringify(document),id).run();
    else q = await env.DB.prepare('INSERT INTO quotations (studio_id, document) VALUES (?, ?) RETURNING id').bind(user.studio_id,JSON.stringify(document)).first();
    return json({id:id || q.id, document},id ? 200 : 201);
  }
  return null;
}

// Public web client ID, not a secret. Published sites do not inherit wrangler's local vars.
// An Environment value overrides this; an explicit empty value disables Google login.
const googleClientId = (env) => env.GOOGLE_CLIENT_ID ?? '225224530561-bbk8vrq7hk4ns4ggli52j6fem1eg6ci4.apps.googleusercontent.com';
// Verify Google Identity Services ID tokens using rotating public keys (no client secret).
let googleKeys = [], googleKeysExpire = 0;
const decodeGoogle = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const parseGoogle = (s) => JSON.parse(new TextDecoder().decode(decodeGoogle(s)));
export async function verifyGoogleToken(token, clientId, nonce) {
  const invalid = () => { throw new Error('Google sign-in could not be verified. Please try again.'); };
  if (typeof token !== 'string' || token.length > 16000 || !clientId || !nonce) invalid();
  let header, claims, parts;
  try {
    parts = token.split('.');
    if (parts.length !== 3) invalid();
    header = parseGoogle(parts[0]); claims = parseGoogle(parts[1]);
  } catch { invalid(); }
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' ||
      !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) ||
      claims.aud !== clientId || (claims.azp && claims.azp !== clientId) ||
      !Number.isFinite(claims.exp) || claims.exp <= now ||
      !Number.isFinite(claims.iat) || claims.iat > now + 60 ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
      claims.nonce !== nonce || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255 ||
      claims.email_verified !== true || typeof claims.email !== 'string' || claims.email.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email)) invalid();
  if (Date.now() >= googleKeysExpire) {
    const response = await fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Google is unavailable right now. Please try again.');
    const data = await response.json();
    if (!Array.isArray(data.keys)) invalid();
    googleKeys = data.keys;
    const age = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 300);
    googleKeysExpire = Date.now() + Math.min(age, 86400) * 1000;
  }
  const jwk = googleKeys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) invalid();
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decodeGoogle(parts[2]), new TextEncoder().encode(parts.slice(0, 2).join('.')))) invalid();
  } catch { invalid(); }
  return claims;
}
// Photographers and couples have accounts; guests use a wedding code plus a private guest token.

const SESSION_DAYS = 30;
const MATCH_THRESHOLD = 0.45; // face distance; lower is stricter (same person ~0.1–0.4, lookalikes ~0.5)
const MAX_FULL_BYTES = 1_900_000;
const ORIGINAL_MAX = 35 * 1024 * 1024;
const FREE_STORAGE_GB = 2; // storage meter for free studios (paid plans raise studios.storage_gb)
// ---------- plans ----------
// Shown on the pricing section from src/app/plans.js (keep the numbers the same). Prices in rupees, excluding GST.
// stored = photos kept at once (deleting frees room). uploads = photos uploaded per billing period, replacements
// included (deleting never gives uploads back; resets when a paid period renews). Free: both for life, never reset.
// Limits are for the whole account. Enterprise uses its own studios.stored_limit / upload_limit.
const PLANS = {
  free: { stored: 1000, uploads: 1000 },
  starter: { monthly: { price: 499, stored: 15000, uploads: 30000 }, yearly: { price: 3299, stored: 20000, uploads: 40000 } },
  pro: { monthly: { price: 799, stored: 30000, uploads: 60000 }, yearly: { price: 4699, stored: 50000, uploads: 100000 } },
  studio: { monthly: { price: 1599, stored: 60000, uploads: 120000 }, yearly: { price: 6999, stored: 100000, uploads: 200000 } },
  enterprise: { custom: true },
};
// Plan features (the pricing cards in src/app/plans.js). Locks only apply when the site's Environment has
// PLAN_FEATURES=1: switch it on together with payments. Off, every account keeps every feature.
const FEATURE_PLAN = { selection: 'starter', downloads: 'starter', watermark: 'pro', themes: 'pro', calendar: 'pro', live: 'pro', team: 'studio', access: 'studio' };
const FEATURE_NAME = { selection: 'Client photo selection', downloads: 'Download permissions', watermark: 'Watermarks', themes: 'Custom gallery themes',
  calendar: 'The calendar', live: 'Live Camera Upload', team: 'Team management', access: 'Sections, use limits and expiry on access keys' };
const PLAN_RANK = { free: 0, starter: 1, pro: 2, studio: 3, enterprise: 4 };
const PLAN_LABEL = { starter: 'Starter', pro: 'Pro', studio: 'Studio' };
async function needFeature(env, studioId, feature) {
  if (env.PLAN_FEATURES !== '1') return;
  const s = await env.DB.prepare('SELECT * FROM studios WHERE id = ?').bind(studioId).first();
  const plan = s ? entitlement(s).plan : 'free';
  if (PLAN_RANK[plan] >= PLAN_RANK[FEATURE_PLAN[feature]]) return;
  throw new HttpError(403, `${FEATURE_NAME[feature]} needs the ${PLAN_LABEL[FEATURE_PLAN[feature]]} plan or higher. Upgrade to use it.`);
}
// True when a request sets k to a new value that is not the default (going back to the default is always allowed).
const flag = (v) => (v === true || v === 1 || v === '1' || v === 'on' ? 1 : 0);
const lockedChange = (b, cur, k, def, norm = (v) => v) => k in b && String(norm(b[k])) !== String(cur[k]) && String(norm(b[k])) !== String(def);
const today = () => new Date().toISOString().slice(0, 10);
const nextDay = (d) => new Date(new Date(d + 'T00:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);
// A paid plan counts until the end of its period (also after cancelling); afterwards Free rules apply. Photos stay.
const paidActive = (s) => s.plan !== 'free' && s.plan in PLANS && !!s.period_end && s.period_end >= today();
function entitlement(s) {
  if (!paidActive(s)) return { plan: 'free', billing: '', stored: PLANS.free.stored, uploads: PLANS.free.uploads, uploadsUsed: s.uploads_used, lifetime: true, lapsed: s.plan !== 'free' };
  const p = PLANS[s.plan], b = s.billing === 'yearly' ? 'yearly' : 'monthly';
  const lim = p.custom ? { stored: s.stored_limit, uploads: s.upload_limit } : p[b];
  return { plan: s.plan, billing: b, stored: lim.stored, uploads: lim.uploads, uploadsUsed: s.period_uploads, lifetime: false, status: s.plan_status, period_end: s.period_end };
}
// Each photo occupies one stored slot, each video one per 2 MB (videoUnits); sample photos don't count.
const STORED_SQL = "(SELECT COALESCE(SUM((SELECT COUNT(*) FROM photos p WHERE p.wedding_id = x.id AND p.blob_key NOT LIKE 'demo:%') + (SELECT COALESCE(SUM(MAX(1, (v.bytes + 2097151) / 2097152)),0) FROM gallery_videos v WHERE v.wedding_id = x.id)),0) FROM weddings x WHERE x.studio_id = ? AND x.cloud_pack = '')";
const uploadsOf = async (env, studioId) => {
  const s = await env.DB.prepare(`SELECT s.*, ${STORED_SQL} AS stored_now FROM studios s WHERE s.id = ?`).bind(studioId, studioId).first();
  const e = entitlement(s);
  return { ...e, storedNow: s.stored_now, storedLeft: Math.max(0, e.stored - s.stored_now), uploadsLeft: Math.max(0, e.uploads - e.uploadsUsed), storage_gb: s.storage_gb };
};
// What the dashboard shows (also used by the upload box).
const usageJson = (u) => ({ plan: u.plan, billing: u.billing, lifetime: u.lifetime, lapsed: !!u.lapsed, status: u.status || '', period_end: u.period_end || '',
  stored: u.storedNow, stored_limit: u.stored, uploads_used: u.uploadsUsed, upload_limit: u.uploads });

// Plan changes. Called by the payment step once a payment is confirmed (and by support). Rules:
// - start / change (new plan or billing cycle): the new limits apply at once and a new period starts today. Uploads used
//   in the current paid period are carried over, so changing plan never creates extra upload credits.
// - renew (same plan, next period paid): uploads used reset to 0; stored photos keep counting.
// - cancel: the plan runs to the end of its paid period, then Free rules apply. Nothing is deleted, ever.
const addPeriod = (from, billing) => {
  const d = new Date(from + 'T00:00:00Z'), day = d.getUTCDate();
  d.setUTCDate(1);
  if (billing === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1); else d.setUTCMonth(d.getUTCMonth() + 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last) - 1);
  return d.toISOString().slice(0, 10);
};
async function applyPlan(env, studioId, kind, { plan, billing = 'monthly', amount = 0, ref = '', storedLimit, uploadLimit } = {}) {
  const s = await env.DB.prepare('SELECT * FROM studios WHERE id = ?').bind(studioId).first();
  need(s, 404, 'Studio not found');
  need(['start', 'change', 'renew', 'cancel'].includes(kind), 400, 'Unknown plan event');
  if (ref && await env.DB.prepare('SELECT 1 FROM plan_events WHERE studio_id = ? AND ref = ?').bind(studioId, ref).first()) return;
  const db = env.DB, ev = (p, b) => db.prepare('INSERT INTO plan_events (studio_id, kind, plan, billing, amount, ref) VALUES (?, ?, ?, ?, ?, ?)').bind(studioId, kind, p, b, amount, ref);
  if (kind === 'cancel') return db.batch([db.prepare("UPDATE studios SET plan_status = 'cancelled' WHERE id = ?").bind(studioId), ev(s.plan, s.billing)]);
  if (kind === 'renew') {
    need(s.plan !== 'free', 400, 'Nothing to renew');
    // No early credit reset. A future payment integration must queue prepaid renewals until the period ends.
    need(!s.period_end || s.period_end < today(), 400, 'The current billing period has not ended yet');
    const from = today();
    return db.batch([db.prepare("UPDATE studios SET plan_status = 'active', period_start = ?, period_end = ?, period_uploads = 0 WHERE id = ?").bind(from, addPeriod(from, s.billing), studioId), ev(s.plan, s.billing)]);
  }
  need(plan in PLANS && plan !== 'free', 400, 'Unknown plan');
  billing = billing === 'yearly' ? 'yearly' : 'monthly';
  const carry = paidActive(s) ? s.period_uploads : 0;
  // Enterprise needs its own limits: given now, or kept from an Enterprise plan already running.
  const keep = s.plan === 'enterprise';
  const custom = plan === 'enterprise' ? [int(storedLimit) || (keep ? s.stored_limit : 0), int(uploadLimit) || (keep ? s.upload_limit : 0)] : [s.stored_limit, s.upload_limit];
  need(plan !== 'enterprise' || (custom[0] > 0 && custom[1] > 0), 400, 'Enterprise needs a stored-photo limit and an upload limit');
  return db.batch([
    db.prepare("UPDATE studios SET plan = ?, billing = ?, plan_status = 'active', period_start = ?, period_end = ?, period_uploads = ?, stored_limit = ?, upload_limit = ? WHERE id = ?")
      .bind(plan, billing, today(), addPeriod(today(), billing), carry, custom[0], custom[1], studioId),
    ev(plan, billing),
  ]);
}

// ---------- helpers ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const fail = (status, error) => json({ error }, status);
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (cond, status, msg) => { if (!cond) throw new HttpError(status, msg); };

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const randomCode = (len = 6) => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(len));
  return [...b].map((x) => chars[x % chars.length]).join('');
};

async function hashPassword(password, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function cookie(req, name) {
  const c = req.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
}
function sessionCookie(token, maxAge) {
  return `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function body(req) {
  try {
    const value = await req.json();
    need(value && typeof value === 'object' && !Array.isArray(value), 400, 'Invalid request');
    return value;
  } catch { throw new HttpError(400, 'Invalid request'); }
}
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const int = (v) => { const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? n : 0; };
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function toBytes(v) {
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return Uint8Array.from(v || []);
}
function b64ToDescriptor(b64) {
  let bin;
  try { bin = atob(String(b64 || '')); } catch { throw new HttpError(400, 'Invalid face data'); }
  need(bin.length === 512, 400, 'Invalid face data');
  const u = new Uint8Array(512);
  for (let i = 0; i < 512; i++) u[i] = bin.charCodeAt(i);
  need(new Float32Array(u.buffer).every(Number.isFinite), 400, 'Invalid face data');
  return u;
}
// ---------- cloud photo storage (any S3-compatible bucket: Cloudflare R2, Amazon S3, Backblaze B2 …) ----------
// Set on the site's Environment: S3_ENDPOINT (e.g. https://<account>.r2.cloudflarestorage.com), S3_BUCKET,
// S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and optionally S3_REGION (default "auto"). The bucket stays private:
// every photo goes through servePhoto, which checks access first. Without these, photos stay in the database.
const s3On = (env) => !!(env.S3_ENDPOINT && env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}
const sha256Hex = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
// One signed request (AWS Signature V4) to the bucket.
async function s3(env, method, key, { body, query = '', headers = {} } = {}) {
  const region = env.S3_REGION || 'auto', base = new URL(env.S3_ENDPOINT);
  const path = `${base.pathname.replace(/\/$/, '')}/${env.S3_BUCKET}${key ? '/' + key.split('/').map(encodeURIComponent).join('/') : ''}`;
  const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8);
  const payload = await sha256Hex(body || '');
  const h = { host: base.host, 'x-amz-content-sha256': payload, 'x-amz-date': amz };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
  const names = Object.keys(h).sort();
  const canonical = [method, path, query, names.map((n) => `${n}:${String(h[n]).trim()}\n`).join(''), names.join(';'), payload].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  let k = await hmac('AWS4' + env.S3_SECRET_ACCESS_KEY, day);
  for (const part of [region, 's3', 'aws4_request']) k = await hmac(k, part);
  const sig = hex(await hmac(k, ['AWS4-HMAC-SHA256', amz, scope, await sha256Hex(canonical)].join('\n')));
  h.authorization = `AWS4-HMAC-SHA256 Credential=${env.S3_ACCESS_KEY_ID}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
  delete h.host;
  return fetch(`${base.origin}${path}${query ? '?' + query : ''}`, { method, headers: h, body });
}
// A presigned URL (AWS Signature V4, query form) so the browser can PUT one file straight into the bucket.
// The content type is signed, so the browser must send exactly that header.
async function s3Presign(env, method, key, { expires = 3600, type } = {}) {
  const region = env.S3_REGION || 'auto', base = new URL(env.S3_ENDPOINT);
  const path = `${base.pathname.replace(/\/$/, '')}/${env.S3_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const h = { host: base.host, ...(type ? { 'content-type': type } : {}) }, names = Object.keys(h).sort();
  const q = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${env.S3_ACCESS_KEY_ID}/${scope}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': names.join(';') };
  const query = Object.keys(q).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(q[k])}`).join('&');
  const canonical = [method, path, query, names.map((n) => `${n}:${h[n]}\n`).join(''), names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  let k = await hmac('AWS4' + env.S3_SECRET_ACCESS_KEY, day);
  for (const part of [region, 's3', 'aws4_request']) k = await hmac(k, part);
  const sig = hex(await hmac(k, ['AWS4-HMAC-SHA256', amz, scope, await sha256Hex(canonical)].join('\n')));
  return `${base.origin}${path}?${query}&X-Amz-Signature=${sig}`;
}
async function s3Put(env, key, data, type = 'image/jpeg') {
  const r = await s3(env, 'PUT', key, { body: data, headers: { 'content-type': type } });
  if (!r.ok) { console.error('storage put failed', r.status); throw new HttpError(502, 'The photo could not be saved to storage. Please try again.'); }
}
async function s3Delete(env, keys) {
  for (let i = 0; i < keys.length; i += 1000) {
    const body = enc.encode(`<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${keys.slice(i, i + 1000).map((k) => `<Object><Key>${k}</Key></Object>`).join('')}</Delete>`);
    const r = await s3(env, 'POST', '', { body, query: 'delete=', headers: { 'content-md5': createHash('md5').update(body).digest('base64'), 'content-type': 'application/xml' } });
    const result = await r.text();
    if (!r.ok || /<Error(?:\s|>)/.test(result)) { console.error('storage delete failed', r.status); throw new HttpError(502, 'The photos could not be removed from storage. Please try again.'); }
  }
}
// Says whether the bucket accepts a write, without revealing any key: which values are set, the endpoint's shape and
// the bucket's own error code. Cached a minute so it cannot be used to hammer the bucket.
let lastCheck = null;
async function storageCheck(env) {
  if (lastCheck && Date.now() - lastCheck.at < 60000) return lastCheck.result;
  const set = { endpoint: !!env.S3_ENDPOINT, bucket: !!env.S3_BUCKET, access_key: !!env.S3_ACCESS_KEY_ID, secret_key: !!env.S3_SECRET_ACCESS_KEY };
  const result = { configured: s3On(env), set };
  try { const u = new URL(env.S3_ENDPOINT || ''); result.endpoint_r2 = /^[0-9a-f]{32}\.(?:[a-z]+\.)?r2\.cloudflarestorage\.com$/.test(u.host); result.endpoint_path = u.pathname !== '/' && u.pathname !== ''; } catch { result.endpoint_r2 = false; }
  result.bucket_name = env.S3_BUCKET ? String(env.S3_BUCKET).slice(0, 63) : '';
  result.access_key_length = String(env.S3_ACCESS_KEY_ID || '').length;
  result.secret_key_length = String(env.S3_SECRET_ACCESS_KEY || '').length;
  if (result.configured) {
    try {
      const r = await s3(env, 'PUT', 'health/check.txt', { body: enc.encode('ok'), headers: { 'content-type': 'text/plain' } });
      const text = r.ok ? '' : await r.text();
      result.write = { status: r.status, code: (text.match(/<Code>([^<]{1,80})<\/Code>/) || [])[1] || '' };
      if (r.ok) await s3(env, 'DELETE', 'health/check.txt');
    } catch (e) { result.write = { status: 0, code: String(e?.message || e).slice(0, 120) }; }
  }
  lastCheck = { at: Date.now(), result };
  return result;
}
const blobKeys = (rows) => rows.filter((r) => r.blob_key && !r.blob_key.startsWith('demo:')).flatMap((r) => [`${r.blob_key}-full.jpg`, `${r.blob_key}-thumb.jpg`]);
// Removes these photos' files from the bucket (before their rows are deleted).
async function dropFiles(env, rows) {
  const keys = blobKeys(rows);
  if (!keys.length) return;
  need(s3On(env), 503, 'Photo storage is not connected right now. Please try again later.');
  await s3Delete(env, keys);
}
// A photo's file (full or thumb), from the bucket or, for older photos, from the database. Null when missing.
async function photoFile(env, id, kind) {
  const p = await env.DB.prepare('SELECT blob_key FROM photos WHERE id = ?').bind(id).first();
  // The demo's sample photos are the site's own files (public/demo), shared by every demo account.
  if (p?.blob_key?.startsWith('demo:')) {
    const r = await env.ASSETS.fetch(new URL(`/demo/${kind === 'thumb' ? 't/' : ''}${p.blob_key.slice(5)}.jpg`, 'https://assets.local'));
    return r.ok ? r.body : null;
  }
  if (p?.blob_key) {
    if (!s3On(env)) return null;
    const r = await s3(env, 'GET', `${p.blob_key}-${kind}.jpg`);
    return r.ok ? r.body : null;
  }
  const b = await env.DB.prepare('SELECT data FROM photo_blobs WHERE photo_id = ? AND kind = ?').bind(id, kind).first();
  return b ? toBytes(b.data) : null;
}
// Moves an older photo from the database into the bucket (done in the background the first time it is viewed).
async function moveToCloud(env, id, studioId, weddingId) {
  const { results } = await env.DB.prepare('SELECT kind, data FROM photo_blobs WHERE photo_id = ?').bind(id).all();
  const full = results.find((b) => b.kind === 'full'), thumb = results.find((b) => b.kind === 'thumb');
  if (!full || !thumb) return;
  const key = `photos/${studioId}/${weddingId}/${randomHex(12)}`;
  const f = toBytes(full.data), t = toBytes(thumb.data);
  await Promise.all([s3Put(env, `${key}-full.jpg`, f), s3Put(env, `${key}-thumb.jpg`, t)]);
  const r = await env.DB.prepare("UPDATE photos SET blob_key = ?, full_bytes = ?, thumb_bytes = ? WHERE id = ? AND blob_key = ''").bind(key, f.byteLength, t.byteLength, id).run();
  if (!r.meta.changes) return s3Delete(env, [`${key}-full.jpg`, `${key}-thumb.jpg`]);
  await env.DB.prepare('DELETE FROM photo_blobs WHERE photo_id = ?').bind(id).run();
}
// Empties the database of photo files, a few at a time in the background of API requests: real photos move to the
// bucket, the demo's sample photos point at the site's own copies. Older demo samples are left to swapWeddingPhotos.
let lastSweep = 0;
async function sweepPhotos(env) {
  if (Date.now() - lastSweep < 20000) return;
  lastSweep = Date.now();
  const cloud = s3On(env);
  const samples = [...DEMO_NAMES].map((n) => `'${n}.jpg'`).join(',');
  const { results } = await env.DB.prepare(
    `SELECT * FROM (SELECT p.id, p.filename, w.studio_id, w.id AS wedding_id,
       EXISTS(SELECT 1 FROM users u WHERE u.studio_id = w.studio_id AND u.email LIKE '%@demo.local') AS demo
     FROM photos p JOIN weddings w ON w.id = p.wedding_id
     WHERE p.blob_key = '' AND EXISTS (SELECT 1 FROM photo_blobs b WHERE b.photo_id = p.id))
     WHERE (demo AND filename IN (${samples})) OR (? AND NOT (demo AND filename IN (${samples}, ${OLD_WEDDING})))
     ORDER BY id DESC LIMIT 12`
  ).bind(cloud ? 1 : 0).all();
  for (const p of results) {
    const name = p.filename.replace(/\.jpg$/, '');
    if (p.demo && DEMO_NAMES.has(name)) {
      const size = (k) => `COALESCE((SELECT LENGTH(data) FROM photo_blobs WHERE photo_id = ${p.id} AND kind = '${k}'), 0)`;
      await env.DB.batch([
        env.DB.prepare(`UPDATE photos SET blob_key = ?, full_bytes = ${size('full')}, thumb_bytes = ${size('thumb')} WHERE id = ? AND blob_key = ''`).bind(`demo:${name}`, p.id),
        env.DB.prepare("DELETE FROM photo_blobs WHERE photo_id = ? AND EXISTS (SELECT 1 FROM photos WHERE id = ? AND blob_key != '')").bind(p.id, p.id),
      ]);
    } else if (cloud) {
      await moveToCloud(env, p.id, p.studio_id, p.wedding_id).catch((e) => console.error('move to cloud', p.id, e));
    }
  }
}

function asFloats(blob) {
  const b = toBytes(blob);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
function distance(a, b) {
  let s = 0;
  for (let i = 0; i < 128; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

// ---------- auth ----------
async function currentUser(req, env) {
  const token = cookie(req, 'sid');
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.phone, u.role, u.studio_id FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
  ).bind(await sha256(token)).first();
  return row || null;
}
async function startSession(env, userId) {
  const token = randomHex(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString().replace('T', ' ').slice(0, 19);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), userId, expires).run();
  return sessionCookie(token, SESSION_DAYS * 86400);
}

// Only same-origin JSON callbacks with a token nonce bound to our HttpOnly cookie are accepted.
async function googleIdentity(req, env, credential) {
  const clientId = googleClientId(env);
  need(clientId, 503, 'Google sign-in is not configured yet. Please use email and password.');
  need(req.headers.get('origin') === new URL(req.url).origin && req.headers.get('content-type')?.startsWith('application/json'), 403, 'Please sign in from this website.');
  try { return await verifyGoogleToken(credential, clientId, cookie(req, 'google_nonce')); }
  catch (e) { throw new HttpError(401, e.message); }
}
const googleNonceCookie = (nonce, age = 600) => `google_nonce=${nonce}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
async function googleLogin(req, env) {
  await rateLimit(env, 'google-ip:' + clientIp(req), 40, 900, HttpError);
  const b = await body(req), identity = await googleIdentity(req, env, b.credential);
  let u = await env.DB.prepare('SELECT id, role FROM users WHERE google_sub = ?').bind(identity.sub).first();
  if (!u) {
    u = await env.DB.prepare('SELECT id, role, google_sub FROM users WHERE email = ?').bind(identity.email.toLowerCase()).first();
    if (!u) return json({ signup_required: true, name: str(identity.name, 80), email: identity.email.toLowerCase() });
    // Google is not authoritative for third-party email addresses. Never silently link those accounts.
    need(!u.google_sub && (identity.email.toLowerCase().endsWith('@gmail.com') || identity.hd), 409, 'Please log in with your existing email and password. This Google account cannot be linked automatically.');
    await env.DB.prepare('UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL').bind(identity.sub, u.id).run();
  }
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  headers.append('set-cookie', await startSession(env, u.id));
  headers.append('set-cookie', googleNonceCookie('', 0));
  return new Response(JSON.stringify({ ok: true, role: u.role }), { headers });
}

async function signup(req, env) {
  requireAuthOrigin(req);
  await rateLimit(env, 'signup-ip:' + clientIp(req), 20, 3600, HttpError, 'Too many new accounts from this network. Please try again later.');
  const b = await body(req);
  const google = b.credential ? await googleIdentity(req, env, b.credential) : null;
  if (google) b.email = google.email;
  // Hosts and guests share an identity account; gallery-key grants, never this account role, decide permissions.
  const galleryAccount = b.gallery === true && ['client', 'guest'].includes(b.role);
  const role = galleryAccount || b.role === 'client' ? 'client' : 'photographer';
  const name = str(b.name, 80), studio = str(b.studio, 80), email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 20);
  const password = String(b.password || '');
  need(name, 400, 'Please enter your name');
  if (role === 'photographer') need(studio, 400, 'Please enter your studio name');
  else if (!galleryAccount) need(str(b.event_name, 100), 400, 'Please give your event a name');
  if (b.event_date) need(/^\d{4}-\d{2}-\d{2}$/.test(String(b.event_date)), 400, 'Please pick a valid date');
  need(isEmail(email), 400, 'Please enter a valid email');
  need(google || password.length >= 8, 400, 'Password must be at least 8 characters');
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  need(!exists, 409, 'An account with this email already exists. Please log in.');
  const { hash, salt } = await hashPassword(google ? randomHex(32) : password);
  if (google) need(!await env.DB.prepare('SELECT id FROM users WHERE google_sub = ?').bind(google.sub).first(), 409, 'An account with this Google login already exists. Please log in.');
  let u;
  if (role === 'photographer') {
    const s = await env.DB.prepare(`INSERT INTO studios (name, phone, city, website, storage_gb) VALUES (?, ?, ?, ?, ${FREE_STORAGE_GB}) RETURNING id`)
      .bind(studio, phone, str(b.city, 60), str(b.website, 120)).first();
    u = await env.DB.prepare(
      "INSERT INTO users (email, name, phone, role, studio_id, password_hash, salt) VALUES (?, ?, ?, 'photographer', ?, ?, ?) RETURNING id"
    ).bind(email, name, phone, s.id, hash, salt).first();
  } else {
    u = await env.DB.prepare(
      "INSERT INTO users (email, name, phone, role, password_hash, salt) VALUES (?, ?, ?, 'client', ?, ?) RETURNING id"
    ).bind(email, name, phone, hash, salt).first();
    if (!galleryAccount) await env.DB.prepare('INSERT INTO client_profiles (user_id, event_name, event_kind, event_date, city, photographer) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(u.id, str(b.event_name, 100), str(b.event_kind, 40), str(b.event_date, 10), str(b.city, 60), str(b.photographer, 80)).run();
  }
  if (google) await env.DB.prepare('UPDATE users SET google_sub = ? WHERE id = ?').bind(google.sub, u.id).run();
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': await startSession(env, u.id) });
  if (google) headers.append('set-cookie', googleNonceCookie('', 0));
  if (mailOn(env)) {
    const origin = siteOrigin(req, env), photographer = role === 'photographer';
    await sendEmail(env, { to: email, subject: photographer ? `Welcome to piksnic, ${name}` : 'Welcome to piksnic',
      html: emailLayout({ heading: `Welcome, ${name}`, lines: photographer
        ? [`Your studio <b>${studio.replace(/[<>&"]/g, '')}</b> is ready. Create a project, upload photos and share a private gallery with your clients.`]
        : ['Your piksnic account is ready. Use the gallery link and key from your photographer to see your photos.'],
        button: { label: photographer ? 'Open my studio' : 'Open piksnic', url: origin + (photographer ? '/studio' : '/login') } }),
      text: `Welcome to piksnic, ${name}. ${origin}${photographer ? '/studio' : '/login'}` });
  }
  return new Response(JSON.stringify({ ok: true, role }), { status: 201, headers });
}

// ---------- password recovery ----------
async function forgotPassword(req, env) {
  requireAuthOrigin(req);
  const b = await body(req);
  const email = str(b.email, 120).toLowerCase();
  need(isEmail(email), 400, 'Please enter a valid email');
  await rateLimit(env, 'forgot-ip:' + clientIp(req), 10, 3600, HttpError);
  await rateLimit(env, 'forgot:' + email, 3, 3600, HttpError, 'A reset link was already sent to this email. Please check your inbox and spam folder');
  need(mailOn(env), 503, 'Password reset emails are not available yet. Please contact support@piksnic.com.');
  const u = await env.DB.prepare('SELECT id, name FROM users WHERE email = ?').bind(email).first();
  // The same answer whether or not the account exists, so emails cannot be discovered.
  if (u) {
    const token = randomHex(32);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM password_resets WHERE user_id = ? OR expires_at <= datetime('now')").bind(u.id),
      env.DB.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', '+1 hour'))").bind(await sha256(token), u.id),
    ]);
    const url = `${siteOrigin(req, env)}/reset-password?token=${token}`;
    await sendEmail(env, { to: email, subject: 'Reset your piksnic password',
      html: emailLayout({ heading: 'Reset your password', lines: [`Hi ${String(u.name || '').replace(/[<>&"]/g, '')}, someone (hopefully you) asked to reset the password for your piksnic account.`],
        button: { label: 'Choose a new password', url }, after: ['This link works once and expires in 1 hour. If you did not ask for it, you can ignore this email; your password stays the same.'] }),
      text: `Reset your piksnic password (link expires in 1 hour): ${url}` });
  }
  return json({ ok: true });
}
async function resetPassword(req, env) {
  requireAuthOrigin(req);
  await rateLimit(env, 'reset-ip:' + clientIp(req), 20, 3600, HttpError);
  const b = await body(req);
  const token = String(b.token || '');
  need(/^[a-f0-9]{64}$/.test(token), 400, 'This reset link is not valid. Please ask for a new one.');
  const next = String(b.password || '');
  need(next.length >= 8, 400, 'The new password must be at least 8 characters');
  need(next.length <= 200, 400, 'That password is too long');
  const th = await sha256(token);
  const r = await env.DB.prepare("SELECT user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").bind(th).first();
  need(r, 400, 'This reset link has expired or was already used. Please ask for a new one.');
  const used = await env.DB.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE token_hash = ? AND used_at IS NULL").bind(th).run();
  need(used.meta.changes, 400, 'This reset link has expired or was already used. Please ask for a new one.');
  const h = await hashPassword(next);
  const u = await env.DB.prepare('SELECT id, role, email FROM users WHERE id = ?').bind(r.user_id).first();
  need(u, 400, 'This account no longer exists.');
  // A new password signs out every device, then signs this one in.
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(h.hash, h.salt, u.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(u.id),
  ]);
  await clearLimit(env, 'login:' + u.email);
  return json({ ok: true, role: u.role }, 200, { 'set-cookie': await startSession(env, u.id) });
}

function requireAuthOrigin(req, jsonBody = true) {
  need(req.headers.get('origin') === new URL(req.url).origin && (!jsonBody || req.headers.get('content-type')?.startsWith('application/json')), 403, 'Please sign in from this website.');
}

async function login(req, env) {
  requireAuthOrigin(req);
  const b = await body(req);
  const email = str(b.email, 120).toLowerCase();
  // Slow down password guessing: 10 tries per email and 30 per network in 15 minutes.
  await rateLimit(env, 'login-ip:' + clientIp(req), 30, 900, HttpError);
  await rateLimit(env, 'login:' + email, 10, 900, HttpError, 'Too many login attempts for this email. Please wait or reset your password.');
  const u = await env.DB.prepare('SELECT id, role, password_hash, salt FROM users WHERE email = ?').bind(email).first();
  const { hash } = await hashPassword(String(b.password || ''), u ? u.salt : '00'.repeat(16));
  need(u && safeEqual(hash, u.password_hash), 401, 'Email or password is incorrect');
  await clearLimit(env, 'login:' + email);
  return json({ ok: true, role: u.role }, 200, { 'set-cookie': await startSession(env, u.id) });
}

// A fresh photographer account filled with sample weddings, so anyone can try the app in one click.
// Sample photos for the demo projects (files in public/demo, thumbnails in public/demo/t): [name, width, height].
const DEMO_PHOTOS = {
  'Sports event': [['marathon-1', 1600, 1067], ['marathon-5', 1067, 1600], ['marathon-2', 1600, 1067], ['marathon-3', 1600, 1067], ['marathon-4', 1600, 1067], ['marathon-6', 1600, 1067], ['marathon-7', 1600, 1067]],
  Wedding: [['wedding-kiss', 1195, 1600], ['wedding-reception', 1600, 893], ['wedding-joke', 1600, 893], ['wedding-bride-tree', 1195, 1600], ['wedding-henna', 1600, 893], ['wedding-walk', 1600, 893], ['wedding-bride-forest', 1195, 1600], ['wedding-guests', 1600, 893], ['wedding-path', 1600, 893]],
};
const DEMO_NAMES = new Set(Object.values(DEMO_PHOTOS).flat().map(([n]) => n));

async function demo(req, env, user) {
  const db = env.DB;
  // Same browser, same demo account: anything uploaded there is still there next time.
  if (isDemo(user)) { await repairDemo(req, env, user); return json({ ok: true, role: 'photographer' }); }
  const s = await db.prepare(`INSERT INTO studios (name, phone, upi_id, storage_gb) VALUES ('Demo Studio', '9800000000', 'demostudio@upi', ${FREE_STORAGE_GB}) RETURNING id`).first();
  const { hash, salt } = await hashPassword(randomHex(16));
  const u = await db.prepare(
    "INSERT INTO users (email, name, phone, role, studio_id, password_hash, salt) VALUES (?, 'Vivek', '', 'photographer', ?, ?, ?) RETURNING id"
  ).bind(`demo-${randomHex(6)}@demo.local`, s.id, hash, salt).first();
  const crewNames = [['Arjun Kapoor', 'Photographer'], ['Neha Mehta', 'Cinematographer'], ['Rahul Singh', 'Photographer'], ['Pooja Shah', 'Editor']];
  const crew = [];
  for (const [n, r] of crewNames) crew.push((await db.prepare('INSERT INTO crew (studio_id, name, role) VALUES (?, ?, ?) RETURNING id').bind(s.id, n, r).first()).id);
  await seedDemo(req, env, s.id, crew);
  return json({ ok: true, role: 'photographer' }, 201, { 'set-cookie': await startSession(env, u.id) });
}

const isDemo = (user) => user?.role === 'photographer' && !!user.email?.endsWith('@demo.local');

// Demo accounts made before the sample photos (empty projects) are brought up to date the next time they are opened.
async function repairDemo(req, env, user) {
  const db = env.DB;
  const has = await db.prepare("SELECT 1 FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? AND p.filename IN ('marathon-1.jpg', 'wedding-couple.jpg', 'wedding-kiss.jpg', 'summit-1.jpg') LIMIT 1").bind(user.studio_id).first();
  if (has) {
    await swapWeddingPhotos(req, env, user.studio_id);
    await backfillDemoFaces(req, env, user.studio_id);
    // The summit demo project was taken out of the demo: remove it from existing demo accounts too.
    const { results: old } = await db.prepare("SELECT id FROM weddings WHERE studio_id = ? AND couple = 'TechNext Summit'").bind(user.studio_id).all();
    for (const w of old) await deleteWedding(env, user, w.id);
    return;
  }
  const own = await db.prepare('SELECT 1 FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? LIMIT 1').bind(user.studio_id).first();
  if (own) return; // photos uploaded by the person: leave the account as it is
  const { results: ws } = await db.prepare('SELECT id FROM weddings WHERE studio_id = ?').bind(user.studio_id).all();
  for (const w of ws) await deleteWedding(env, user, w.id);
  const { results: cr } = await db.prepare('SELECT id FROM crew WHERE studio_id = ? ORDER BY id LIMIT 4').bind(user.studio_id).all();
  const crew = cr.map((c) => c.id);
  while (crew.length < 4) crew.push((await db.prepare("INSERT INTO crew (studio_id, name, role) VALUES (?, 'Arjun Kapoor', 'Photographer') RETURNING id").bind(user.studio_id).first()).id);
  await seedDemo(req, env, user.studio_id, crew);
}

// Demo accounts made with the earlier wedding sample photos get the current ones instead.
const OLD_WEDDING = ['wedding-couple', 'wedding-pheras', 'wedding-haldi-joy', 'wedding-bride-veil', 'wedding-decor', 'wedding-haldi-family', 'wedding-mehndi-hand', 'wedding-bride-portrait'].map((n) => `'${n}.jpg'`).join(',');
async function swapWeddingPhotos(req, env, studioId) {
  const db = env.DB;
  const { results: ws } = await db.prepare(`SELECT DISTINCT p.wedding_id AS id FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? AND p.filename IN (${OLD_WEDDING})`).bind(studioId).all();
  for (const { id } of ws) {
    const old = `SELECT id FROM photos WHERE wedding_id = ? AND filename IN (${OLD_WEDDING})`;
    await db.batch([
      db.prepare(`DELETE FROM photo_blobs WHERE photo_id IN (${old})`).bind(id),
      db.prepare(`DELETE FROM faces WHERE photo_id IN (${old})`).bind(id),
      db.prepare(`DELETE FROM picks WHERE photo_id IN (${old})`).bind(id),
      db.prepare(`DELETE FROM photos WHERE id IN (${old})`).bind(id),
    ]);
    const cover = await addDemoPhotos(req, env, id, 'Wedding');
    if (cover) await db.prepare(`UPDATE weddings SET cover_photo_id = ? WHERE id = ? AND (cover_photo_id IS NULL OR cover_photo_id NOT IN (SELECT id FROM photos WHERE wedding_id = ?))`).bind(cover, id, id).run();
  }
}

// Face codes of the demo photos (public/demo/faces.json, made with the same face model as uploads).
async function demoFaces(req, env) {
  const r = await env.ASSETS.fetch(new URL('/demo/faces.json', req.url));
  return r.ok ? r.json() : {};
}
const faceStmts = (db, photoId, weddingId, codes) => (codes || []).map((c) => db.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (?, ?, ?)').bind(photoId, weddingId, b64ToDescriptor(c).buffer));

// Demo photos stored before face codes existed get them, so selfie search works in every demo account.
async function backfillDemoFaces(req, env, studioId) {
  const db = env.DB;
  const { results } = await db.prepare("SELECT p.id, p.wedding_id, p.filename FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = ? AND p.face_count = 0 AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.photo_id = p.id) AND (p.filename LIKE 'marathon-%' OR p.filename LIKE 'wedding-%')").bind(studioId).all();
  if (!results.length) return;
  const faces = await demoFaces(req, env);
  for (const p of results) {
    const codes = faces[p.filename.replace(/\.jpg$/, '')];
    if (codes?.length) await db.batch([...faceStmts(db, p.id, p.wedding_id, codes), db.prepare('UPDATE photos SET face_count = ? WHERE id = ?').bind(codes.length, p.id)]);
  }
}

async function addDemoPhotos(req, env, weddingId, kind) {
  need(!await packageInfo(env, weddingId), 400, 'Upload your own photos for packaged events; samples are disabled.');
  const db = env.DB;
  const faces = await demoFaces(req, env);
  let cover = null;
  for (const [name, wd, ht] of DEMO_PHOTOS[kind] || []) {
    const get = async (path) => { const r = await env.ASSETS.fetch(new URL(path, req.url)); return r.ok ? r.arrayBuffer() : null; };
    const full = await get(`/demo/${name}.jpg`), thumb = await get(`/demo/t/${name}.jpg`);
    if (!full || !thumb) continue;
    const codes = faces[name] || [];
    // No copy of the file: the photo points at the site's own sample (see photoFile).
    const p = await db.prepare('INSERT INTO photos (wedding_id, filename, width, height, face_count, blob_key, full_bytes, thumb_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(weddingId, `${name}.jpg`, wd, ht, codes.length, `demo:${name}`, full.byteLength, thumb.byteLength).first();
    if (codes.length) await db.batch(faceStmts(db, p.id, weddingId, codes));
    cover ??= p.id;
  }
  return cover;
}

async function seedDemo(req, env, studioId, crew) {
  const db = env.DB;
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  // A mix of shoots: a marathon and a wedding.
  const weddings = [
    { couple: 'City Half Marathon 2026', kind: 'Sports event', city: 'Mumbai', venue: 'Marine Drive', start: 24, end: 24, client: 'Run Mumbai Club', amount: 90000, status: 'booked',
      fns: [['Start line', 24, '05:30'], ['On the course', 24, '06:30'], ['Finish & medals', 24, '09:00']],
      pays: [['Advance', 30000, -4, true], ['After delivery', 60000, 30, false]],
      tasks: [[0, 'Plan camera spots along the route', -2]] },
    { couple: 'Ananya & Rohan', kind: 'Wedding', city: 'Udaipur', venue: 'Leela Palace', start: 6, end: 8, client: 'Ananya Sharma', amount: 350000, status: 'booked',
      fns: [['Haldi', 6, '10:00'], ['Sangeet', 6, '20:00'], ['Wedding', 7, '19:00'], ['Reception', 8, '20:00']],
      pays: [['Advance', 100000, -20, true], ['Before the wedding', 150000, 2, false], ['On album delivery', 100000, 40, false]],
      tasks: [[0, 'Recce the venue and plan shots', -2]] },
  ];
  for (const w of weddings) {
    const row = await db.prepare(
      `INSERT INTO weddings (studio_id, couple, kind, city, venue, start_date, end_date, client_name, package_amount, status, invite_token, guest_code, gallery_token)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(studioId, w.couple, w.kind, w.city, w.venue, day(w.start), day(w.end), w.client, w.amount, w.status, randomHex(16), randomCode(), randomHex(12)).first();
    const stmts = [];
    for (const [i, [n, d, t]] of w.fns.entries()) {
      const e = await db.prepare('INSERT INTO events (wedding_id, name, date, time, venue) VALUES (?, ?, ?, ?, ?) RETURNING id').bind(row.id, n, day(d), t, w.venue).first();
      stmts.push(db.prepare('INSERT INTO event_crew (event_id, crew_id) VALUES (?, ?)').bind(e.id, crew[i % 3]));
      stmts.push(db.prepare('INSERT INTO event_crew (event_id, crew_id) VALUES (?, ?)').bind(e.id, crew[(i + 1) % 3]));
    }
    for (const [l, a, d, paid] of w.pays) {
      stmts.push(db.prepare(`INSERT INTO payments (wedding_id, label, amount, due_date, paid_at) VALUES (?, ?, ?, ?, ${paid ? "datetime('now')" : 'NULL'})`).bind(row.id, l, a, day(d)));
    }
    for (const [c, title, d] of w.tasks) {
      stmts.push(db.prepare('INSERT INTO tasks (wedding_id, crew_id, title, due_date) VALUES (?, ?, ?, ?)').bind(row.id, crew[c], title, day(w.status === 'shot' ? d : w.start + d)));
    }
    await db.batch(stmts);
    const cover = await addDemoPhotos(req, env, row.id, w.kind);
    if (cover) await db.prepare('UPDATE weddings SET cover_photo_id = ? WHERE id = ?').bind(cover, row.id).run();
  }
}

async function logout(req, env) {
  requireAuthOrigin(req, false);
  const token = cookie(req, 'sid');
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
}

async function me(user, env) {
  if (!user) return json({ user: null });
  const studio = user.studio_id ? await env.DB.prepare('SELECT id, name, phone, upi_id, email, city, address, website, gstin, guest_search, guest_download, invite_message, storage_gb, watermark_v FROM studios WHERE id = ?').bind(user.studio_id).first() : null;
  return json({ user, studio });
}

async function readInvite(env, token) {
  const w = await env.DB.prepare(
    `SELECT w.id, w.couple, w.start_date, w.end_date, w.city, w.client_name, w.client_email, w.client_user_id, s.name AS studio
     FROM weddings w JOIN studios s ON s.id = w.studio_id WHERE w.invite_token = ?`
  ).bind(token).first();
  need(w, 404, 'This invite link is not valid');
  return w;
}
async function acceptInvite(req, env, token) {
  const w = await readInvite(env, token);
  need(!w.client_user_id, 409, 'This invite has already been used. Please log in.');
  const b = await body(req);
  const name = str(b.name, 80), email = str(b.email, 120).toLowerCase(), password = String(b.password || '');
  need(name, 400, 'Please enter your name');
  need(isEmail(email), 400, 'Please enter a valid email');
  need(password.length >= 8, 400, 'Password must be at least 8 characters');
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  need(!exists, 409, 'An account with this email already exists. Please log in.');
  const { hash, salt } = await hashPassword(password);
  const u = await env.DB.prepare(
    "INSERT INTO users (email, name, phone, role, password_hash, salt) VALUES (?, ?, ?, 'client', ?, ?) RETURNING id"
  ).bind(email, name, str(b.phone, 20), hash, salt).first();
  await env.DB.prepare('UPDATE weddings SET client_user_id = ?, client_email = ? WHERE id = ?').bind(u.id, email, w.id).run();
  await ensureLinks(env, 'w.id = ?', w.id);
  const cl = await env.DB.prepare("SELECT id, key_version FROM access_links WHERE wedding_id = ? AND role = 'client' ORDER BY revoked_at IS NOT NULL, id LIMIT 1").bind(w.id).first();
  await env.DB.prepare('INSERT OR IGNORE INTO access_grants (link_id, wedding_id, user_id, key_version) VALUES (?, ?, ?, ?)').bind(cl.id, w.id, u.id, cl.key_version).run();
  return json({ ok: true, role: 'client' }, 201, { 'set-cookie': await startSession(env, u.id) });
}

// ---------- access ----------
// Private sharing: choose a role, sign in, then enter that role's private gallery key.
// Host and guest keys are never interchangeable. Access belongs to the signed-in account;
// every gallery, guest page and photo checks that the grant and key remain active.
// Legacy visitor records remain for audit history, but their cookies no longer authorize access.
const visitorFor = (user, weddingId) => (user?.list || []).filter((v) => v.wedding_id === weddingId).pop() || null;
async function accessFor(env, user, w) {
  if (!user) return null;
  if (user.role === 'photographer' && user.studio_id === w.studio_id) return { owner: true, view: true, download: true, select: false, search: true, client: false, events: null };
  const live = "l.revoked_at IS NULL AND (l.expires_on = '' OR l.expires_on >= date('now'))";
  let results = [];
  // Keys entered on this device (visitors), plus a logged-in account's own grants.
  const ids = (user.list || []).filter((v) => v.wedding_id === w.id).map((v) => v.link_id);
  if (ids.length) results = (await env.DB.prepare(`SELECT l.* FROM access_links l WHERE l.wedding_id = ? AND ${live} AND l.id IN (${ids.map(() => '?').join(',')})`).bind(w.id, ...ids).all()).results;
  if (!user.visitor) {
    results = results.concat((await env.DB.prepare(
      `SELECT l.* FROM access_grants g JOIN access_links l ON l.id = g.link_id WHERE g.user_id = ? AND g.wedding_id = ? AND g.revoked_at IS NULL AND g.key_version = l.key_version AND ${live}`
    ).bind(user.id, w.id).all()).results);
  }
  if (!results.length) return null;
  const a = { owner: false, view: false, download: false, select: false, search: false, client: false, scopes: {} };
  for (const permission of ['view', 'download', 'select', 'search']) a.scopes[permission] = new Set();
  for (const l of results) {
    a.client ||= l.role === 'client';
    for (const permission of Object.keys(a.scopes)) {
      if (!l['can_' + permission]) continue;
      a[permission] = true;
      if (!l.event_ids) a.scopes[permission] = null;
      else if (a.scopes[permission]) l.event_ids.split(',').forEach((x) => a.scopes[permission].add(+x));
    }
  }
  a.events = a.scopes.view;
  const pack = await packageInfo(env, w.id);
  a.packageBlocked = !!pack && !pack.active;
  return a;
}
const eventOk = (a, eventId, permission = 'view') => a.owner || (!a.packageBlocked && (a.scopes ? a.scopes[permission] === null || a.scopes[permission]?.has(eventId) : !a.events || a.events.has(eventId)));
// Every project has two secure keys: one for the client/host and a different one for guests.
const NEW_KEY = 'upper(hex(randomblob(6)))';
async function ensureLinks(env, where, ...binds) {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search)
      SELECT w.id, ${NEW_KEY}, 'client', 'Client / host', 1, 1, 1, 1 FROM weddings w WHERE ${where} AND NOT EXISTS (SELECT 1 FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'client')`).bind(...binds),
    env.DB.prepare(`INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search)
      SELECT w.id, ${NEW_KEY}, 'guest', 'Guests', 1, 1, 0, 1 FROM weddings w WHERE ${where} AND NOT EXISTS (SELECT 1 FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'guest')`).bind(...binds),
  ]);
}
const LINK_KEYS = "(SELECT key FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'client' AND l.revoked_at IS NULL ORDER BY l.id LIMIT 1) AS client_key, (SELECT key FROM access_links l WHERE l.wedding_id = w.id AND l.role = 'guest' AND l.revoked_at IS NULL ORDER BY l.id LIMIT 1) AS guest_key";
const USED = '((SELECT COUNT(*) FROM access_grants g WHERE g.link_id = l.id AND g.key_version = l.key_version) + (SELECT COUNT(*) FROM access_visitors v WHERE v.link_id = l.id AND v.revoked_at IS NULL))';
const cleanKey = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
const linkStatus = (l) => (l.revoked_at ? 'revoked' : l.expires_on && l.expires_on < new Date().toISOString().slice(0, 10) ? 'expired' : l.max_uses && l.used >= l.max_uses ? 'full' : 'ok');
const linkDest = (l) => (l.can_view && (l.gallery_on || !l.can_search) ? '/p/' + l.gallery_token : l.can_search ? '/g/' + l.guest_code : '/p/' + l.gallery_token);
const STATUS_MSG = { revoked: 'This key was turned off by the photographer.', expired: 'This key has expired.', full: 'This key has reached its limit of people.' };
// Entry with a key from "Who are you?": role decides which kind of key is accepted.
async function enterWithKey(req, env) {
  const user = await currentUser(req, env);
  need(user, 401, 'Please sign in before entering your gallery key.');
  need(req.headers.get('origin') === new URL(req.url).origin && req.headers.get('content-type')?.startsWith('application/json'), 403, 'Please enter your key from this website.');
  // Keys are 12 random characters; still, stop anyone trying many keys.
  await rateLimit(env, 'key:' + user.id, 15, 900, HttpError, 'Too many key attempts. Please wait and check the key with your photographer');
  await rateLimit(env, 'key-ip:' + clientIp(req), 40, 900, HttpError, 'Too many key attempts. Please wait and check the key with your photographer');
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : b.role === 'guest' ? 'guest' : '';
  need(role, 400, 'Please choose who you are');
  const key = cleanKey(b.key);
  const label = role === 'client' ? 'host access key' : 'guest access key';
  need(key, 400, `Please enter your ${label}`);
  const l = key.length >= 8 ? await env.DB.prepare(
    `SELECT l.*, w.gallery_token, w.guest_code, w.gallery_on, ${USED} AS used FROM access_links l JOIN weddings w ON w.id = l.wedding_id WHERE l.key = ? AND l.role = ?`
  ).bind(key, role).first() : null;
  need(l, 403, `That ${label} isn’t right. Please check it with your photographer.`);
  const grant = await env.DB.prepare('SELECT id, revoked_at, key_version FROM access_grants WHERE link_id = ? AND user_id = ?').bind(l.id, user.id).first();
  need(!grant?.revoked_at, 403, 'Your access was removed. Please contact your photographer.');
  const st = linkStatus(l);
  need(st === 'ok' || (st === 'full' && grant?.key_version === l.key_version), 403, STATUS_MSG[st] + ' Please ask your photographer for a new one.');
  // Recheck capacity and the exact live key inside the insert, so simultaneous entries cannot exceed max_uses.
  const joined = await env.DB.prepare(`INSERT INTO access_grants (link_id, wedding_id, user_id, key_version)
    SELECT l.id, l.wedding_id, ?, l.key_version FROM access_links l
    WHERE l.id = ? AND l.key = ? AND l.revoked_at IS NULL AND (l.expires_on = '' OR l.expires_on >= date('now'))
      AND (l.max_uses = 0 OR ${USED} < l.max_uses OR EXISTS (
        SELECT 1 FROM access_grants g WHERE g.link_id = l.id AND g.user_id = ? AND g.key_version = l.key_version AND g.revoked_at IS NULL))
    ON CONFLICT(link_id, user_id) DO UPDATE SET key_version = excluded.key_version WHERE access_grants.revoked_at IS NULL`)
    .bind(user.id, l.id, key, user.id).run();
  need(joined.meta.changes, 403, 'This key is no longer available or has reached its limit. Please ask your photographer.');
  if (role === 'client' && user.role === 'client' && !(await env.DB.prepare('SELECT 1 FROM weddings WHERE client_user_id = ?').bind(user.id).first()))
    await env.DB.prepare('UPDATE weddings SET client_user_id = ?, client_email = ? WHERE id = ? AND client_user_id IS NULL').bind(user.id, user.email, l.wedding_id).run();
  return json({ ok: true, dest: linkDest(l) }, 201);
}
// Photographer: manage a project's access links and the people who joined.
const LINK_FLAGS = ['can_view', 'can_download', 'can_select', 'can_search'];
function linkFields(b, w) {
  const f = {};
  if ('label' in b) f.label = str(b.label, 60);
  for (const k of LINK_FLAGS) if (k in b) f[k] = b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' ? 1 : 0;
  if ('max_uses' in b) f.max_uses = Math.max(0, Math.min(100000, int(b.max_uses) || 0));
  if ('expires_on' in b) { const d = str(b.expires_on, 10); need(!d || /^\d{4}-\d{2}-\d{2}$/.test(d), 400, 'Please pick a valid expiry date'); f.expires_on = d; }
  if ('event_ids' in b) f.event_ids = (Array.isArray(b.event_ids) ? b.event_ids : String(b.event_ids || '').split(',')).map((x) => int(x)).filter(Boolean).join(',');
  return f;
}
async function listLinks(env, user, wid) {
  await ownWedding(env, user, wid);
  await ensureLinks(env, 'w.id = ?', wid);
  const { results: links } = await env.DB.prepare(`SELECT l.*, ${USED} AS used FROM access_links l WHERE l.wedding_id = ? ORDER BY l.revoked_at IS NOT NULL, l.id`).bind(wid).all();
  const { results: people } = await env.DB.prepare(
    `SELECT 'g' AS kind, g.id, g.link_id, g.revoked_at, g.created_at, u.name, u.email FROM access_grants g JOIN users u ON u.id = g.user_id WHERE g.wedding_id = ?
     UNION ALL SELECT 'v', v.id, v.link_id, v.revoked_at, v.created_at, v.name, v.email FROM access_visitors v WHERE v.wedding_id = ? ORDER BY 5 DESC`
  ).bind(wid, wid).all();
  return json({ links: links.map((l) => ({ ...l, status: linkStatus(l), people: people.filter((p) => p.link_id === l.id) })) });
}
async function createLink(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : 'guest';
  const f = { label: role === 'client' ? 'Client / host' : 'Guests', can_view: 1, can_download: 1, can_select: role === 'client' ? 1 : 0, can_search: 1, max_uses: 0, expires_on: '', event_ids: '', ...linkFields(b) };
  if (!f.label) f.label = role === 'client' ? 'Client / host' : 'Guests';
  const key = await freshKey(env);
  const l = await env.DB.prepare(
    'INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search, max_uses, expires_on, event_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, key'
  ).bind(wid, key, role, f.label, f.can_view, f.can_download, f.can_select, f.can_search, f.max_uses, f.expires_on, f.event_ids).first();
  return json(l, 201);
}
// Sharing reuses the saved role key. Only explicit access-link regeneration
// replaces a key and ends existing grants.
async function generateKey(req, env, user, wid) {
  const w = await ownWedding(env, user, wid);
  const b = await body(req);
  const role = b.role === 'client' ? 'client' : b.role === 'guest' ? 'guest' : '';
  need(role, 400, 'Choose host or guest');
  await ensureLinks(env, 'w.id = ?', wid);
  const l = await env.DB.prepare('SELECT id, key FROM access_links WHERE wedding_id = ? AND role = ? ORDER BY revoked_at IS NOT NULL, id LIMIT 1').bind(wid, role).first();
  await env.DB.prepare('UPDATE weddings SET gallery_on = 1 WHERE id = ?').bind(wid).run();
  return json({ key: l.key, role, gallery_token: w.gallery_token }, 201);
}
async function freshKey(env) {
  let key = randomCode(12);
  for (let i = 0; i < 5 && (await env.DB.prepare('SELECT 1 FROM access_links WHERE key = ?').bind(key).first()); i++) key = randomCode(12);
  return key;
}
async function ownLink(env, user, id) {
  requirePhotographer(user);
  const l = await env.DB.prepare('SELECT l.* FROM access_links l JOIN weddings w ON w.id = l.wedding_id WHERE l.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(l, 404, 'Access link not found');
  return l;
}
async function updateLink(req, env, user, id) {
  const link = await ownLink(env, user, id);
  const b = await body(req);
  const f = linkFields(b);
  if ('can_download' in f && f.can_download !== link.can_download && f.can_download === 0) await needFeature(env, user.studio_id, 'downloads');
  if ('can_select' in f && f.can_select !== link.can_select && f.can_select === 1) await needFeature(env, user.studio_id, 'selection');
  if (['event_ids', 'expires_on'].some((k) => k in f && f[k] && f[k] !== link[k]) || ('max_uses' in f && f.max_uses && f.max_uses !== link.max_uses)) await needFeature(env, user.studio_id, 'access');
  if ('revoked' in b) f.revoked_at = b.revoked ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
  if (b.regenerate) {
    // New key: the old key stops working and everyone who entered with it must enter the new one.
    f.key = await freshKey(env);
    f.key_version = link.key_version + 1;
    await env.DB.prepare("UPDATE access_visitors SET revoked_at = datetime('now') WHERE link_id = ? AND revoked_at IS NULL").bind(id).run();
  }
  const keys = Object.keys(f);
  if (keys.length) await env.DB.prepare(`UPDATE access_links SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).bind(...keys.map((k) => f[k]), id).run();
  return json({ ok: true, key: f.key });
}
async function updateVisitor(req, env, user, id) {
  requirePhotographer(user);
  const v = await env.DB.prepare('SELECT v.id FROM access_visitors v JOIN weddings w ON w.id = v.wedding_id WHERE v.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(v, 404, 'Not found');
  const b = await body(req);
  await env.DB.prepare(`UPDATE access_visitors SET revoked_at = ${b.revoked ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}
async function updateGrant(req, env, user, id) {
  requirePhotographer(user);
  const g = await env.DB.prepare('SELECT g.id FROM access_grants g JOIN weddings w ON w.id = g.wedding_id WHERE g.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(g, 404, 'Not found');
  const b = await body(req);
  await env.DB.prepare(`UPDATE access_grants SET revoked_at = ${b.revoked ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

function requirePhotographer(user) { need(user, 401, 'Please log in'); need(user.role === 'photographer', 403, 'Only photographers can do this'); }
async function ownWedding(env, user, id) {
  requirePhotographer(user);
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first();
  need(w, 404, 'Wedding not found');
  return w;
}
async function clientWedding(env, user) {
  need(user, 401, 'Please log in');
  need(user.role === 'client', 403, 'Only the couple can do this');
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE client_user_id = ? ORDER BY id DESC LIMIT 1').bind(user.id).first();
  need(w, 404, 'No wedding is linked to your account yet');
  const a = await accessFor(env, user, w);
  need(a?.client && a.view && w.gallery_on, 403, 'Your gallery access is no longer available.');
  return w;
}
async function weddingForViewer(env, user, id) {
  need(user, 401, 'Please log in');
  if (user.role === 'photographer') return ownWedding(env, user, id);
  const w = await clientWedding(env, user);
  need(w.id === id, 404, 'Wedding not found');
  return w;
}
async function guestFor(env, user, w) {
  const v = visitorFor(user, w.id);
  if (v) return env.DB.prepare('SELECT * FROM guests WHERE wedding_id = ? AND visitor_id = ? ORDER BY id LIMIT 1').bind(w.id, v.id).first();
  if (user.visitor) return null;
  return env.DB.prepare('SELECT * FROM guests WHERE wedding_id = ? AND user_id = ? ORDER BY id LIMIT 1').bind(w.id, user.id).first();
}

// ---------- shared reads ----------
async function eventsWithCrew(env, weddingIds) {
  if (!weddingIds.length) return [];
  const q = weddingIds.map(() => '?').join(',');
  const { results: ev } = await env.DB.prepare(`SELECT * FROM events WHERE wedding_id IN (${q}) ORDER BY date, time`).bind(...weddingIds).all();
  if (!ev.length) return [];
  const eq = ev.map(() => '?').join(',');
  const { results: ec } = await env.DB.prepare(`SELECT event_id, crew_id FROM event_crew WHERE event_id IN (${eq})`).bind(...ev.map((e) => e.id)).all();
  return ev.map((e) => ({ ...e, crew: ec.filter((x) => x.event_id === e.id).map((x) => x.crew_id) }));
}
async function photoList(env, weddingId) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.event_id, p.width, p.height, p.face_count, p.faces_pending, p.filename, p.folder_path,
            EXISTS(SELECT 1 FROM picks k WHERE k.wedding_id = p.wedding_id AND k.photo_id = p.id) AS picked
     FROM photos p WHERE p.wedding_id = ? ORDER BY p.id`
  ).bind(weddingId).all();
  return results;
}

// ---------- photographer ----------
async function overview(env, user) {
  requirePhotographer(user);
  const sid = user.studio_id;
  const studio = await env.DB.prepare('SELECT id, name, phone, upi_id, email, city, address, website, gstin, guest_search, guest_download, invite_message, storage_gb FROM studios WHERE id = ?').bind(sid).first();
  await ensureLinks(env, 'w.studio_id = ?', sid);
  const { results: weddings } = await env.DB.prepare(
    `SELECT w.*, ${LINK_KEYS},
      (SELECT COUNT(*) FROM photos p WHERE p.wedding_id = w.id) AS photo_count,
      (SELECT COUNT(*) FROM picks k WHERE k.wedding_id = w.id) AS pick_count,
      (SELECT COUNT(*) FROM guests g WHERE g.wedding_id = w.id) AS guest_count,
      (SELECT COUNT(*) FROM events e WHERE e.wedding_id = w.id) AS event_count,
      (SELECT COALESCE(SUM(amount),0) FROM payments y WHERE y.wedding_id = w.id AND y.paid_at IS NULL) AS due_amount,
      (SELECT COALESCE(SUM(amount),0) FROM payments y WHERE y.wedding_id = w.id AND y.paid_at IS NOT NULL) AS paid_amount
     FROM weddings w WHERE w.studio_id = ? ORDER BY w.start_date DESC, w.id DESC`
  ).bind(sid).all();
  const ids = weddings.map((w) => w.id);
  const events = await eventsWithCrew(env, ids);
  const { results: crew } = await env.DB.prepare('SELECT * FROM crew WHERE studio_id = ? ORDER BY name').bind(sid).all();
  const q = ids.map(() => '?').join(',') || 'NULL';
  const { results: tasks } = ids.length
    ? await env.DB.prepare(`SELECT * FROM tasks WHERE wedding_id IN (${q}) ORDER BY status = 'done', due_date, id`).bind(...ids).all()
    : { results: [] };
  const { results: payments } = ids.length
    ? await env.DB.prepare(`SELECT * FROM payments WHERE wedding_id IN (${q}) ORDER BY due_date`).bind(...ids).all()
    : { results: [] };
  const weekPhotos = ids.length
    ? (await env.DB.prepare(`SELECT COUNT(*) AS n FROM photos WHERE wedding_id IN (${q}) AND created_at > datetime('now','-7 days')`).bind(...ids).first()).n
    : 0;
  const { results: items } = await env.DB.prepare('SELECT * FROM calendar_items WHERE studio_id = ? ORDER BY date, time, id').bind(sid).all();
  return json({ studio, weddings, events, crew, tasks, payments, weekPhotos, items });
}

const STUDIO_TEXT = { name: 80, phone: 20, upi_id: 80, email: 120, city: 60, address: 200, website: 120, gstin: 20, invite_message: 500 };
async function updateStudio(req, env, user) {
  requirePhotographer(user);
  const b = await body(req);
  const sets = [], vals = [];
  for (const [k, max] of Object.entries(STUDIO_TEXT)) if (k in b) { sets.push(`${k} = ?`); vals.push(str(b[k], max)); }
  for (const k of ['guest_search', 'guest_download']) if (k in b) { sets.push(`${k} = ?`); vals.push(b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' ? 1 : 0); }
  if ('name' in b) need(str(b.name), 400, 'Please enter the studio name');
  if (b.upi_id) need(/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(str(b.upi_id)), 400, 'That UPI ID does not look right (example: yourstudio@okhdfc)');
  if (b.email) need(isEmail(str(b.email)), 400, 'Please enter a valid studio email');
  if (sets.length) await env.DB.prepare(`UPDATE studios SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, user.studio_id).run();
  return json({ ok: true });
}

async function updateAccount(req, env, user) {
  need(user, 401, 'Please log in');
  const b = await body(req);
  const name = str(b.name, 80), email = str(b.email, 120).toLowerCase(), phone = str(b.phone, 20);
  need(name, 400, 'Please enter your name');
  need(isEmail(email), 400, 'Please enter a valid email');
  const other = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND id != ?').bind(email, user.id).first();
  need(!other, 409, 'Another account already uses this email');
  await env.DB.prepare('UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?').bind(name, email, phone, user.id).run();
  return json({ ok: true });
}
async function changePassword(req, env, user) {
  need(user, 401, 'Please log in');
  await rateLimit(env, 'change-pw:' + user.id, 10, 900, HttpError);
  const b = await body(req);
  const u = await env.DB.prepare('SELECT password_hash, salt FROM users WHERE id = ?').bind(user.id).first();
  const { hash } = await hashPassword(String(b.current || ''), u.salt);
  need(safeEqual(hash, u.password_hash), 400, 'Your current password is not correct');
  const next = String(b.password || '');
  need(next.length >= 8, 400, 'The new password must be at least 8 characters');
  need(next.length <= 200, 400, 'That password is too long');
  const h = await hashPassword(next);
  // Other devices are signed out; this one stays signed in.
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(h.hash, h.salt, user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, await sha256(cookie(req, 'sid') || '')),
  ]);
  return json({ ok: true });
}

// ---------- calendar items (bookings, events, reminders) ----------
const KINDS = ['booking', 'event', 'reminder'];
async function saveItem(req, env, user, id) {
  requirePhotographer(user);
  const b = await body(req);
  if (id) need(await env.DB.prepare('SELECT 1 FROM calendar_items WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first(), 404, 'Not found');
  if (!(id && Object.keys(b).length === 1 && 'done' in b)) await needFeature(env, user.studio_id, 'calendar');
  if (id && Object.keys(b).length === 1 && 'done' in b) {
    await env.DB.prepare('UPDATE calendar_items SET done = ? WHERE id = ?').bind(b.done ? 1 : 0, id).run();
    return json({ ok: true });
  }
  const title = str(b.title, 120), date = str(b.date, 10), kind = KINDS.includes(b.kind) ? b.kind : 'event';
  need(title, 400, 'Please enter a title');
  need(/^\d{4}-\d{2}-\d{2}$/.test(date), 400, 'Please pick a date');
  let wid = int(b.wedding_id) || null;
  if (wid) need(await env.DB.prepare('SELECT 1 FROM weddings WHERE id = ? AND studio_id = ?').bind(wid, user.studio_id).first(), 404, 'Wedding not found');
  const vals = [kind, title, date, str(b.time, 5), str(b.notes, 500), wid];
  if (id) {
    await env.DB.prepare('UPDATE calendar_items SET kind = ?, title = ?, date = ?, time = ?, notes = ?, wedding_id = ? WHERE id = ?').bind(...vals, id).run();
    return json({ ok: true });
  }
  const r = await env.DB.prepare('INSERT INTO calendar_items (kind, title, date, time, notes, wedding_id, studio_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id').bind(...vals, user.studio_id).first();
  return json({ id: r.id }, 201);
}

// ---------- all photos and storage ----------
async function allPhotos(env, user) {
  requirePhotographer(user);
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.wedding_id, p.event_id, p.width, p.height, p.face_count, e.name AS event_name,
            EXISTS(SELECT 1 FROM picks k WHERE k.wedding_id = p.wedding_id AND k.photo_id = p.id) AS picked
     FROM photos p JOIN weddings w ON w.id = p.wedding_id LEFT JOIN events e ON e.id = p.event_id
     WHERE w.studio_id = ? ORDER BY p.id DESC LIMIT 2000`
  ).bind(user.studio_id).all();
  return json(results);
}
async function storage(env, user) {
  requirePhotographer(user);
  const { results } = await env.DB.prepare(
    `SELECT w.id, w.couple, w.start_date, w.end_date, w.status,
       (SELECT COUNT(*) FROM photos p WHERE p.wedding_id = w.id) AS photos,
       (SELECT COUNT(*) FROM gallery_videos v WHERE v.wedding_id = w.id) AS videos,
       ${projectBytes} AS bytes,
       (SELECT COALESCE(SUM(LENGTH(b.data)),0) FROM photo_blobs b JOIN photos p ON p.id = b.photo_id WHERE p.wedding_id = w.id AND b.kind = 'thumb')
         + (SELECT COALESCE(SUM(p.thumb_bytes),0) FROM photos p WHERE p.wedding_id = w.id AND p.blob_key != '') AS thumb_bytes
     FROM weddings w WHERE w.studio_id = ? ORDER BY bytes DESC`
  ).bind(user.studio_id).all();
  const u = await uploadsOf(env, user.studio_id);
  return json({ weddings: results, quota_bytes: quotaBytes(u), used_bytes: results.reduce((t, w) => t + w.bytes, 0), ...usageJson(u) });
}

const WEDDING_FIELDS = ['couple', 'city', 'venue', 'start_date', 'end_date', 'client_name', 'client_phone', 'client_email', 'status'];

async function createWedding(req, env, user) {
  requirePhotographer(user);
  const b = await body(req);
  const couple = str(b.couple, 80);
  need(couple, 400, 'Please enter a name');
  let code = randomCode();
  for (let i = 0; i < 5 && (await env.DB.prepare('SELECT 1 FROM weddings WHERE guest_code = ?').bind(code).first()); i++) code = randomCode();
  const w = await env.DB.prepare(
    `INSERT INTO weddings (studio_id, couple, city, venue, start_date, end_date, client_name, client_phone, client_email, package_amount, invite_token, guest_code, gallery_token, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(user.studio_id, couple, str(b.city, 60), str(b.venue, 120), str(b.start_date, 10), str(b.end_date, 10),
    str(b.client_name, 80), str(b.client_phone, 20), str(b.client_email, 120).toLowerCase(), int(b.package_amount), randomHex(16), code, randomHex(12), str(b.kind, 40) || 'Wedding').first();
  const fns = Array.isArray(b.functions) ? b.functions.map((f) => str(f, 40)).filter(Boolean).slice(0, 12) : [];
  if (fns.length) {
    await env.DB.batch(fns.map((f) => env.DB.prepare('INSERT INTO events (wedding_id, name, date, venue) VALUES (?, ?, ?, ?)').bind(w.id, f, str(b.start_date, 10), str(b.venue, 120))));
  }
  return json({ id: w.id }, 201);
}

async function weddingDetail(env, user, id) {
  await ownWedding(env, user, id);
  await ensureLinks(env, 'w.id = ?', id);
  const w = await env.DB.prepare(`SELECT w.*, ${LINK_KEYS} FROM weddings w WHERE w.id = ?`).bind(id).first();
  const events = await eventsWithCrew(env, [id]);
  const [{ results: payments }, { results: tasks }, { results: crew }, photos, guests] = await Promise.all([
    env.DB.prepare('SELECT * FROM payments WHERE wedding_id = ? ORDER BY due_date, id').bind(id).all(),
    env.DB.prepare("SELECT * FROM tasks WHERE wedding_id = ? ORDER BY status = 'done', due_date, id").bind(id).all(),
    env.DB.prepare('SELECT * FROM crew WHERE studio_id = ? ORDER BY name').bind(user.studio_id).all(),
    photoList(env, id),
    env.DB.prepare(
      `SELECT COUNT(*) AS guests, COALESCE(SUM(downloads),0) AS downloads,
        (SELECT COUNT(*) FROM guest_matches m JOIN guests g2 ON g2.id = m.guest_id WHERE g2.wedding_id = ?) AS matches
       FROM guests WHERE wedding_id = ?`
    ).bind(id, id).first(),
  ]);
  const { results: guestList } = await env.DB.prepare(
    `SELECT g.name, g.phone, g.downloads, g.created_at, (SELECT COUNT(*) FROM guest_matches m WHERE m.guest_id = g.id) AS found
     FROM guests g WHERE g.wedding_id = ? ORDER BY g.id DESC LIMIT 100`
  ).bind(id).all();
  const clientUser = w.client_user_id ? await env.DB.prepare('SELECT name, email FROM users WHERE id = ?').bind(w.client_user_id).first() : null;
  const uploads = usageJson(await uploadsOf(env, w.studio_id));
  return json({ wedding: w, events, payments, tasks, crew, photos, guests, guestList, clientUser, uploads });
}

async function updateWedding(req, env, user, id) {
  const current = await ownWedding(env, user, id);
  const b = await body(req);
  const start = 'start_date' in b ? str(b.start_date, 120) : current.start_date;
  const end = 'end_date' in b ? str(b.end_date, 120) : current.end_date;
  need(!start || !end || end >= start, 400, 'The last day is before the first day');
  const themeDefaults = { gallery_style: 'ivory', gallery_cover: 'inset', gallery_font: 'modern', gallery_size: 'regular', gallery_gap: 'airy', gallery_layout: 'masonry', gallery_corner: 'square' };
  if (Object.entries(themeDefaults).some(([k, d]) => lockedChange(b, current, k, d))) await needFeature(env, current.studio_id, 'themes');
  if (lockedChange(b, current, 'wm_on', 0, flag)) await needFeature(env, current.studio_id, 'watermark');
  if (lockedChange(b, current, 'gallery_download', 1, flag)) await needFeature(env, current.studio_id, 'downloads');
  const sets = [], vals = [];
  for (const f of WEDDING_FIELDS) if (f in b) { sets.push(`${f} = ?`); vals.push(str(b[f], 120)); }
  if ('package_amount' in b) { sets.push('package_amount = ?'); vals.push(int(b.package_amount)); }
  if ('cover_photo_id' in b) {
    const cid = int(b.cover_photo_id) || null;
    if (cid) need(await env.DB.prepare('SELECT 1 FROM photos WHERE id = ? AND wedding_id = ?').bind(cid, id).first(), 404, 'Photo not found');
    sets.push('cover_photo_id = ?'); vals.push(cid);
  }
  if ('gallery_title' in b) { sets.push('gallery_title = ?'); vals.push(str(b.gallery_title, 80)); }
  if ('gallery_subtitle' in b) { sets.push('gallery_subtitle = ?'); vals.push(str(b.gallery_subtitle, 80)); }
  if ('gallery_style' in b) { sets.push('gallery_style = ?'); vals.push(['ivory', 'sand', 'noir'].includes(b.gallery_style) ? b.gallery_style : 'ivory'); }
  const pick = (k, opts) => { if (k in b) { sets.push(k + ' = ?'); vals.push(opts.includes(b[k]) ? b[k] : opts[0]); } };
  pick('gallery_cover', ['inset', 'full', 'split', 'none']); pick('gallery_font', ['modern', 'classic']);
  pick('gallery_size', ['regular', 'large']); pick('gallery_gap', ['airy', 'tight']);
  pick('gallery_layout', ['masonry', 'feature', 'duo', 'pair', 'offset', 'grid', 'portrait', 'mosaic', 'rows', 'editorial', 'story']); pick('gallery_corner', ['square', 'soft']); pick('wm_pos', ['br', 'bc', 'bl', 'mr', 'c', 'ml', 'tr', 'tc', 'tl']);
  if ('wm_size' in b) { sets.push('wm_size = ?'); vals.push(Math.max(4, Math.min(60, int(b.wm_size) || 18))); }
  for (const k of ['wm_x', 'wm_y']) if (k in b) { sets.push(k + ' = ?'); vals.push(Math.max(-1, Math.min(100, Math.round(+b[k])))); }
  if ('wm_color' in b) { sets.push('wm_color = ?'); vals.push(/^#[0-9a-f]{6}$/i.test(b.wm_color || '') ? b.wm_color.toLowerCase() : ''); }
  if ('wm_opacity' in b) { sets.push('wm_opacity = ?'); vals.push(Math.max(5, Math.min(100, int(b.wm_opacity) || 70))); }
  if ('kind' in b) { sets.push('kind = ?'); vals.push(str(b.kind, 40) || 'Wedding'); }
  if ('gallery_focus' in b) { sets.push('gallery_focus = ?'); vals.push(Math.max(0, Math.min(100, int(b.gallery_focus)))); }
  for (const k of ['gallery_on', 'gallery_download', 'wm_on', 'wm_invert']) if (k in b) { sets.push(`${k} = ?`); vals.push(b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' ? 1 : 0); }
  if (sets.length) await env.DB.prepare(`UPDATE weddings SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  return json({ ok: true });
}

async function deleteWedding(env, user, id) {
  await ownWedding(env, user, id);
  const db = env.DB;
  const { results: videoKeys } = await db.prepare('SELECT blob_key FROM gallery_videos WHERE wedding_id = ?').bind(id).all();
  if (videoKeys.length) {
    need(s3On(env), 503, 'Cloud storage is not connected.');
    await s3Delete(env, videoKeys.map(v => v.blob_key));
  }
  // The project and its photos stay restorable for 30 days (their files are removed by the trash purge).
  await trashProject(env, id);
  await trashPhotos(env, (await db.prepare('SELECT id FROM photos WHERE wedding_id = ?').bind(id).all()).results.map((r) => r.id));
  await db.batch([
    db.prepare('DELETE FROM gallery_videos WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM live_sources WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM live_uploads WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM photo_blobs WHERE photo_id IN (SELECT id FROM photos WHERE wedding_id = ?)').bind(id),
    db.prepare('UPDATE calendar_items SET wedding_id = NULL WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM faces WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM photos WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM picks WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM guest_matches WHERE guest_id IN (SELECT id FROM guests WHERE wedding_id = ?)').bind(id),
    db.prepare('DELETE FROM guest_faces WHERE guest_id IN (SELECT id FROM guests WHERE wedding_id = ?)').bind(id),
    db.prepare('DELETE FROM guests WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM event_crew WHERE event_id IN (SELECT id FROM events WHERE wedding_id = ?)').bind(id),
    db.prepare('DELETE FROM events WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM tasks WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM payments WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM package_payments WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM event_packages WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM access_grants WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM access_links WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM access_visitors WHERE wedding_id = ?').bind(id),
    db.prepare('DELETE FROM weddings WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function setEventCrew(env, user, eventId, crewIds) {
  if (!Array.isArray(crewIds)) return;
  const ids = crewIds.map(int).filter(Boolean);
  const { results: own } = ids.length
    ? await env.DB.prepare(`SELECT id FROM crew WHERE studio_id = ? AND id IN (${ids.map(() => '?').join(',')})`).bind(user.studio_id, ...ids).all()
    : { results: [] };
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_crew WHERE event_id = ?').bind(eventId),
    ...own.map((c) => env.DB.prepare('INSERT INTO event_crew (event_id, crew_id) VALUES (?, ?)').bind(eventId, c.id)),
  ]);
}
async function createEvent(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  need(str(b.name), 400, 'Please name the function');
  const e = await env.DB.prepare('INSERT INTO events (wedding_id, name, date, time, venue, notes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(wid, str(b.name, 40), str(b.date, 10), str(b.time, 10), str(b.venue, 120), str(b.notes, 400)).first();
  await setEventCrew(env, user, e.id, b.crew);
  return json({ id: e.id }, 201);
}
async function ownEvent(env, user, id) {
  requirePhotographer(user);
  const e = await env.DB.prepare('SELECT e.* FROM events e JOIN weddings w ON w.id = e.wedding_id WHERE e.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(e, 404, 'Function not found');
  return e;
}
async function updateEvent(req, env, user, id) {
  const e = await ownEvent(env, user, id);
  const b = await body(req);
  await env.DB.prepare('UPDATE events SET name = ?, date = ?, time = ?, venue = ?, notes = ? WHERE id = ?')
    .bind(str(b.name ?? e.name, 40) || e.name, str(b.date ?? e.date, 10), str(b.time ?? e.time, 10), str(b.venue ?? e.venue, 120), str(b.notes ?? e.notes, 400), id).run();
  await setEventCrew(env, user, id, b.crew);
  return json({ ok: true });
}
async function deleteEvent(env, user, id) {
  await ownEvent(env, user, id);
  need(!await env.DB.prepare('SELECT id FROM gallery_videos WHERE event_id = ? LIMIT 1').bind(id).first(), 409, 'Move or remove the videos in this section before deleting it.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_crew WHERE event_id = ?').bind(id),
    env.DB.prepare('UPDATE photos SET event_id = NULL WHERE event_id = ?').bind(id),
    env.DB.prepare('DELETE FROM events WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function createCrew(req, env, user) {
  requirePhotographer(user);
  await needFeature(env, user.studio_id, 'team');
  const b = await body(req);
  need(str(b.name), 400, 'Please enter a name');
  need(!b.email || isEmail(str(b.email)), 400, 'Please enter a valid email');
  const c = await env.DB.prepare('INSERT INTO crew (studio_id, name, role, phone, email, notes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(user.studio_id, str(b.name, 60), str(b.role, 40) || 'Photographer', str(b.phone, 20), str(b.email, 120).toLowerCase(), str(b.notes, 300)).first();
  return json({ id: c.id }, 201);
}
async function updateCrew(req, env, user, id) {
  requirePhotographer(user);
  need(await env.DB.prepare('SELECT 1 FROM crew WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first(), 404, 'Team member not found');
  await needFeature(env, user.studio_id, 'team');
  const b = await body(req);
  const sets = [], vals = [];
  const text = { name: 60, role: 40, phone: 20, email: 120, notes: 300 };
  for (const [k, max] of Object.entries(text)) if (k in b) { sets.push(`${k} = ?`); vals.push(str(b[k], max)); }
  if ('name' in b) need(str(b.name), 400, 'Please enter a name');
  if (b.email) need(isEmail(str(b.email)), 400, 'Please enter a valid email');
  if ('active' in b) { sets.push('active = ?'); vals.push(b.active ? 1 : 0); }
  if (sets.length) await env.DB.prepare(`UPDATE crew SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  return json({ ok: true });
}
async function deleteCrew(env, user, id) {
  requirePhotographer(user);
  const c = await env.DB.prepare('SELECT id FROM crew WHERE id = ? AND studio_id = ?').bind(id, user.studio_id).first();
  need(c, 404, 'Team member not found');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM event_crew WHERE crew_id = ?').bind(id),
    env.DB.prepare('UPDATE tasks SET crew_id = NULL WHERE crew_id = ?').bind(id),
    env.DB.prepare('DELETE FROM crew WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function createTask(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  need(str(b.title), 400, 'Please describe the task');
  const t = await env.DB.prepare('INSERT INTO tasks (wedding_id, crew_id, title, due_date) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(wid, int(b.crew_id) || null, str(b.title, 120), str(b.due_date, 10)).first();
  return json({ id: t.id }, 201);
}
async function ownTask(env, user, id) {
  requirePhotographer(user);
  const t = await env.DB.prepare('SELECT t.* FROM tasks t JOIN weddings w ON w.id = t.wedding_id WHERE t.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(t, 404, 'Task not found');
  return t;
}
async function updateTask(req, env, user, id) {
  const t = await ownTask(env, user, id);
  const b = await body(req);
  const status = ['todo', 'doing', 'done'].includes(b.status) ? b.status : t.status;
  const crewId = 'crew_id' in b ? int(b.crew_id) || null : t.crew_id;
  await env.DB.prepare('UPDATE tasks SET status = ?, crew_id = ?, title = ?, due_date = ? WHERE id = ?')
    .bind(status, crewId, str(b.title ?? t.title, 120) || t.title, str(b.due_date ?? t.due_date, 10), id).run();
  return json({ ok: true });
}

async function createPayment(req, env, user, wid) {
  await ownWedding(env, user, wid);
  const b = await body(req);
  const amount = int(b.amount);
  need(amount > 0, 400, 'Please enter an amount');
  const p = await env.DB.prepare('INSERT INTO payments (wedding_id, label, amount, due_date) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(wid, str(b.label, 60) || 'Payment', amount, str(b.due_date, 10)).first();
  return json({ id: p.id }, 201);
}
async function ownPayment(env, user, id) {
  requirePhotographer(user);
  const p = await env.DB.prepare('SELECT y.* FROM payments y JOIN weddings w ON w.id = y.wedding_id WHERE y.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(p, 404, 'Payment not found');
  return p;
}
async function updatePayment(req, env, user, id) {
  await ownPayment(env, user, id);
  const b = await body(req);
  await env.DB.prepare(`UPDATE payments SET paid_at = ${b.paid ? "datetime('now')" : 'NULL'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

// The browser uploads JPEGs after compression; never trust a file's name, MIME type or claimed dimensions.
function jpegDimensions(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  need(bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9, 400, 'Please upload a valid JPEG photo.');
  let offset = 2, dimensions;
  while (offset + 3 < bytes.length) {
    need(bytes[offset++] === 0xff, 400, 'Please upload a valid JPEG photo.');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda) { need(dimensions, 400, 'Please upload a valid JPEG photo.'); return dimensions; }
    need(marker !== 0xd9 && offset + 2 <= bytes.length, 400, 'Please upload a valid JPEG photo.');
    const length = view.getUint16(offset);
    need(length >= 2 && offset + length <= bytes.length - 2, 400, 'Please upload a valid JPEG photo.');
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      need(length >= 8, 400, 'Please upload a valid JPEG photo.');
      const height = view.getUint16(offset + 3), width = view.getUint16(offset + 5);
      need(width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 40_000_000, 400, 'Photo dimensions are too large or invalid.');
      dimensions = { width, height };
    }
    offset += length;
  }
  throw new HttpError(400, 'Please upload a valid JPEG photo.');
}
// live: { w, eventId, via: 'ftp', sourceId } for photos forwarded by the camera relay (see worker/live.js).
async function uploadPhoto(req, env, user, wid, original = false, live = null) {
  const w = live ? live.w : await ownWedding(env, user, wid);
  const pack = await packageInfo(env, wid);
  if (pack) {
    need(pack.active, 403, 'Confirm the one-time package payment before uploading.');
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE wedding_id = ?').bind(wid).first();
    need(count.n < pack.photo_limit, 403, 'This event has reached its package photo allowance.');
  }
  const maxBytes = original && s3On(env) ? 35 * 1024 * 1024 : MAX_FULL_BYTES;
  // Normal uploads may also carry the untouched original (up to 35 MB) next to the display copy.
  const origMax = !original ? ORIGINAL_MAX : 0;
  need(Number(req.headers.get('content-length') || 0) <= maxBytes + origMax + 450_000, 413, 'Photo is too large for the configured storage');
  let form;
  try { form = await req.formData(); } catch { throw new HttpError(400, 'Please upload a photo using the upload form.'); }
  form.delete('_import_path'); form.delete('_content_hash'); form.delete('_faces_pending'); form.delete('_stored_key');
  // Every photo upload (browser, camera relay or desktop folder sync) skips files this project already has.
  const via = live ? live.via : (!original && form.get('live') === 'folder' ? 'folder' : '');
  const contentHash = (via || !original) && /^[a-f0-9]{64}$/.test(String(form.get('content_hash') || '')) ? String(form.get('content_hash')) : '';
  form.delete('live'); form.delete('content_hash');
  if (live) form.set('event_id', String(live.eventId || ''));
  if (via === 'folder') await needFeature(env, w.studio_id, 'live');
  if (contentHash) {
    const dup = await env.DB.prepare('SELECT id FROM photos WHERE wedding_id = ? AND content_hash = ?').bind(wid, contentHash).first();
    if (dup) {
      await liveLog(env, { weddingId: wid, sourceId: live?.sourceId || null, via, filename: str(form.get('filename'), 255), status: 'duplicate', photoId: dup.id });
      return json({ id: dup.id, duplicate: true });
    }
    form.set('_content_hash', contentHash);
  }
  // Faces not found yet (scan failed, or left for the background scan after upload).
  if (form.get('faces_failed') === '1') form.set('_faces_pending', '1');
  const full = form.get('full'), thumb = form.get('thumb');
  need(full && thumb && typeof full.arrayBuffer === 'function' && typeof thumb.arrayBuffer === 'function', 400, 'Missing photo');
  need(full.size <= maxBytes && thumb.size <= 400_000, 413, 'Photo is too large for the configured storage');
  const fullBuf = await full.arrayBuffer(), thumbBuf = await thumb.arrayBuffer();
  const orig = form.get('original');
  form.delete('original');
  // Without a bucket the original is ignored (the database keeps only the display copy).
  if (orig && typeof orig.arrayBuffer === 'function' && origMax && s3On(env)) {
    need(orig.size <= origMax, 413, 'The original file is larger than 35 MB.');
    const origBuf = await orig.arrayBuffer(), kind = detectMedia(new Uint8Array(origBuf, 0, Math.min(origBuf.byteLength, 4096)));
    need(kind?.kind === 'photo', 400, unsupportedMedia);
    form.set('_orig', new Blob([origBuf], { type: kind.mime }));
  }
  const detected = original ? detectMedia(fullBuf) : null;
  if (original) need(detected?.kind === 'photo' && !rawPhoto(String(form.get('filename') || '')), 400, unsupportedMedia);
  const dimensions = !original || detected.mime === 'image/jpeg' ? jpegDimensions(fullBuf) : { width: Number(form.get('width')), height: Number(form.get('height')) };
  need(Number.isInteger(dimensions.width) && Number.isInteger(dimensions.height) && dimensions.width > 0 && dimensions.height > 0 && dimensions.width <= 16384 && dimensions.height <= 16384 && dimensions.width * dimensions.height <= 40_000_000, 400, 'Invalid or oversized photo dimensions.');
  form.set('_original_mime', detected?.mime || 'image/jpeg');
  jpegDimensions(thumbBuf);
  form.set('width', String(dimensions.width)); form.set('height', String(dimensions.height));
  if (original) {
    const path = String(form.get('folder_path') || '');
    need(path.length <= 500 && !/[\\\\\x00-\x1f]/.test(path) && (!path || path.split('/').every(p => p && p !== '.' && p !== '..')), 400, 'Invalid folder path');
    const filename = String(form.get('filename') || '');
    need(filename.length <= 255 && filename && !/[\\/\\\\\x00-\x1f]/.test(filename), 400, 'Invalid filename');
    const duplicate = await env.DB.prepare('SELECT id FROM photos WHERE wedding_id = ? AND folder_path = ? AND filename = ? AND full_bytes = ?').bind(wid,path,filename,fullBuf.byteLength).first();
    if (duplicate) {
      const old = await photoFile(env, duplicate.id, 'full');
      if (old && hex(await crypto.subtle.digest('SHA-256', await new Response(old).arrayBuffer())) === hex(await crypto.subtle.digest('SHA-256', fullBuf))) return json({ id:duplicate.id, duplicate:true });
    }
    form.set('_import_path', path);
  }
  const hold = w.cloud_pack ? await cloudHold(env, w.studio_id) : await reserveMedia(env, w.studio_id, fullBuf.byteLength + thumbBuf.byteLength);
  let saved = false;
  try {
    const result = await savePhoto(env, w, wid, form, fullBuf, thumbBuf, hold.slot, hold.stored);
    saved = true;
    if (via) {
      const out = await result.clone().json();
      await liveLog(env, { weddingId: wid, sourceId: live?.sourceId || null, via, filename: str(form.get('filename'), 255), status: 'uploaded', photoId: out.id, faces: out.faces })
        .catch((e) => console.error('live log', e));
    }
    return result;
  } finally { await releaseMedia(env, hold, saved); }
}
async function reserveMedia(env, studioId, bytes, units = 1) {
  const u = await uploadsOf(env, studioId);
  const n = (x) => x.toLocaleString('en-IN');
  need(units <= 1 || u.storedLeft <= 0 || u.storedLeft >= units, 403,
    `This video takes ${n(units)} photo slots (one per 2 MB) and only ${n(u.storedLeft)} are left. Delete some media or upgrade.`);
  need(u.storedLeft > 0, 403, u.plan === 'free'
    ? `Your free plan stores up to ${n(u.stored)} photos. Upgrade to upload more.`
    : `Your plan stores up to ${n(u.stored)} photos at once. Delete some photos or upgrade to upload more.`);
  const counter = u.lifetime ? 'uploads_used' : 'period_uploads';
  const slot = randomHex(16), now = Date.now();
  const reserved = await env.DB.batch([
    env.DB.prepare(`INSERT INTO upload_slots (token, studio_id, expires_at, bytes, units)
      SELECT ?, id, ?, ?, ? FROM studios WHERE id = ? AND ${counter} < ?
      AND ${STORED_SQL} + (SELECT COALESCE(SUM(units),0) FROM upload_slots WHERE studio_id = studios.id AND expires_at > ?) + ? <= ?
      AND ${mediaBytes} + (SELECT COALESCE(SUM(bytes),0) FROM upload_slots WHERE studio_id = studios.id AND expires_at > ?) + ? <= ?`)
      .bind(slot, now + 600_000, bytes, units, studioId, u.uploads, studioId, now, units, u.stored, now, bytes, quotaBytes(u)),
    env.DB.prepare(`UPDATE studios SET uploads_used = uploads_used + 1, period_uploads = period_uploads + ${u.lifetime ? 0 : 1}
      WHERE id = ? AND changes() = 1`).bind(studioId),
  ]);
  if (!reserved[0].meta.changes) {
    const current = await uploadsOf(env, studioId);
    if (current.uploadsLeft > 0) throw new HttpError(403, 'Storage is full or other uploads are still finishing. Wait, delete media or upgrade.');
    throw new HttpError(403, u.lifetime
      ? `You have used all ${n(u.uploads)} free photo uploads. Upgrade to upload more.`
      : `You have used all ${n(u.uploads)} photo uploads for this billing period. They renew on ${nextDay(u.period_end)}; upgrade to upload more now.`);
  }
  return { slot, studioId, lifetime: u.lifetime, stored: u.stored };
}
// Event Cloud events have their own photo allowance (checked in savePhoto), not the studio plan's.
async function cloudHold(env, studioId) {
  const slot = randomHex(16);
  await env.DB.prepare('INSERT INTO upload_slots (token, studio_id, expires_at, bytes, units) VALUES (?, ?, ?, 0, 0)').bind(slot, studioId, Date.now() + 600_000).run();
  return { slot, studioId, cloud: true, stored: Number.MAX_SAFE_INTEGER };
}
async function releaseMedia(env, hold, saved) {
  await env.DB.batch([
    ...(!saved && !hold.cloud ? [env.DB.prepare(`UPDATE studios SET uploads_used = MAX(0, uploads_used - 1), period_uploads = MAX(0, period_uploads - ${hold.lifetime ? 0 : 1}) WHERE id = ?`).bind(hold.studioId)] : []),
    env.DB.prepare('DELETE FROM upload_slots WHERE token = ? OR expires_at <= ?').bind(hold.slot, Date.now()),
  ]);
}
async function savePhoto(env, w, wid, form, fullBuf, thumbBuf, slot, storedLimit) {
  let eventId = int(form.get('event_id')) || null;
  const folderPath = form.get('_import_path') || '';
  if (folderPath) {
    let event = await env.DB.prepare('SELECT id FROM events WHERE wedding_id = ? AND name = ?').bind(wid,folderPath).first();
    if (!event) event = await env.DB.prepare('INSERT INTO events (wedding_id, name) VALUES (?, ?) RETURNING id').bind(wid,folderPath).first();
    eventId = event.id;
  }
  if (eventId) {
    const ok = await env.DB.prepare('SELECT 1 FROM events WHERE id = ? AND wedding_id = ?').bind(eventId, wid).first();
    if (!ok) eventId = null;
  }
  let faces = [];
  try { faces = JSON.parse(form.get('faces') || '[]'); } catch { faces = []; }
  faces = Array.isArray(faces) ? faces.slice(0, 60).map(b64ToDescriptor) : [];
  // Files go to the cloud bucket first, so a photo row never exists without its files.
  // _stored_key: the browser already put the files in the bucket (direct upload, see worker/fast-upload.js).
  const stored = form.get('_stored_key') || '';
  const key = stored || (s3On(env) ? `photos/${w.studio_id}/${wid}/${randomHex(12)}` : '');
  let p, origBytes = 0;
  try {
  if (key && !stored) {
    const origFile = form.get('_orig');
    if (origFile) origBytes = origFile.size;
    const writes = await Promise.allSettled([s3Put(env, `${key}-full.jpg`, fullBuf, form.get('_original_mime') || 'image/jpeg'), s3Put(env, `${key}-thumb.jpg`, thumbBuf),
      ...(origFile ? [s3Put(env, `${key}-orig`, await origFile.arrayBuffer(), origFile.type)] : [])]);
    const failed = writes.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
  // A slow/abandoned upload must not consume an expired reservation or exceed active storage.
  p = await env.DB.prepare(`INSERT INTO photos (wedding_id, event_id, filename, width, height, face_count, blob_key, full_bytes, thumb_bytes, folder_path, original_mime)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM upload_slots WHERE token = ? AND expires_at > ?)
      AND ${STORED_SQL} < ?
      AND NOT EXISTS (SELECT 1 FROM event_packages ep WHERE ep.wedding_id = ? AND
        (ep.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') OR
         (SELECT COUNT(*) FROM photos WHERE wedding_id = ep.wedding_id) >= ep.photo_limit)) RETURNING id`)
    .bind(wid, eventId, str(form.get('filename'), 255), int(form.get('width')), int(form.get('height')), faces.length, key, fullBuf.byteLength, thumbBuf.byteLength, folderPath, form.get('_original_mime') || 'image/jpeg', slot, Date.now(), w.studio_id, storedLimit, wid).first();
  need(p, 409, 'This upload could not reserve photo storage. Please try again.');
  const rows = [
    ...(key ? [] : [
      env.DB.prepare('INSERT INTO photo_blobs (photo_id, kind, data) VALUES (?, ?, ?)').bind(p.id, 'full', fullBuf),
      env.DB.prepare('INSERT INTO photo_blobs (photo_id, kind, data) VALUES (?, ?, ?)').bind(p.id, 'thumb', thumbBuf),
    ]),
    ...faces.map((d) => env.DB.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (?, ?, ?)').bind(p.id, wid, d.buffer)),
  ];
  if (origBytes) rows.push(env.DB.prepare('UPDATE photos SET original_bytes = ? WHERE id = ?').bind(origBytes, p.id));
  if (form.get('_content_hash') || form.get('_faces_pending') === '1') rows.push(env.DB.prepare('UPDATE photos SET content_hash = ?, faces_pending = ? WHERE id = ?')
    .bind(String(form.get('_content_hash') || ''), form.get('_faces_pending') === '1' ? 1 : 0, p.id));
  if (rows.length) await env.DB.batch(rows);
  if (!w.cover_photo_id) await env.DB.prepare('UPDATE weddings SET cover_photo_id = ? WHERE id = ?').bind(p.id, wid).run();
  return json({ id: p.id, faces: faces.length }, 201);
  } catch (e) {
    if (p) await env.DB.batch([
      env.DB.prepare('DELETE FROM photo_blobs WHERE photo_id = ?').bind(p.id),
      env.DB.prepare('DELETE FROM faces WHERE photo_id = ?').bind(p.id),
      env.DB.prepare('UPDATE weddings SET cover_photo_id = NULL WHERE cover_photo_id = ?').bind(p.id),
      env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(p.id),
    ]);
    if (key) await s3Delete(env, [`${key}-full.jpg`, `${key}-thumb.jpg`, `${key}-orig`]).catch((err) => console.error('upload cleanup failed', err));
    throw e;
  }
}
async function indexPhotoFaces(req, env, user, id) {
  requirePhotographer(user);
  const p = await env.DB.prepare('SELECT p.id, p.wedding_id FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE p.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(p, 404, 'Photo not found');
  const b = await body(req);
  need(Array.isArray(b.faces) && b.faces.length <= 60, 400, 'Invalid face codes');
  const faces = b.faces.map(b64ToDescriptor);
  need(faces.every(d => new Float32Array(d.buffer).every(Number.isFinite)), 400, 'Invalid face codes');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM faces WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM guest_matches WHERE photo_id = ?').bind(id),
    ...faces.map(d => env.DB.prepare('INSERT INTO faces (photo_id, wedding_id, descriptor) VALUES (?, ?, ?)').bind(id, p.wedding_id, d.buffer)),
    env.DB.prepare('UPDATE photos SET face_count = ?, faces_pending = 0 WHERE id = ?').bind(faces.length, id),
  ]);
  return json({ ok: true, faces: faces.length });
}
async function deletePhoto(env, user, id) {
  requirePhotographer(user);
  const p = await env.DB.prepare('SELECT p.id, p.wedding_id, p.blob_key FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE p.id = ? AND w.studio_id = ?').bind(id, user.studio_id).first();
  need(p, 404, 'Photo not found');
  await trashPhotos(env, [id]);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM photo_blobs WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM faces WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM picks WHERE photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM guest_matches WHERE photo_id = ?').bind(id),
    env.DB.prepare('UPDATE weddings SET cover_photo_id = NULL WHERE cover_photo_id = ?').bind(id),
    env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

// Several photos of one project at once: files leave the bucket first, then their rows (90 per query, under D1's 100-variable limit).
async function deletePhotos(req, env, user, wid) {
  requirePhotographer(user);
  const w = await env.DB.prepare('SELECT id FROM weddings WHERE id = ? AND studio_id = ?').bind(wid, user.studio_id).first();
  need(w, 404, 'Project not found');
  const b = await body(req);
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  need(ids.length && ids.length <= 500, 400, 'Choose between 1 and 500 photos to delete');
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90), q = part.map(() => '?').join(',');
    const rows = (await env.DB.prepare(`SELECT id, blob_key FROM photos WHERE wedding_id = ? AND id IN (${q})`).bind(wid, ...part).all()).results;
    if (!rows.length) continue;
    const own = rows.map((r) => r.id), oq = own.map(() => '?').join(',');
    await trashPhotos(env, own);
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM photo_blobs WHERE photo_id IN (${oq})`).bind(...own),
      env.DB.prepare(`DELETE FROM faces WHERE photo_id IN (${oq})`).bind(...own),
      env.DB.prepare(`DELETE FROM picks WHERE photo_id IN (${oq})`).bind(...own),
      env.DB.prepare(`DELETE FROM guest_matches WHERE photo_id IN (${oq})`).bind(...own),
      env.DB.prepare(`UPDATE weddings SET cover_photo_id = NULL WHERE id = ? AND cover_photo_id IN (${oq})`).bind(wid, ...own),
      env.DB.prepare(`DELETE FROM photos WHERE id IN (${oq})`).bind(...own),
    ]);
    deleted += own.length;
  }
  return json({ ok: true, deleted });
}

async function servePhoto(req, env, user, id, kind, url, ctx) {
  need(kind === 'full' || kind === 'thumb', 404, 'Not found');
  // Only a logged-in person with live access gets the file; the address alone is never enough.
  need(user, 401, 'Please log in');
  const p = await env.DB.prepare(
    `SELECT p.id, p.wedding_id, p.event_id, p.blob_key, p.original_mime, p.original_bytes, p.filename, w.studio_id, w.gallery_on, w.gallery_download, w.cover_photo_id, s.guest_download, w.wm_on, s.watermark_v,
       EXISTS(SELECT 1 FROM users u WHERE u.studio_id = w.studio_id AND u.email LIKE '%@demo.local') AS demo
     FROM photos p JOIN weddings w ON w.id = p.wedding_id JOIN studios s ON s.id = w.studio_id WHERE p.id = ?`
  ).bind(id).first();
  need(p, 404, 'Not found');
  const a = await accessFor(env, user, { id: p.wedding_id, studio_id: p.studio_id });
  need(a, 403, 'Not allowed');
  const dl = !!url.searchParams.get('download');
  let ok = a.owner, canDl = a.owner;
  if (!ok && a.view && p.gallery_on && eventOk(a, p.event_id)) { ok = true; canDl = a.download && !!p.gallery_download && eventOk(a, p.event_id, 'download'); }
  if ((!ok || (dl && !canDl)) && a.search && eventOk(a, p.event_id, 'search')) {
    const g = await guestFor(env, user, { id: p.wedding_id });
    const m = g && (await env.DB.prepare('SELECT 1 FROM guest_matches WHERE guest_id = ? AND photo_id = ?').bind(g.id, id).first());
    if (m) { ok = true; canDl = canDl || (a.download && !!p.guest_download && eventOk(a, p.event_id, 'download')); }
  }
  need(ok, 403, 'Not allowed');
  if (dl) need(canDl, 403, 'Downloads are turned off for this gallery');
  // Viewing is not permission to retrieve the clean original when downloads are disabled.
  // Downloads get the untouched original when the upload kept one.
  // While a watermark is on, only the studio gets the clean original; everyone else gets the display copy, stamped in their browser.
  const wmLocked = !a.owner && !!(p.wm_on && p.watermark_v);
  if (dl && !wmLocked && p.original_bytes && p.blob_key && s3On(env)) {
    const r = await s3(env, 'GET', `${p.blob_key}-orig`);
    if (r.ok) return new Response(r.body, { headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'private, max-age=300', vary: 'cookie', 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="photo-${id}"; filename*=UTF-8''${encodeURIComponent(p.filename.toWellFormed()).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}` } });
  }
  const previewOnly = !dl && ['image/heic','image/heif','image/tiff'].includes(p.original_mime);
  const servedKind = previewOnly || (kind === 'full' && !a.owner && !canDl) ? 'thumb' : kind;
  const file = await photoFile(env, id, servedKind);
  need(file, 404, 'Not found');
  // Older photos still in the database move to the cloud bucket in the background (not the demo's samples).
  if (!p.blob_key && !p.demo && s3On(env) && ctx) ctx.waitUntil(moveToCloud(env, id, p.studio_id, p.wedding_id).catch((e) => console.error('move to cloud', id, e)));
  const headers = { 'content-type': servedKind === 'full' ? p.original_mime : 'image/jpeg', 'cache-control': 'private, max-age=300', vary: 'cookie', 'x-content-type-options': 'nosniff' };
  if (dl) headers['content-disposition'] = `attachment; filename="photo-${id}"; filename*=UTF-8''${encodeURIComponent(p.filename.toWellFormed()).replace(/['()*]/g,c => '%' + c.charCodeAt(0).toString(16))}`;
  return new Response(file, { headers });
}

// ---------- watermark: one transparent PNG logo per studio ----------
// What a gallery or guest page needs to draw the watermark (w has the project's wm_* and the studio's watermark_v).
function wmInfo(w) {
  return { wm_on: w.wm_on && w.watermark_v ? 1 : 0, wm_src: w.watermark_v ? `/api/watermark/${w.studio_id}?v=${w.watermark_v}` : '', wm_size: w.wm_size, wm_pos: w.wm_pos, wm_opacity: w.wm_opacity, wm_x: w.wm_x, wm_y: w.wm_y, wm_color: w.wm_color, wm_invert: w.wm_invert };
}
async function saveWatermark(req, env, user) {
  requirePhotographer(user);
  await needFeature(env, user.studio_id, 'watermark');
  const buf = await req.arrayBuffer();
  const sig = new Uint8Array(buf.slice(0, 8));
  need(buf.byteLength > 0 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => sig[i] === x), 400, 'Please choose a PNG file');
  need(buf.byteLength <= 2 * 1024 * 1024, 400, 'The logo must be 2 MB or smaller');
  await env.DB.prepare('UPDATE studios SET watermark = ?, watermark_v = watermark_v + 1 WHERE id = ?').bind(buf, user.studio_id).run();
  const s = await env.DB.prepare('SELECT watermark_v FROM studios WHERE id = ?').bind(user.studio_id).first();
  return json({ watermark_v: s.watermark_v });
}
async function removeWatermark(env, user) {
  requirePhotographer(user);
  await env.DB.prepare('UPDATE studios SET watermark = NULL, watermark_v = 0 WHERE id = ?').bind(user.studio_id).run();
  return json({ watermark_v: 0 });
}
async function serveWatermark(env, sid) {
  const s = await env.DB.prepare('SELECT watermark FROM studios WHERE id = ?').bind(sid).first();
  need(s && s.watermark, 404, 'Not found');
  return new Response(toBytes(s.watermark), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } });
}

// ---------- shareable gallery (/p/<token>) ----------
async function galleryView(env, user, token) {
  need(/^[a-f0-9]{24}$/.test(token), 404, 'Gallery not found');
  const w = await env.DB.prepare(
    `SELECT w.*, s.name AS studio, s.website AS studio_website, s.phone AS studio_phone, s.watermark_v FROM weddings w JOIN studios s ON s.id = w.studio_id WHERE w.gallery_token = ?`
  ).bind(token).first();
  need(w, 404, 'Gallery not found');
  need(user, 401, 'This gallery is private. Please log in to see it.');
  const a = await accessFor(env, user, w);
  need(a, 403, "You don't have access to this gallery yet");
  need(a.owner || a.view, 403, a.search ? 'Find your photos with a selfie instead' : "You don't have access to this gallery yet");
  need(a.owner || w.gallery_on, 404, 'This gallery is not shared yet');
  const client = !a.owner && a.select;
  const picks = client ? (await env.DB.prepare('SELECT k.photo_id, p.event_id FROM picks k JOIN photos p ON p.id = k.photo_id WHERE k.wedding_id = ?').bind(w.id).all()).results.filter((r) => eventOk(a, r.event_id, 'select')).map((r) => r.photo_id) : [];
  const { results: all } = await env.DB.prepare('SELECT id, event_id, width, height FROM photos WHERE wedding_id = ? ORDER BY event_id IS NULL, id').bind(w.id).all();
  const photos = all.filter((p) => eventOk(a, p.event_id));
  const { results: events } = await env.DB.prepare('SELECT id, name, date FROM events WHERE wedding_id = ? ORDER BY date, time, id').bind(w.id).all();
  const videos = (await videosFor(env, w.id)).filter(v => eventOk(a, v.event_id)).map(v => ({ ...v, download: a.owner || (!!w.gallery_download && a.download && eventOk(a, v.event_id, 'download')) }));
  const used = new Set([...photos, ...videos].map((p) => p.event_id));
  const coverId = w.cover_photo_id && photos.some((p) => p.id === w.cover_photo_id) ? w.cover_photo_id : photos[0]?.id || null;
  return json({
    package: (a.owner || a.client) ? await packageInfo(env, w.id) : null,
    wedding_id: (a.owner || a.client) ? w.id : null,
    host: !!a.client, upi_id: a.client ? (await env.DB.prepare('SELECT upi_id FROM studios WHERE id = ?').bind(w.studio_id).first())?.upi_id : '',
    title: w.gallery_title || w.couple, subtitle: w.gallery_subtitle, couple: w.couple, start_date: w.start_date, end_date: w.end_date, city: w.city,
    studio: w.studio, studio_website: w.studio_website, style: w.gallery_style, focus: w.gallery_focus, cover: w.gallery_cover, font: w.gallery_font, size: w.gallery_size, gap: w.gallery_gap, layout: w.gallery_layout, corner: w.gallery_corner, kind: w.kind,
    ...wmInfo(w),
    download: !!w.gallery_download && (a.owner || a.download),
    cover_id: coverId, shared: !!w.gallery_on, preview: a.owner && !w.gallery_on,
    sections: events.filter((e) => used.has(e.id)).map((e) => ({ id: e.id, name: e.name })), photos, videos,
    client, picks, picks_sent: client ? !!w.picks_submitted_at : false, guest_link: !a.owner && a.search ? '/g/' + w.guest_code : '',
  });
}
// Open galleries ask every few seconds whether photos arrived (live camera upload): one indexed row, no photo list.
async function galleryLatest(env, user, token) {
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE gallery_token = ?').bind(token).first();
  need(w, 404, 'Gallery not found');
  need(user, 401, 'This gallery is private. Please log in to see it.');
  const a = await accessFor(env, user, w);
  need(a && (a.owner || a.view) && (a.owner || w.gallery_on), 403, "You don't have access to this gallery yet");
  const row = await env.DB.prepare('SELECT MAX(id) AS last FROM photos WHERE wedding_id = ?').bind(w.id).first();
  return json({ last: row?.last || 0 }, 200, { 'cache-control': 'no-store' });
}
// The client sends their favourites from the gallery (client link carries the private key).
async function gallerySendPicks(req, env, user, token) {
  const b = await body(req);
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE gallery_token = ?').bind(token).first();
  need(w, 404, 'Gallery not found');
  need(user, 401, 'Please log in');
  const a = await accessFor(env, user, w);
  need(a && !a.owner && a.select && w.gallery_on, 403, 'Only the client can send favourites');
  await needFeature(env, w.studio_id, 'selection');
  need(!w.picks_submitted_at, 409, 'Your favourites were already sent');
  const { results } = await env.DB.prepare('SELECT id, event_id FROM photos WHERE wedding_id = ?').bind(w.id).all();
  const valid = new Set(results.filter((r) => eventOk(a, r.event_id, 'select')).map((r) => r.id));
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number))].filter((id) => valid.has(id));
  need(ids.length > 0, 400, 'Tap the heart on at least one photo first');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM picks WHERE wedding_id = ?').bind(w.id),
    ...ids.map((id) => env.DB.prepare('INSERT INTO picks (wedding_id, photo_id) VALUES (?, ?)').bind(w.id, id)),
    env.DB.prepare("UPDATE weddings SET picks_submitted_at = datetime('now'), status = 'editing' WHERE id = ?").bind(w.id),
    env.DB.prepare('INSERT INTO tasks (wedding_id, title, due_date) VALUES (?, ?, ?)').bind(w.id, `Edit ${ids.length} photos picked by the couple`, ''),
  ]);
  return json({ ok: true, picks: ids.length });
}

// ---------- couple (client) ----------
async function clientHome(env, user) {
  need(user, 401, 'Please log in');
  need(user.role === 'client', 403, 'Only clients can do this');
  const linked = await env.DB.prepare('SELECT id FROM weddings WHERE client_user_id = ? LIMIT 1').bind(user.id).first();
  if (!linked) {
    // Signed up on their own: no photographer has linked them yet.
    const profile = await env.DB.prepare('SELECT event_name, event_kind, event_date, city, photographer FROM client_profiles WHERE user_id = ?').bind(user.id).first();
    // Galleries this person was given access to (clients/hosts and guests who joined by link).
    const { results: links } = await env.DB.prepare(
      `SELECT l.*, w.gallery_token, w.guest_code, w.gallery_on FROM access_grants g JOIN access_links l ON l.id = g.link_id JOIN weddings w ON w.id = g.wedding_id
       WHERE g.user_id = ? AND g.revoked_at IS NULL AND g.key_version = l.key_version AND l.revoked_at IS NULL AND (l.expires_on = '' OR l.expires_on >= date('now')) ORDER BY g.id DESC`
    ).bind(user.id).all();
    return json({ wedding: null, profile: profile || null, access: links.map((l) => ({ dest: linkDest(l) })) });
  }
  const w = await clientWedding(env, user);
  const { watermark_v, ...studio } = await env.DB.prepare('SELECT name, phone, upi_id, watermark_v FROM studios WHERE id = ?').bind(w.studio_id).first();
  const a = await accessFor(env, user, w);
  const events = (await eventsWithCrew(env, [w.id])).filter((e) => eventOk(a, e.id));
  const { results: payments } = await env.DB.prepare('SELECT * FROM payments WHERE wedding_id = ? ORDER BY due_date, id').bind(w.id).all();
  const photos = (await photoList(env, w.id)).filter((p) => eventOk(a, p.event_id));
  const { invite_token, ...safe } = w;
  return json({ wedding: safe, studio, events, payments, photos, ...wmInfo({ ...w, watermark_v }) });
}
async function togglePick(req, env, user, photoId) {
  const w = await clientWedding(env, user);
  need(!w.picks_submitted_at, 409, 'Your picks were already sent to the studio');
  const a = await accessFor(env, user, w);
  need(a?.select, 403, 'Selections are not part of your access.');
  await needFeature(env, w.studio_id, 'selection');
  const p = await env.DB.prepare('SELECT id, event_id FROM photos WHERE id = ? AND wedding_id = ?').bind(photoId, w.id).first();
  need(p && eventOk(a, p.event_id, 'select'), 404, 'Photo not found');
  const b = await body(req);
  if (b.picked) await env.DB.prepare('INSERT OR IGNORE INTO picks (wedding_id, photo_id) VALUES (?, ?)').bind(w.id, photoId).run();
  else await env.DB.prepare('DELETE FROM picks WHERE wedding_id = ? AND photo_id = ?').bind(w.id, photoId).run();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM picks WHERE wedding_id = ?').bind(w.id).first();
  return json({ ok: true, picks: n.n });
}
async function submitPicks(env, user) {
  const w = await clientWedding(env, user);
  const a = await accessFor(env, user, w);
  need(a?.select, 403, 'Selections are not part of your access.');
  await needFeature(env, w.studio_id, 'selection');
  need(!w.picks_submitted_at, 409, 'Your picks were already sent');
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM picks WHERE wedding_id = ?').bind(w.id).first()).n;
  need(n > 0, 400, 'Pick at least one photo first');
  await env.DB.batch([
    env.DB.prepare("UPDATE weddings SET picks_submitted_at = datetime('now'), status = 'editing' WHERE id = ?").bind(w.id),
    env.DB.prepare('INSERT INTO tasks (wedding_id, title, due_date) VALUES (?, ?, ?)').bind(w.id, `Edit ${n} photos picked by the couple`, ''),
  ]);
  return json({ ok: true, picks: n });
}
async function clientMarkPaid(env, user, id) {
  const w = await clientWedding(env, user);
  const p = await env.DB.prepare('SELECT id FROM payments WHERE id = ? AND wedding_id = ?').bind(id, w.id).first();
  need(p, 404, 'Payment not found');
  await env.DB.prepare("UPDATE payments SET client_marked_paid_at = datetime('now') WHERE id = ?").bind(id).run();
  return json({ ok: true });
}
async function reopenPicks(env, user, wid) {
  await ownWedding(env, user, wid);
  await env.DB.prepare('UPDATE weddings SET picks_submitted_at = NULL WHERE id = ?').bind(wid).run();
  return json({ ok: true });
}

// ---------- guests ----------
async function weddingByCode(env, code) {
  const w = await env.DB.prepare(
    `SELECT w.id, w.studio_id, w.gallery_on, w.gallery_download, w.couple, w.city, w.venue, w.start_date, w.end_date, w.cover_photo_id, s.name AS studio, s.phone AS studio_phone, s.guest_search, s.guest_download, s.watermark_v, w.wm_on, w.wm_size, w.wm_pos, w.wm_opacity, w.wm_x, w.wm_y, w.wm_color, w.wm_invert, w.guest_uploads, w.cloud_pack, CASE WHEN w.gallery_on = 1 THEN w.gallery_token ELSE '' END AS gallery_link,
      (SELECT COUNT(*) FROM photos p WHERE p.wedding_id = w.id) AS photo_count
     FROM weddings w JOIN studios s ON s.id = w.studio_id WHERE w.guest_code = ?`
  ).bind(String(code).toUpperCase()).first();
  need(w, 404, 'We could not find this wedding. Check the code and try again.');
  return w;
}
// Guest pages need a logged-in person with live access to this project.
async function guestAccess(env, user, code) {
  const w = await weddingByCode(env, code);
  need(user, 401, 'Please log in to find your photos.');
  const a = await accessFor(env, user, w);
  need(a && (a.search || a.view), 403, "You don't have access to these photos yet. Ask your photographer for an access link.");
  return { w, a };
}
async function guestInfo(env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  const { id: _i, studio_id: _s, cover_photo_id, gallery_link, guest_uploads: _gu, cloud_pack: _cp, gallery_on: _g, gallery_download: _d, watermark_v: _v, wm_on: _o, wm_size: _z, wm_pos: _p, wm_opacity: _y, wm_x: _x, wm_y: _yy, wm_color: _c, wm_invert: _n, ...pub } = w;
  return json({ ...pub, ...wmInfo(w), has_cover: !!cover_photo_id || w.photo_count > 0, guest_search: !!(w.guest_search && a.search), guest_download: !!(w.guest_download && a.download),
    guest_upload: !!(w.guest_uploads && w.cloud_pack && !a.packageBlocked && !a.owner),
    gallery_link: a.view && w.gallery_on ? gallery_link : '' });
}
// Event Cloud: guests add their own photos (in a "Guest photos" section, face-indexed in their browser).
async function guestUpload(req, env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  need(w.cloud_pack && w.guest_uploads, 403, 'Guest uploads are turned off for this event.');
  need(!a.packageBlocked, 403, 'This event has ended.');
  await rateLimit(env, `guest-upload:${w.id}:${user.id}`, 300, 86400, HttpError, 'You have shared a lot of photos today. Please try again tomorrow.');
  need(Number(req.headers.get('content-length') || 0) <= MAX_FULL_BYTES + 450_000, 413, 'This photo is too large.');
  let src;
  try { src = await req.formData(); } catch { throw new HttpError(400, 'Please upload a photo using the upload form.'); }
  const full = src.get('full'), thumb = src.get('thumb');
  need(full && thumb && typeof full.arrayBuffer === 'function' && typeof thumb.arrayBuffer === 'function', 400, 'Missing photo');
  need(full.size <= MAX_FULL_BYTES && thumb.size <= 400_000, 413, 'This photo is too large.');
  const fullBuf = await full.arrayBuffer(), thumbBuf = await thumb.arrayBuffer();
  const dims = jpegDimensions(fullBuf); jpegDimensions(thumbBuf);
  let ev = await env.DB.prepare("SELECT id FROM events WHERE wedding_id = ? AND name = 'Guest photos'").bind(w.id).first();
  if (!ev) ev = await env.DB.prepare("INSERT INTO events (wedding_id, name) VALUES (?, 'Guest photos') RETURNING id").bind(w.id).first();
  const form = new FormData();
  form.set('faces', String(src.get('faces') || '[]')); form.set('filename', str(src.get('filename'), 255));
  form.set('width', String(dims.width)); form.set('height', String(dims.height)); form.set('event_id', String(ev.id));
  const hold = await cloudHold(env, w.studio_id);
  let saved = false;
  try {
    const res = await savePhoto(env, w, w.id, form, fullBuf, thumbBuf, hold.slot, hold.stored);
    saved = true;
    const out = await res.clone().json();
    await env.DB.prepare('UPDATE photos SET uploader_user_id = ?, uploader_name = ? WHERE id = ?').bind(user.id, str(user.name, 80), out.id).run();
    return res;
  } finally { await releaseMedia(env, hold, saved); }
}
async function guestCover(env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  const { results: candidates } = await env.DB.prepare('SELECT id, event_id FROM photos WHERE wedding_id = ? ORDER BY id = ? DESC, id').bind(w.id, w.cover_photo_id || 0).all();
  const pid = candidates.find((p) => (a.view && eventOk(a, p.event_id)) || (a.search && eventOk(a, p.event_id, 'search')))?.id;
  need(pid, 404, 'No cover');
  const file = await photoFile(env, pid, 'thumb');
  need(file, 404, 'No cover');
  return new Response(file, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300', vary: 'cookie' } });
}
async function refreshMatches(env, guest, access) {
  const { results: mine } = await env.DB.prepare('SELECT descriptor FROM guest_faces WHERE guest_id = ?').bind(guest.id).all();
  const targets = mine.map((m) => asFloats(m.descriptor));
  const { results: faces } = await env.DB.prepare('SELECT photo_id, descriptor FROM faces WHERE wedding_id = ?').bind(guest.wedding_id).all();
  const hits = new Set();
  for (const f of faces) {
    if (hits.has(f.photo_id)) continue;
    const d = asFloats(f.descriptor);
    if (targets.some((t) => distance(t, d) < MATCH_THRESHOLD)) hits.add(f.photo_id);
  }
  const stmts = [...hits].map((pid) => env.DB.prepare('INSERT OR IGNORE INTO guest_matches (guest_id, photo_id) VALUES (?, ?)').bind(guest.id, pid));
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.event_id, p.width, p.height, e.name AS event_name FROM guest_matches m JOIN photos p ON p.id = m.photo_id
     LEFT JOIN events e ON e.id = p.event_id WHERE m.guest_id = ? ORDER BY p.id`
  ).bind(guest.id).all();
  return results.filter((p) => eventOk(access, p.event_id, 'search'));
}
async function guestSearch(req, env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  need(a.search, 403, 'Photo search is not part of your access.');
  need(w.guest_search, 403, 'The studio has turned off photo search for now. Please check back later.');
  const b = await body(req);
  need(b.consent === true, 400, 'Please agree to the use of your selfie first.');
  const desc = b64ToDescriptor(b.descriptor);
  need(new Float32Array(desc.buffer).every(Number.isFinite), 400, 'That selfie could not be read. Please try again.');
  let guest = await guestFor(env, user, w);
  if (!guest) {
    const v = visitorFor(user, w.id);
    guest = await env.DB.prepare('INSERT INTO guests (wedding_id, user_id, visitor_id, token_hash, name, phone) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .bind(w.id, v ? null : user.id, v ? v.id : null, await sha256(randomHex(24)), str(b.name, 60) || user.name, str(b.phone, 20) || user.phone || '').first();
  }
  await env.DB.prepare("UPDATE guests SET consent_at = datetime('now') WHERE id = ?").bind(guest.id).run();
  const replace = b.replace === true;
  const count = replace ? 0 : (await env.DB.prepare('SELECT COUNT(*) AS n FROM guest_faces WHERE guest_id = ?').bind(guest.id).first()).n;
  need(count < 8, 400, 'You can add up to 8 people. Take a new selfie to start over.');
  await env.DB.batch([
    ...(replace ? [env.DB.prepare('DELETE FROM guest_faces WHERE guest_id = ?').bind(guest.id), env.DB.prepare('DELETE FROM guest_matches WHERE guest_id = ?').bind(guest.id)] : []),
    env.DB.prepare('INSERT INTO guest_faces (guest_id, label, descriptor) VALUES (?, ?, ?)').bind(guest.id, str(b.label, 30) || 'me', desc.buffer),
  ]);
  const photos = await refreshMatches(env, guest, a);
  return json({ token: 'account', photos, people: count + 1 });
}
async function guestMe(env, user, code) {
  const { w, a } = await guestAccess(env, user, code);
  need(a.search && w.guest_search, 403, 'Photo search is not part of your access.');
  const g = await guestFor(env, user, w);
  need(g, 404, 'No selfie yet');
  const photos = await refreshMatches(env, g, a);
  const people = (await env.DB.prepare('SELECT COUNT(*) AS n FROM guest_faces WHERE guest_id = ?').bind(g.id).first()).n;
  need(people > 0, 404, 'No selfie yet');
  return json({ photos, people, name: g.name });
}
// The guest deletes their selfie data: face codes, matches and their guest entry for this project.
async function guestForget(env, user, code) {
  const { w } = await guestAccess(env, user, code);
  const g = await guestFor(env, user, w);
  if (g) await env.DB.batch([
    env.DB.prepare('DELETE FROM guest_matches WHERE guest_id = ?').bind(g.id),
    env.DB.prepare('DELETE FROM guest_faces WHERE guest_id = ?').bind(g.id),
    env.DB.prepare('DELETE FROM guests WHERE id = ?').bind(g.id),
  ]);
  return json({ ok: true });
}
async function guestDownloaded(req, env, user, code) {
  const { w } = await guestAccess(env, user, code);
  const g = await guestFor(env, user, w);
  need(g, 404, 'Not found');
  const b = await body(req);
  await env.DB.prepare('UPDATE guests SET downloads = downloads + ? WHERE id = ?').bind(Math.min(int(b.count), 1000), g.id).run();
  return json({ ok: true });
}

// ---------- site layout (set by the site owner in edit mode, shown to everyone) ----------
const LAYOUT_KEYS = new Set(['calendar-reminders']);
const layoutEditors = (env) => String(env.LAYOUT_EDITORS || 'vivekwanpartiwar@gmail.com').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
// In a local draft (localhost) any signed-in account may edit, so the owner can try it with a test account.
const draftHost = (req) => { try { return ['localhost', '127.0.0.1', '0.0.0.0'].includes(new URL(req.url).hostname); } catch { return false; } };
const canEditLayout = (user, env, req) => !!user?.email && (layoutEditors(env).includes(String(user.email).toLowerCase()) || (env.LAYOUT_DRAFT_OPEN !== '0' && draftHost(req)));
const layoutText = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : null);
const layoutNum = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null);
async function layoutRoute(req, env, user, key, m) {
  need(LAYOUT_KEYS.has(key), 404, 'Not found');
  if (m === 'GET') {
    const row = await env.DB.prepare('SELECT layout FROM site_layouts WHERE layout_key = ?').bind(key).first();
    let layout = null;
    try { layout = row ? JSON.parse(row.layout) : null; } catch { layout = null; }
    return json({ layout, can_edit: canEditLayout(user, env, req) }, 200, { 'cache-control': 'no-store' });
  }
  need(user, 401, 'Please log in.');
  need(canEditLayout(user, env, req), 403, 'Only the site owner can change this layout.');
  if (m === 'DELETE') {
    await env.DB.prepare('DELETE FROM site_layouts WHERE layout_key = ?').bind(key).run();
    return json({ ok: true });
  }
  need(m === 'PUT', 405, 'Method not allowed');
  const b = await body(req);
  const layout = {};
  for (const [k, lo, hi] of [['x', 0, 20000], ['y', 0, 20000], ['w', 60, 4000], ['h', 40, 4000], ['bw', 100, 4000], ['pw', 100, 8000]]) {
    if (b[k] == null) continue;
    const v = layoutNum(b[k], lo, hi);
    need(v != null, 400, 'That layout is not valid.');
    layout[k] = v;
  }
  for (const [k, max] of [['title', 80], ['badge', 30]]) if (b[k] != null) { const t = layoutText(b[k], max); need(t != null, 400, 'That layout is not valid.'); layout[k] = t; }
  if (b.lines != null) {
    need(Array.isArray(b.lines) && b.lines.length <= 8, 400, 'Up to 8 lines of text.');
    layout.lines = b.lines.map((t) => layoutText(t, 240)).filter((t) => t != null);
  }
  need(layout.pw, 400, 'That layout is not valid.');
  need((layout.x == null) === (layout.y == null), 400, 'That layout is not valid.');
  need((layout.w == null) === (layout.h == null), 400, 'That layout is not valid.');
  await env.DB.prepare(`INSERT INTO site_layouts (layout_key, layout, updated_by, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(layout_key) DO UPDATE SET layout = excluded.layout, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`)
    .bind(key, JSON.stringify(layout), user.id).run();
  return json({ ok: true, layout });
}

// ---------- router ----------
async function api(req, env, url, ctx) {
  const p = url.pathname.replace(/^\/api/, '');
  const m = req.method;
  // The camera relay has no browser origin or cookies; it signs every request with a camera login instead.
  const relay = p.startsWith('/live/relay/');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(m) && !relay) requireAuthOrigin(req, false);
  const user = await currentUser(req, env);
  // Every viewer signs in. Old browser-only visitor cookies never authorize another account.
  const viewer = user;
  let r;
  const id = (re) => ((r = p.match(re)) ? parseInt(r[1], 10) : null);

  if (p === '/auth/google/config' && m === 'GET') {
    const nonce = randomHex(24);
    return json({ client_id: googleClientId(env), nonce }, 200, { 'cache-control': 'no-store', 'set-cookie': googleNonceCookie(nonce) });
  }
  if (p === '/auth/google' && m === 'POST') return googleLogin(req, env);
  if (p === '/signup' && m === 'POST') return signup(req, env);
  if (p === '/sales' && m === 'POST') { const b = await body(req); need(str(b.name) && str(b.contact), 400, 'Please add your name and email or phone.');
    await env.DB.prepare('INSERT INTO sales_requests (name, contact, company, message) VALUES (?, ?, ?, ?)').bind(str(b.name, 80), str(b.contact, 120), str(b.company, 120), str(b.message, 2000)).run(); return json({ ok: true }); }
  const eventCloud = await eventCloudRoute(req, env, user, p, { need, json, body, rateLimit, clientIp, HttpError, mailOn, sendEmail, emailLayout, siteOrigin, ownWedding, ensureLinks, randomCode, randomHex });
  if (eventCloud) return eventCloud;
  if (p === '/login' && m === 'POST') return login(req, env);
  if (p === '/logout' && m === 'POST') return logout(req, env);
  if (p === '/password/forgot' && m === 'POST') return forgotPassword(req, env);
  if (p === '/password/reset' && m === 'POST') return resetPassword(req, env);
  if (p === '/mail/status' && m === 'GET') return json({ email: mailOn(env) });
  if (p === '/backup/status' && m === 'GET') {
    need(user && String(env.ADMIN_EMAILS || 'vivekwanpartiwar@gmail.com,piksnic@gmail.com').toLowerCase().split(',').map((e) => e.trim()).includes(user.email), 404, 'Not found');
    return json(await backupStatus(env));
  }
  if (p === '/demo' && m === 'POST') return demo(req, env, user);
  if ((r = p.match(/^\/watermark\/(\d+)$/)) && m === 'GET') return serveWatermark(env, +r[1]);
  if (p === '/studio/watermark' && m === 'POST') return saveWatermark(req, env, user);
  if (p === '/studio/watermark' && m === 'DELETE') return removeWatermark(env, user);
  if (p === '/me' && m === 'GET') { if (isDemo(user)) await repairDemo(req, env, user); return me(user, env); }
  if ((r = p.match(/^\/layout\/([a-z0-9-]{1,40})$/))) return layoutRoute(req, env, user, r[1], m);
  if ((r = p.match(/^\/invite\/([a-f0-9]{32})$/))) {
    if (m === 'GET') { const w = await readInvite(env, r[1]); return json({ ...w, taken: !!w.client_user_id }); }
    if (m === 'POST') return acceptInvite(req, env, r[1]);
  }

  const liveResponse = await liveRoute(req, env, relay ? null : user, p, { need, json, body, str, int, HttpError, rateLimit, ownWedding, requirePhotographer, needFeature, uploadPhoto });
  if (liveResponse) return liveResponse;
  if (relay) return fail(404, 'Not found');
  const videoResponse = await videoRoute(req, env, user, url, p, { need, json, ownWedding, accessFor, eventOk, packageInfo, body, s3On, s3, reserve: reserveMedia, release: releaseMedia, randomHex });
  if (videoResponse) return videoResponse;
  const packageResponse = await packageRoute(req, env, user, p, { need, json, ownWedding, accessFor, body });
  if (packageResponse) return packageResponse;
  const toolResponse = await toolsRoute(req, env, user, p, { json, need, requirePhotographer, randomHex });
  if (toolResponse) return toolResponse;
  const fastResponse = await fastUploadRoute(req, env, user, p, { need, json, body, str, int, HttpError, ownWedding, requirePhotographer, needFeature, packageInfo, uploadsOf,
    s3On, s3, s3Delete, s3Presign, randomHex, reserveMedia, cloudHold, releaseMedia, savePhoto, jpegDimensions, liveLog, ORIGINAL_MAX });
  if (fastResponse) return fastResponse;
  if ((r = p.match(/^\/weddings\/(\d+)\/imports$/)) && m === 'POST') return uploadPhoto(req, env, user, +r[1], true);
  if (p === '/overview' && m === 'GET') return overview(env, user);
  if (p === '/studio' && m === 'PATCH') return updateStudio(req, env, user);
  if (p === '/account' && m === 'PATCH') return updateAccount(req, env, user);
  if (p === '/account/password' && m === 'POST') return changePassword(req, env, user);
  if (p === '/calendar' && m === 'POST') return saveItem(req, env, user, 0);
  if ((r = p.match(/^\/calendar\/(\d+)$/))) {
    if (m === 'PATCH') return saveItem(req, env, user, +r[1]);
    if (m === 'DELETE') { requirePhotographer(user); await env.DB.prepare('DELETE FROM calendar_items WHERE id = ? AND studio_id = ?').bind(+r[1], user.studio_id).run(); return json({ ok: true }); }
  }
  if (p === '/photos' && m === 'GET') return allPhotos(env, user);
  if (p === '/storage' && m === 'GET') return storage(env, user);
  if (p === '/storage/check' && m === 'GET') return json(await storageCheck(env));
  // Local tests only (never set on the live site): change the logged-in photographer's plan as a payment would.
  if (p === '/dev/plan' && m === 'POST' && env.DEV_PLAN_TOOLS === '1') { requirePhotographer(user); const b = await body(req); await applyPlan(env, user.studio_id, b.kind, b); return json(usageJson(await uploadsOf(env, user.studio_id))); }
  if (p === '/weddings' && m === 'POST') return createWedding(req, env, user);
  if (id(/^\/weddings\/(\d+)$/) !== null) {
    const wid = id(/^\/weddings\/(\d+)$/);
    if (m === 'GET') return weddingDetail(env, user, wid);
    if (m === 'PATCH') return updateWedding(req, env, user, wid);
    if (m === 'DELETE') return deleteWedding(env, user, wid);
  }
  if ((r = p.match(/^\/weddings\/(\d+)\/photos\/delete$/)) && m === 'POST') return deletePhotos(req, env, user, +r[1]);
  if ((r = p.match(/^\/weddings\/(\d+)\/trash$/)) && m === 'GET') { const w = await ownWedding(env, user, +r[1]); return json(await listTrash(env, w.studio_id, w.id)); }
  if ((r = p.match(/^\/weddings\/(\d+)\/trash\/restore$/)) && m === 'POST') {
    const w = await ownWedding(env, user, +r[1]), b = await body(req);
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    need(ids.length && ids.length <= 90, 400, 'Choose between 1 and 90 photos to restore');
    return json({ ok: true, restored: await restorePhotos(env, w.studio_id, w.id, ids) });
  }
  if ((r = p.match(/^\/weddings\/(\d+)\/(events|tasks|payments|photos|reopen-picks)$/))) {
    const wid = parseInt(r[1], 10), what = r[2];
    if (what === 'events' && m === 'POST') return createEvent(req, env, user, wid);
    if (what === 'tasks' && m === 'POST') return createTask(req, env, user, wid);
    if (what === 'payments' && m === 'POST') return createPayment(req, env, user, wid);
    if (what === 'photos' && m === 'POST') return uploadPhoto(req, env, user, wid);
    if (what === 'photos' && m === 'GET') { const w = await weddingForViewer(env, user, wid); const a = await accessFor(env, user, w); return json((await photoList(env, wid)).filter((p) => eventOk(a, p.event_id))); }
    if (what === 'reopen-picks' && m === 'POST') return reopenPicks(env, user, wid);
  }
  if ((r = p.match(/^\/events\/(\d+)$/))) {
    if (m === 'PATCH') return updateEvent(req, env, user, +r[1]);
    if (m === 'DELETE') return deleteEvent(env, user, +r[1]);
  }
  if (p === '/crew' && m === 'POST') return createCrew(req, env, user);
  if ((r = p.match(/^\/crew\/(\d+)$/)) && m === 'DELETE') return deleteCrew(env, user, +r[1]);
  if ((r = p.match(/^\/crew\/(\d+)$/)) && m === 'PATCH') return updateCrew(req, env, user, +r[1]);
  if ((r = p.match(/^\/tasks\/(\d+)$/))) {
    if (m === 'PATCH') return updateTask(req, env, user, +r[1]);
    if (m === 'DELETE') { await ownTask(env, user, +r[1]); await env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(+r[1]).run(); return json({ ok: true }); }
  }
  if ((r = p.match(/^\/payments\/(\d+)$/))) {
    if (m === 'PATCH') return updatePayment(req, env, user, +r[1]);
    if (m === 'DELETE') { await ownPayment(env, user, +r[1]); await env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(+r[1]).run(); return json({ ok: true }); }
  }
  if ((r = p.match(/^\/photos\/(\d+)\/faces$/)) && m === 'POST') return indexPhotoFaces(req, env, user, +r[1]);
  if ((r = p.match(/^\/photos\/(\d+)$/)) && m === 'DELETE') return deletePhoto(env, user, +r[1]);
  if ((r = p.match(/^\/photos\/(\d+)\/(full|thumb)$/)) && m === 'GET') return servePhoto(req, env, viewer, +r[1], r[2], url, ctx);

  if ((r = p.match(/^\/gallery\/([a-f0-9]{24})$/)) && m === 'GET') return galleryView(env, viewer, r[1]);
  if ((r = p.match(/^\/gallery\/([a-f0-9]{24})\/latest$/)) && m === 'GET') return galleryLatest(env, viewer, r[1]);
  if (p === '/enter' && m === 'POST') return enterWithKey(req, env);
  if ((r = p.match(/^\/access-visitors\/(\d+)$/)) && m === 'PATCH') return updateVisitor(req, env, user, +r[1]);
  if ((r = p.match(/^\/weddings\/(\d+)\/keys$/)) && m === 'POST') return generateKey(req, env, user, +r[1]);
  if ((r = p.match(/^\/weddings\/(\d+)\/access$/))) {
    if (m === 'GET') return listLinks(env, user, +r[1]);
    if (m === 'POST') return createLink(req, env, user, +r[1]);
  }
  if ((r = p.match(/^\/access-links\/(\d+)$/)) && m === 'PATCH') return updateLink(req, env, user, +r[1]);
  if ((r = p.match(/^\/access-grants\/(\d+)$/)) && m === 'PATCH') return updateGrant(req, env, user, +r[1]);
  if ((r = p.match(/^\/gallery\/([a-f0-9]{24})\/picks$/)) && m === 'POST') return gallerySendPicks(req, env, viewer, r[1]);
  if (p === '/client' && m === 'GET') return clientHome(env, user);
  if ((r = p.match(/^\/picks\/(\d+)$/)) && m === 'POST') return togglePick(req, env, user, +r[1]);
  if (p === '/client/picks/submit' && m === 'POST') return submitPicks(env, user);
  if ((r = p.match(/^\/client\/payments\/(\d+)\/paid$/)) && m === 'POST') return clientMarkPaid(env, user, +r[1]);

  if ((r = p.match(/^\/g\/([A-Za-z0-9]{4,12})(\/[a-z]+)?$/))) {
    const code = r[1].toUpperCase(), sub = r[2] || '';
    if (sub === '' && m === 'GET') return guestInfo(env, viewer, code);
    if (sub === '/cover' && m === 'GET') return guestCover(env, viewer, code);
    if (sub === '/search' && m === 'POST') return guestSearch(req, env, viewer, code);
    if (sub === '/me' && m === 'GET') return guestMe(env, viewer, code);
    if (sub === '/me' && m === 'DELETE') return guestForget(env, viewer, code);
    if (sub === '/upload' && m === 'POST') return guestUpload(req, env, viewer, code);
    if (sub === '/downloaded' && m === 'POST') return guestDownloaded(req, env, viewer, code);
  }
  return fail(404, 'Not found');
}

const RELEASE_ID = typeof __PIKSNIC_BUILD_ID__ === 'string' ? __PIKSNIC_BUILD_ID__ : 'development';

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // The bare domain always moves to www (once its DNS points here).
    if (url.hostname === 'piksnic.com') { url.hostname = 'www.piksnic.com'; return Response.redirect(url.toString(), 301); }
    if (url.pathname.startsWith('/api/')) {
      let response;
      try {
        if (url.pathname === '/api/version' && ['GET', 'HEAD'].includes(req.method)) {
          return json(req.method === 'HEAD' ? null : { release: RELEASE_ID }, 200, { 'cache-control': 'private, no-store, max-age=0', 'cdn-cache-control': 'no-store', 'x-piksnic-release': RELEASE_ID });
        }
        ctx?.waitUntil(sweepPhotos(env).catch((e) => console.error('photo sweep', e)));
        ctx?.waitUntil(maintenance(env, { s3, s3On, s3Delete }).catch((e) => console.error('maintenance', e)));
        ctx?.waitUntil(cloudReminders(env, { mailOn, sendEmail, emailLayout }).catch((e) => console.error('event cloud reminders', e)));
        response = await api(req, env, url, ctx);
      } catch (e) {
        if (e instanceof HttpError) response = fail(e.status, e.message);
        else { console.error(e); response = fail(500, 'Something went wrong. Please try again.'); }
      }
      const headers = new Headers(response.headers);
      const immutable = response.status === 200 && headers.get('x-piksnic-cache') === 'immutable';
      headers.delete('x-piksnic-cache');
      headers.set('Cache-Control', immutable ? 'private, max-age=31536000, immutable' : 'private, no-store, max-age=0');
      headers.set('CDN-Cache-Control', 'no-store');
      headers.set('X-Piksnic-Release', RELEASE_ID);
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      return new Response(response.body, { status: response.status, headers });
    }
    let res = await env.ASSETS.fetch(req);
    if (res.status === 404 && req.method === 'GET' && !url.pathname.includes('.')) {
      res = await env.ASSETS.fetch(new Request(new URL('/', url), req));
    }
    // Missing hashed assets must never be answered with the SPA's HTML shell.
    if (url.pathname.startsWith('/assets/') && (!res.ok || res.headers.get('content-type')?.includes('text/html'))) {
      return new Response('Asset not found', { status: 404, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' } });
    }
    // Keep the Google popup connected to its opener on browsers without FedCM.
    if (res.headers.get('content-type')?.includes('text/html')) {
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'no-store, max-age=0');
      headers.set('CDN-Cache-Control', 'no-store');
      headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
      headers.set('X-Piksnic-Release', RELEASE_ID);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
      ctx?.waitUntil(maintenance(env, { s3, s3On, s3Delete }).catch((e) => console.error('maintenance', e)));
      if (/^\/(?:studio|couple|signup|login|reset-password|p|g|a|invite|find|prototype)(?:\/|\.|$)/.test(url.pathname)) headers.set('X-Robots-Tag', 'noindex, noarchive');
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }
    return res;
  },
};
