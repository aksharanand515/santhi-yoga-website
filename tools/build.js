#!/usr/bin/env node
/* ------------------------------------------------------------------
   Santhi School of Yoga & Vedanta Studies — page build
   Stamps the shared head, header, footer and icon sprite into every
   page between <!-- build:NAME --> ... <!-- /build:NAME --> markers, and
   prepares each page so it is fast and reads the same with or without
   JavaScript:
     • photos get WebP srcsets from the files in assets/img (name-<width>.webp)
     • only the icons a page uses are inlined
     • the lux sources in assets/lux (lux.css + legacy.css, lux.js + pages.js) are
       joined and minified to assets/css/site.min.css and assets/js/site.min.js,
       with a cache-busting version
   Pages stay plain HTML that any host can serve as-is. Safe to run repeatedly.

   Usage: node tools/build.js
   ------------------------------------------------------------------ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => fs.writeFileSync(path.join(ROOT, p), s);

// Google Analytics 4 Measurement ID, e.g. 'G-ABC123XYZ'. Leave empty for no analytics.
const GA_ID = 'G-K9QP1XG6J8';
// Google Ads tag ID (account 718-929-1280), configured on the same gtag.js as GA4 so
// Ads sees its own tag on the site. Leave empty to drop it.
const ADS_ID = 'AW-18536684543';

// Meta Pixel ID from Events Manager, e.g. '1234567890123456'. Leave empty for no pixel.
// Once set, every GA4 event the site already sends is copied to the pixel as the
// matching Meta standard event (see FB_EVENTS), so Meta ads can optimise for
// WhatsApp enquiries and deposits rather than cheap clicks.
const META_PIXEL_ID = '';
const FB_EVENTS = {
  whatsapp_click: 'Contact', booking_send: 'Contact', phone_click: 'Contact', email_click: 'Contact',
  contact_form_send: 'Lead', reserve_confirm: 'Lead', newsletter_signup: 'Subscribe',
  reserve_select_batch: 'InitiateCheckout',
};

// Where the reserve page's Wise button goes: Achu's own Wise payment link, which
// opens with him already set as the recipient, so the payer types no bank details.
// site.js adds ?amount=90&currency=EUR&description=<booking reference> to it.
// The money reaches Achu's Wise account first, and Wise may ask *him* for the
// payer's details and an invoice before sending it on to Federal Bank: the
// reserve page's "Download your invoice" makes one. Every link marked data-wise
// points here. Left empty, those links open WhatsApp asking Achu for payment
// details instead, so the reserve page still works.
const WISE_URL = 'https://wise.com/pay/me/aksharananda';
const WISE_FALLBACK = 'https://wa.me/917907714144?text=' + encodeURIComponent('Namaste Achu, I would like to pay the €90 deposit to reserve my place on the teacher training. Could you send me the Wise payment link?');

// The Razorpay Payment Page for the €90 deposit, e.g. 'https://pages.razorpay.com/santhi-ttc-deposit'.
// While empty, the reserve page's "Card" option stays hidden. Once set, it appears
// first and the "Pay €90 by card" button opens this page in a new tab.
const CARD_URL = '';

const pages = [
  // The home page ends on the booking letter instead of the call-to-action band
  { file: 'index.html',                  base: '',    key: 'home',     cta: false },
  { file: 'about/index.html',            base: '../', key: 'about',    cta: true },
  { file: 'services/index.html',         base: '../', key: 'services', cta: true },
  { file: 'teacher-training/index.html', base: '../', key: 'ttc',      cta: true },
  { file: 'gallery/index.html',          base: '../', key: 'gallery',  cta: true },
  { file: 'contact/index.html',          base: '../', key: 'contact',  cta: false },
  { file: 'book/index.html',             base: '../', key: 'book',     cta: false },
  // Ends on its own invitation to reserve, so no shared call-to-action band
  { file: 'reserve/index.html',          base: '../', key: 'reserve',  cta: false },
  // The policies a card payment gateway asks to see before it switches on international cards
  { file: 'terms/index.html',            base: '../', key: 'terms',    cta: false },
  { file: 'privacy/index.html',          base: '../', key: 'privacy',  cta: false },
  { file: 'refund-policy/index.html',    base: '../', key: 'refund',   cta: false },
  { file: 'shipping-policy/index.html',  base: '../', key: 'shipping', cta: false },
  // Served for any unknown address, so its links must be absolute, not relative.
  { file: '404.html',                    base: '/',   key: 'none',     cta: false },
];

/* Journal pages are discovered, not listed: drop a folder with an index.html
   under blog/ and it is built on the next run. blog/index.html is the hub,
   blog/<slug>/index.html an article. */
const blogDir = path.join(ROOT, 'blog');
if (fs.existsSync(blogDir)) {
  if (fs.existsSync(path.join(blogDir, 'index.html'))) {
    pages.push({ file: 'blog/index.html', base: '../', key: 'blog', cta: true });
  }
  for (const entry of fs.readdirSync(blogDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = `blog/${entry.name}/index.html`;
    if (fs.existsSync(path.join(ROOT, file))) {
      pages.push({ file, base: '../../', key: 'blog', cta: false, article: true });
    }
  }
}

/* ---------- Minified CSS + JS with content versions ---------- */
function minifyCss(css) {
  const strings = [];
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '') // comments first: they contain apostrophes
    .replace(/"[^"]*"|'[^']*'/g, (s) => `\u0000${strings.push(s) - 1}\u0000`)
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .replace(/:\s+/g, ':')
    .replace(/;}/g, '}')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => strings[i])
    .trim();
}
function minifyJs(js) {
  // Conservative: drop comments that start a line and indentation; keep line breaks
  return js
    .replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim() + '\n';
}
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
// lux.css is the design system; legacy.css holds the components carried over for
// the pages whose layout was kept. lux.js is the new behaviour; pages.js the
// carried-over page logic (contact form, gallery page, reserve page, tracking).
const css = minifyCss(read('assets/lux/lux.css') + '\n' + read('assets/lux/legacy.css'));
const js = minifyJs(read('assets/lux/lux.js') + '\n' + read('assets/lux/pages.js'));
write('assets/css/site.min.css', css);
write('assets/js/site.min.js', js);
const versions = { css: hash(css), js: hash(js) };

/* ---------- Icons ---------- */
// Solar icon set (480 Design, CC BY 4.0), fetched from the Iconify API into tools/icons/solar.json
const ICONS = {
  arrow: 'arrow-right-linear', 'arrow-left': 'arrow-left-linear', 'arrow-up-right': 'arrow-right-up-linear',
  chevron: 'alt-arrow-down-linear', check: 'check-circle-linear', phone: 'phone-calling-linear', mail: 'letter-linear',
  pin: 'map-point-linear', chat: 'chat-round-dots-linear', calendar: 'calendar-linear', sunrise: 'sunrise-linear',
  moon: 'moon-linear', user: 'user-linear', users: 'users-group-rounded-linear', book: 'book-2-linear',
  home: 'home-2-linear', cup: 'cup-hot-linear', compass: 'compass-linear', diploma: 'diploma-linear',
  wind: 'wind-linear', leaf: 'leaf-linear', heart: 'heart-linear', monitor: 'monitor-linear', send: 'plain-linear',
  close: 'close-circle-linear', gallery: 'gallery-wide-linear', clock: 'clock-circle-linear', star: 'star-bold',
  plus: 'add-circle-linear', map: 'map-linear', meditation: 'meditation-round-linear', notebook: 'notebook-linear',
  sun: 'sun-2-linear', zoom: 'magnifer-zoom-in-linear', global: 'global-linear', camera: 'camera-linear',
  route: 'routing-2-linear', question: 'question-circle-linear',
};
const solar = JSON.parse(read('tools/icons/solar.json'));
// Brand marks (Simple Icons, CC0) for the social links
const brands = JSON.parse(read('tools/icons/brands.json'));
const BRAND_ICONS = { instagram: 'instagram' };
const lookup = (name) => {
  if (solar.icons[name]) return solar.icons[name];
  const alias = solar.aliases && solar.aliases[name];
  return alias ? Object.assign({}, lookup(alias.parent), alias) : null;
};
function sprite(ids) {
  const symbols = ids.map((id) => {
    if (BRAND_ICONS[id]) {
      const brand = brands.icons[BRAND_ICONS[id]];
      if (!brand) throw new Error('Missing brand icon: ' + id);
      const bw = brand.width || brands.width || 24, bh = brand.height || brands.height || 24;
      return `    <symbol id="i-${id}" viewBox="0 0 ${bw} ${bh}">${brand.body}</symbol>`;
    }
    const icon = lookup(ICONS[id]);
    if (!icon) throw new Error('Missing Solar icon: ' + ICONS[id]);
    const w = icon.width || solar.width || 24, h = icon.height || solar.height || 24;
    return `    <symbol id="i-${id}" viewBox="0 0 ${w} ${h}">${icon.body}</symbol>`;
  }).join('\n');
  return `  <!-- Icons: Solar by 480 Design (CC BY 4.0) via Iconify -->\n  <svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">\n${symbols}\n  </svg>`;
}

/* ---------- Partials ---------- */
const partials = { consent: read('partials/consent.html'), head: read('partials/head.html'), header: read('partials/header.html'), footer: read('partials/footer.html'), booking: read('partials/booking.html') };
/* With a pixel, gtag() also hands each event to fbq() under its Meta name, and
   the pixel's own script waits for the same first interaction as Analytics. */
const pixel = META_PIXEL_ID ? {
  init: `
    !function (f, b, e, v, n) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; }(window, document);
    fbq('init', '${META_PIXEL_ID}'); fbq('track', 'PageView');
    if (/\\/teacher-training\\//.test(location.pathname)) fbq('track', 'ViewContent', { content_name: '200-hour TTC' });
    var FB = ${JSON.stringify(FB_EVENTS)};`,
  forward: ` if (arguments[0] === 'event' && FB[arguments[1]]) { var p = arguments[2] || {}; fbq('track', FB[arguments[1]], p.value ? { value: p.value, currency: p.currency } : {}); }`,
  load: `
        var f = document.createElement('script'); f.async = true; f.src = 'https://connect.facebook.net/en_US/fbevents.js'; document.head.appendChild(f);`,
} : { init: '', forward: '', load: '' };
const analytics = GA_ID ? `
  <!-- Google Analytics 4${META_PIXEL_ID ? ' and the Meta Pixel' : ''}, loaded on the first scroll, tap or key, or 7s after the page loads:
       its 170 KB of script would otherwise compete with the page while it settles -->
  <script>${pixel.init}
    window.dataLayer = window.dataLayer || []; function gtag() { dataLayer.push(arguments);${pixel.forward} }
    gtag('js', new Date()); gtag('config', '${GA_ID}');${ADS_ID ? ` gtag('config', '${ADS_ID}');` : ''}
    (function () {
      var go = ['scroll', 'pointerdown', 'keydown', 'touchstart'], done = false;
      function load() {
        if (done) return; done = true;
        go.forEach(function (e) { removeEventListener(e, load, true); });
        var s = document.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=${GA_ID}'; document.head.appendChild(s);${pixel.load}
      }
      go.forEach(function (e) { addEventListener(e, load, { capture: true, passive: true, once: true }); });
      addEventListener('load', function () { setTimeout(load, 7000); });
    })();
  </script>` : '';

/* The phone dock's second button: the reserve page from the pages about the
   training, the training page from everywhere else. */
const dock = (page) => (page.key === 'ttc' || page.key === 'reserve'
  ? '<a class="dock-go" href="{{base}}reserve/"><span><small>€899 all-inclusive</small>Reserve · €90</span><svg class="ic" aria-hidden="true"><use href="#i-arrow"/></svg></a>'
  : '<a class="dock-go" href="{{base}}teacher-training/"><span><small>Teacher Training 2027</small>€899 all-inclusive</span><svg class="ic" aria-hidden="true"><use href="#i-arrow"/></svg></a>');
// Pages that carry the booking journey scroll to it; the rest go to the book page
const HAS_BOOKING = ['home', 'ttc', 'book'];

function render(tpl, page) {
  let out = tpl
    .replace(/\{\{dock\}\}/g, dock(page))
    .replace(/\{\{book\}\}/g, HAS_BOOKING.includes(page.key) ? '#book' : '{{base}}book/')
    .replace(/\{\{preset\}\}/g, page.key === 'ttc' ? 'ttc' : 'class')
    .replace(/\{\{base\}\}/g, page.base)
    .replace(/\{\{home\}\}/g, page.base || './')
    .replace(/\{\{v:(css|js)\}\}/g, (_, k) => versions[k])
    .replace(/\s*<!--analytics-->/, analytics)
    .replace(/\{\{cur:([a-z]+)\}\}/g, (_, k) => (k === page.key ? ' aria-current="page"' : ''))
    // Every page but the 404 has a Markdown copy beside it (see "Markdown copies" below)
    .replace(/\n?[ \t]*<link rel="alternate" type="text\/markdown"[^>]*>/, (m) => (page.key === 'none' ? '' : m));
  if (!page.cta) out = out.replace(/\s*<!--cta-->[\s\S]*?<!--\/cta-->/, '');
  else out = out.replace(/<!--\/?cta-->\n?/g, '');
  /* An article is mostly reading: on a phone the motion library would only
     drift its photographs, at the cost of downloading and running it before
     the words settle. site.js fetches it for a mouse once the page is up. */
  /* Elsewhere it comes for everyone, but only once the page has loaded: run
     any earlier and its first measurements make the phone lay out the whole
     page again while it is still settling, holding off taps for about a second. */
  out = out.replace(/\s*<!--vendor-->[\s\S]*?<!--\/vendor-->/, page.article ? '' : '\n  <meta name="motion" content="after-load">');
  return out.replace(/\s+$/, '');
}

function stamp(html, name, content, file) {
  const re = new RegExp(`(<!-- build:${name} -->)[\\s\\S]*?(<!-- /build:${name} -->)`);
  if (!re.test(html)) throw new Error(`${file}: missing build:${name} markers`);
  return html.replace(re, (_, open, close) => `${open}\n${content}\n  ${close}`);
}

/* ---------- Headings split into words ----------
   <h2 data-split>Words <em>here</em></h2> becomes
   <h2 data-split aria-label="Words here"><span class="split-w" aria-hidden="true"><span class="split-i" style="--i:0">Words</span></span> <em aria-hidden="true">…</em></h2>
   The heading keeps its full text as its accessible name; the word spans are decorative. */
function unsplit(open, inner) {
  return [
    open.replace(/\s+aria-label="[^"]*"/, ''),
    inner.replace(/<span class="split-w" aria-hidden="true"><span class="split-i" style="--i:\d+">([\s\S]*?)<\/span><\/span>/g, '$1')
      .replace(/(<[a-z]+[^>]*?) aria-hidden="true"/g, '$1'),
  ];
}
function splitHeadings(html) {
  return html.replace(/(<(h[1-6])\b[^>]*\bdata-split\b[^>]*>)([\s\S]*?)(<\/\2>)/g, (m, openTag, tag, innerHtml, close) => {
    const [open, inner] = unsplit(openTag, innerHtml);
    if (true) return open + inner + close; // lux animates the heading as a whole: only undo any old split
    const label = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/"/g, '&quot;');
    let i = 0;
    const body = inner.split(/(<[^>]+>)/).map((part) => {
      if (!part) return '';
      if (part.startsWith('<')) {
        if (/^<\/|^<br\b/i.test(part)) return part;
        return part.replace(/^(<[a-z0-9]+)/i, '$1 aria-hidden="true"');
      }
      return part.split(/(\s+)/).map((w) => {
        if (!w) return '';
        if (/^\s+$/.test(w)) return ' ';
        return `<span class="split-w" aria-hidden="true"><span class="split-i" style="--i:${i++}">${w}</span></span>`;
      }).join('');
    }).join('');
    return `${open.replace(/>$/, ` aria-label="${label}">`)}${body}${close}`;
  });
}

/* ---------- Responsive WebP images ---------- */
const imgDir = path.join(ROOT, 'assets/img');
const variants = {};
for (const f of fs.readdirSync(imgDir)) {
  const m = f.match(/^(.+)-(\d+)\.webp$/);
  if (m) (variants[m[1]] = variants[m[1]] || []).push(Number(m[2]));
}
Object.values(variants).forEach((w) => w.sort((a, b) => a - b));

function responsiveImages(html, file, warn) {
  return html.replace(/<img\b[^>]*>/g, (tag) => {
    const m = tag.match(/\bsrc="((?:\.\.\/)*)assets\/img\/([a-z0-9-]+)-\d+\.(?:jpg|webp)"/);
    if (!m || !variants[m[2]]) return tag;
    const [, prefix, name] = m;
    const widths = variants[name];
    const url = (w) => `${prefix}assets/img/${name}-${w}.webp`;
    const fallback = widths.find((w) => w >= 800) || widths[widths.length - 1];
    let out = tag
      .replace(/\s+srcset="[^"]*"/, '')
      .replace(/\bsrc="[^"]*"/, `src="${url(fallback)}" srcset="${widths.map((w) => `${url(w)} ${w}w`).join(', ')}"`)
      .replace(/\bdata-large="[^"]*"/, `data-large="${url(widths[widths.length - 1])}"`);
    if (!/\bsizes="/.test(out)) warn(`${file}: image ${name} has no sizes attribute`);
    if (!/\balt="/.test(out)) warn(`${file}: image ${name} has no alt attribute`);
    return out;
  });
}

/* ---------- Build ---------- */
let errors = 0;
const warn = (msg) => { console.error(msg); errors++; };
const built = [];
for (const page of pages) {
  const file = path.join(ROOT, page.file);
  if (!fs.existsSync(file)) { warn('missing page ' + page.file); continue; }
  let html = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  html = stamp(html, 'consent', render(partials.consent, page), page.file);
  html = stamp(html, 'head', render(partials.head, page), page.file);
  html = stamp(html, 'header', render(partials.header, page), page.file);
  html = stamp(html, 'footer', render(partials.footer, page), page.file);
  // Only the pages that carry the booking letter have its markers
  if (html.includes('<!-- build:booking -->')) html = stamp(html, 'booking', render(partials.booking, page), page.file);
  html = splitHeadings(html);
  html = responsiveImages(html, page.file, warn);
  html = html.replace(/(<a\b[^>]*\bdata-wise\b[^>]*\bhref=")[^"]*(")/g, (_, a, b) => a + (WISE_URL || WISE_FALLBACK).replace(/&/g, '&amp;') + b);
  // Show or hide the card option, and point its button at the payment page
  html = html.replace(/\bdata-card( hidden)?(?=[\s>])/g, 'data-card' + (CARD_URL ? '' : ' hidden'));
  html = html.replace(/(<a\b[^>]*\bdata-card-link\b[^>]*\bhref=")[^"]*(")/g, (_, a, b) => a + (CARD_URL || '#').replace(/&/g, '&amp;') + b);
  // Inline only the icons this page uses
  const used = [...new Set([...html.matchAll(/<use href="#i-([a-z-]+)"/g)].map((m) => m[1]))];
  const unknown = used.filter((id) => !ICONS[id] && !BRAND_ICONS[id]);
  if (unknown.length) warn(`${page.file}: unknown icons ${unknown.join(', ')}`);
  html = stamp(html, 'sprite', sprite(Object.keys(ICONS).concat(Object.keys(BRAND_ICONS)).filter((id) => used.includes(id))), page.file);
  // Sanity checks
  if ((html.match(/<h1[\s>]/g) || []).length !== 1) warn(`${page.file}: expected exactly one <h1>`);
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  const decode = (s) => s.replace(/&amp;/g, '&');
  if (decode(title).length > 60) warn(`${page.file}: title is ${decode(title).length} characters (keep it to 60)`);
  if (decode(desc).length < 110 || decode(desc).length > 160) warn(`${page.file}: meta description is ${decode(desc).length} characters (aim for 110–160)`);
  built.push({ ...page, title: decode(title), desc: decode(desc), html });
  fs.writeFileSync(file, html);
  console.log('built ' + page.file);
}

/* ---------- sitemap.xml and llms.txt, generated from what was just built ----------
   Both were kept by hand, and llms.txt quietly fell fifteen articles behind the
   site. Generating them here means publishing a page is enough: drop the folder
   in, run the build, and both files catch up. Sections for llms.txt come from
   content/llms-sections.json; an article missing from that file still appears,
   under the fallback heading, and the build says which one to file. */
const SITE = 'https://santhiyogaindia.com';
const urlOf = (p) => SITE + '/' + p.file.replace(/index\.html$/, '');
const today = new Date().toISOString().slice(0, 10);

/* When each page last changed, from one walk of the git log. Anything with
   uncommitted edits is dated today, because today is when it changed. */
function lastChanged() {
  const dates = new Map();
  try {
    const { execSync } = require('child_process');
    const run = (cmd) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    let date = null;
    for (const line of run('git log --format=%cs --name-only').split('\n')) {
      const t = line.trim();
      if (!t) continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) { date = t; continue; }
      if (date && !dates.has(t)) dates.set(t, date);
    }
    for (const line of run('git status --porcelain').split('\n')) {
      const f = line.slice(3).trim().split(' -> ').pop().replace(/^"|"$/g, '');
      if (f) dates.set(f, today);
    }
  } catch { /* not a git checkout — everything falls back to today */ }
  return (file) => dates.get(file) || today;
}
const dateOf = lastChanged();

write('sitemap.xml',
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  built.filter((p) => p.key !== 'none')
    // An article's lastmod is the date its words last changed (dateModified in its
    // JSON-LD), not the last sitewide restyle: when every URL carries the same
    // date, Google learns to ignore lastmod, and new articles wait longer to be crawled.
    .map((p) => {
      const words = p.article && (p.html.match(/"dateModified":\s*"(\d{4}-\d{2}-\d{2})"/) || [])[1];
      return `  <url><loc>${urlOf(p)}</loc><lastmod>${words || dateOf(p.file)}</lastmod></url>`;
    })
    .join('\n') +
  '\n</urlset>\n');
console.log('wrote sitemap.xml');

/* The visible heading of a page: the aria-label when the heading was split into
   words for animation, otherwise the text itself. */
const entities = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', middot: '·', times: '×', rarr: '→', larr: '←', euro: '€', copy: '©',
};
const plain = (s) => s
  .replace(/<[^>]*>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&([a-z]+);/g, (m, n) => (n in entities ? entities[n] : m))
  .replace(/\s+/g, ' ').trim();
const heading = (p) => {
  const label = (p.html.match(/<h1[^>]*\saria-label="([^"]*)"/) || [])[1];
  const inner = (p.html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '';
  return plain(label || inner);
};
const entry = (name, url, desc) => `- [${name}](${url}): ${desc}`;

const cfg = JSON.parse(read('content/llms-sections.json'));
// Articles share the Journal hub's key, so they are left out or the last one would stand in for the hub
const byKey = new Map(built.filter((p) => !p.article).map((p) => [p.key, p]));
const articles = new Map(built
  .filter((p) => /^blog\/[^/]+\/index\.html$/.test(p.file))
  .map((p) => [p.file.split('/')[1], p]));

let doc = read('content/llms-intro.md').replace(/\{\{updated\}\}/g, dateOf('content/llms-intro.md'));
if (!doc.endsWith('\n')) doc += '\n';

doc += '\n## Main pages\n\n' + cfg.mainPageOrder
  .filter((k) => byKey.has(k))
  .map((k) => entry(cfg.mainPageLabels[k], urlOf(byKey.get(k)), cfg.mainPages[k]))
  .join('\n') + '\n';

doc += '\n## For AI agents\n\n' + [
  entry('Pages as Markdown', SITE + '/index.md', 'every page has a Markdown copy at its own address plus index.md (for example /about/index.md), and the page address itself answers in Markdown to a request that accepts text/markdown'),
  entry('MCP server', SITE + '/mcp', 'a read-only Model Context Protocol server (Streamable HTTP, no sign-in) with tools for the school\'s key facts, searching and reading any page, and drafting a WhatsApp booking message'),
  entry('MCP server card', SITE + '/.well-known/mcp/server-card.json', 'how to connect to the MCP server'),
  entry('Agent skill', SITE + '/.well-known/agent-skills/santhi-yoga-fort-kochi/SKILL.md', 'instructions for helping someone plan yoga at the school, listed in /.well-known/agent-skills/index.json'),
].join('\n') + '\n';

const filed = new Set();
for (const [section, slugs] of Object.entries(cfg.sections)) {
  for (const slug of slugs) {
    filed.add(slug);
    if (!articles.has(slug)) console.warn(`note: llms-sections.json lists ${slug}, which is not an article any more`);
  }
  const rows = slugs.filter((s) => articles.has(s));
  if (!rows.length) continue;
  doc += `\n## ${section}\n\n` + rows.map((s) => entry(heading(articles.get(s)), urlOf(articles.get(s)), articles.get(s).desc)).join('\n') + '\n';
}

const unfiled = [...articles.keys()].filter((s) => !filed.has(s)).sort();
if (unfiled.length) {
  console.warn(`note: ${unfiled.join(', ')} ${unfiled.length === 1 ? 'is' : 'are'} not in content/llms-sections.json — listed under "${cfg._fallback}"`);
  doc += `\n## ${cfg._fallback}\n\n` + unfiled.map((s) => entry(heading(articles.get(s)), urlOf(articles.get(s)), articles.get(s).desc)).join('\n') + '\n';
}

write('llms.txt', doc);
console.log(`wrote llms.txt (${articles.size} journal pages)`);

/* ---------- Markdown copies of every page ----------
   An AI agent reading the site pays for every tag, class and script it wades
   through; the same page as Markdown is a fraction of the size. Each page gets
   an index.md beside its index.html, made from its <main>, and .htaccess hands
   it to any request that asks for text/markdown. The MCP server (mcp.php)
   reads these files too. Decorative parts (aria-hidden, svg) and the
   interactive ones (forms, buttons, maps) are left out. */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SKIP = new Set(['script', 'style', 'svg', 'noscript', 'template', 'form', 'button', 'select', 'textarea', 'input', 'label', 'iframe', 'video', 'audio', 'canvas', 'nav', 'dialog']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'aside', 'main', 'figure', 'figcaption', 'address',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'hr', 'details', 'summary']);
const BR = '\u0001';
const decodeText = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&([a-z]+);/gi, (m, n) => (n in entities ? entities[n] : m));
const tidy = (s) => s.replace(/[ \t\r\n\f ]+/g, ' ').replace(new RegExp(` ?${BR} ?`, 'g'), '\n').trim();

function parseHtml(html) {
  const top = { tag: '#root', attrs: {}, children: [] };
  const stack = [top];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
  for (const m of html.matchAll(re)) {
    const parent = stack[stack.length - 1];
    if (m[0].startsWith('<!--')) continue;
    if (m[4] !== undefined || !m[2]) { parent.children.push(decodeText(m[0])); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map((n) => n.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = decodeText(a[2] ?? a[3] ?? a[4] ?? '');
    }
    const node = { tag, attrs, children: [] };
    parent.children.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) stack.push(node);
  }
  return top;
}

let mdPage = SITE + '/';
const absUrl = (href) => { try { return new URL(href, mdPage).href; } catch { return href; } };
const unseen = (n) => SKIP.has(n.tag) || n.attrs['aria-hidden'] === 'true' || 'hidden' in n.attrs;
const wrapMd = (mark, s) => {
  const t = s.trim();
  return t ? s.match(/^\s*/)[0] + mark + t + mark + s.match(/\s*$/)[0] : s;
};

function inlineMd(node) {
  let out = '';
  for (const c of node.children) {
    if (typeof c === 'string') out += c;
    else if (!unseen(c)) out += inlineEl(c);
  }
  return out;
}
function inlineEl(n) {
  switch (n.tag) {
    case 'br': return BR;
    case 'img': return n.attrs.alt ? `![${tidy(n.attrs.alt)}](${absUrl(n.attrs.src || '')})` : '';
    case 'strong': case 'b': return wrapMd('**', inlineMd(n));
    case 'em': case 'i': case 'cite': return wrapMd('*', inlineMd(n));
    case 'code': return '`' + inlineMd(n) + '`';
    case 'a': {
      const href = n.attrs.href || '';
      // An icon-only link keeps its label, unless it only scrolls down the page
      const text = tidy(inlineMd(n)) || (href.startsWith('#') ? '' : tidy(n.attrs['aria-label'] || ''));
      if (!text) return '';
      return !href || href.startsWith('#') ? text : `[${text}](${absUrl(href)})`;
    }
    default: return BLOCK.has(n.tag) ? ` ${inlineMd(n)} ` : inlineMd(n);
  }
}

function blocksMd(node) {
  const out = [];
  let run = '';
  const flush = () => { const t = tidy(run); if (t) out.push(t); run = ''; };
  for (const c of node.children) {
    if (typeof c === 'string') run += c;
    else if (unseen(c)) continue;
    else if (BLOCK.has(c.tag)) { flush(); out.push(...blockMd(c)); }
    else run += inlineEl(c);
  }
  flush();
  return out;
}
function blockMd(n) {
  if (/^h[1-6]$/.test(n.tag)) {
    // A heading split into words for animation keeps its text in aria-label
    const text = tidy(n.attrs['aria-label'] || inlineMd(n)).replace(/\n/g, ' ');
    return text ? ['#'.repeat(+n.tag[1]) + ' ' + text] : [];
  }
  if (n.tag === 'hr') return ['---'];
  if (n.tag === 'summary' || n.tag === 'dt') {
    const text = tidy(inlineMd(n));
    return text ? [`**${text}**`] : [];
  }
  if (n.tag === 'blockquote') {
    const inner = blocksMd(n).join('\n\n');
    return inner ? [inner.split('\n').map((l) => '> ' + l).join('\n')] : [];
  }
  if (n.tag === 'ul' || n.tag === 'ol') {
    const items = [];
    for (const li of n.children) {
      if (typeof li === 'string' || li.tag !== 'li' || unseen(li)) continue;
      const parts = blocksMd(li);
      if (!parts.length) continue;
      const mark = n.tag === 'ol' ? `${items.length + 1}. ` : '- ';
      items.push(mark + parts.join('\n\n').split('\n').join('\n' + ' '.repeat(mark.length)));
    }
    return items.length ? [items.join('\n')] : [];
  }
  if (n.tag === 'table') {
    const rows = [];
    (function walk(x) {
      for (const c of x.children) {
        if (typeof c === 'string' || unseen(c)) continue;
        if (c.tag !== 'tr') { walk(c); continue; }
        rows.push(c.children
          .filter((d) => typeof d !== 'string' && (d.tag === 'td' || d.tag === 'th'))
          .map((d) => tidy(inlineMd(d)).replace(/\n/g, ' ').replace(/\|/g, '\\|')));
      }
    })(n);
    if (!rows.length) return [];
    const width = Math.max(...rows.map((r) => r.length));
    const line = (r) => '| ' + [...r, ...Array(width - r.length).fill('')].join(' | ') + ' |';
    return [[line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n')];
  }
  return blocksMd(n);
}

const MD_FOOT = [
  'Santhi School of Yoga & Vedanta Studies, House No 1/1790, Chirattapalam Road, Fort Kochi, Kochi, Kerala 682001, India.',
  'WhatsApp and phone: +91 7907714144 (https://wa.me/917907714144). Email: santhiyogacochin@gmail.com.',
  `The whole site in one file: ${SITE}/llms.txt`,
].join('\n');
let mdCount = 0;
for (const p of built) {
  if (p.key === 'none') continue;
  const main = (p.html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/) || [])[1];
  if (!main) { warn(`${p.file}: no <main> to make a Markdown copy from`); continue; }
  mdPage = urlOf(p);
  const body = blocksMd(parseHtml(main.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ''))).join('\n\n');
  const md = `---\ntitle: ${JSON.stringify(p.title)}\ndescription: ${JSON.stringify(p.desc)}\nurl: ${mdPage}\n---\n\n${body}\n\n---\n\n${MD_FOOT}\n`;
  write(p.file.replace(/\.html$/, '.md'), md.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n'));
  mdCount++;
}
console.log(`wrote ${mdCount} Markdown copies`);

/* ---------- Agent skills index ----------
   Each folder in .well-known/agent-skills/ holds a SKILL.md: instructions an
   AI agent can load to help someone plan yoga at the school. The index lists
   them with the SHA-256 of each file, which agents check against what they
   download, so it is rewritten on every build rather than kept by hand.
   (Agent Skills Discovery RFC v0.2.0.) The file is hashed as it is served,
   with LF line endings, whatever the editor saved. */
const SKILLS_DIR = '.well-known/agent-skills';
const skills = [];
for (const entry of fs.readdirSync(path.join(ROOT, SKILLS_DIR), { withFileTypes: true })) {
  const file = `${SKILLS_DIR}/${entry.name}/SKILL.md`;
  if (!entry.isDirectory() || !fs.existsSync(path.join(ROOT, file))) continue;
  const text = read(file).replace(/\r\n/g, '\n');
  write(file, text);
  const front = (text.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
  const name = (front.match(/^name:\s*(.+)$/m) || [])[1] || '';
  const description = (front.match(/^description:\s*(.+)$/m) || [])[1] || '';
  if (name !== entry.name) warn(`${file}: its name should be ${entry.name}, the folder's name`);
  if (!description || description.length > 1024) warn(`${file}: needs a description of up to 1024 characters`);
  skills.push({ name: entry.name, type: 'skill-md', description, url: '/' + file, digest: 'sha256:' + crypto.createHash('sha256').update(text).digest('hex') });
}
write(`${SKILLS_DIR}/index.json`, JSON.stringify({ $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills }, null, 2) + '\n');
console.log(`wrote ${SKILLS_DIR}/index.json (${skills.length} skill${skills.length === 1 ? '' : 's'})`);

if (!WISE_URL) console.warn('note: WISE_URL is empty in tools/build.js, so the reserve page asks for payment details on WhatsApp instead of opening Wise');
if (errors) { console.error(errors + ' problem(s)'); process.exit(1); }
