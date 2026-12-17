/* Vigie — connexion à Binance (marché des contrats perpétuels).
   Données publiques uniquement : aucune clé, aucun compte, rien n'est envoyé ailleurs. */
(function (root) {
'use strict';
const txt = v => (typeof v === 'string' && v ? v : null);          // un réglage de remplacement doit être un texte, jamais un élément de la page
const base = () => txt(root.VIGIE_BASE) || 'https://fapi.binance.com';
const V = root.Vigie;

function fail(code, msg) { const e = new Error(msg); e.code = code; return e; }
async function get(path, timeout) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeout || 10000);
  try {
    const r = await fetch(base() + path, { signal: ctl.signal, cache: 'no-store' });
    if (r.status === 429 || r.status === 418) throw fail('rate', 'Binance demande de ralentir. Réessaie dans une minute.');
    if (r.status === 451 || r.status === 403) throw fail('geo', 'Binance refuse la connexion depuis cet endroit ou ce réseau.');
    let j = null; try { j = await r.json(); } catch (e) { /* réponse illisible */ }
    if (!r.ok || j == null) throw fail('api', (j && j.msg) || ('Réponse inattendue de Binance (' + r.status + ').'));
    return j;
  } catch (e) {
    if (e.code) throw e;
    if (e.name === 'AbortError') throw fail('timeout', 'Binance ne répond pas. Vérifie ta connexion.');
    throw fail('net', 'Pas de connexion à Binance. Vérifie ton réseau.');
  } finally { clearTimeout(to); }
}
const soft = p => p.then(v => v, () => null);          // donnée facultative : son absence n'empêche pas l'analyse
const kl = (s, tf, limit) => get('/fapi/v1/klines?symbol=' + s + '&interval=' + tf + '&limit=' + limit).then(V.parseKlines);

let btcCache = { t: 0, p: null };
function btcKlines() {
  if (btcCache.p && Date.now() - btcCache.t < 60000) return btcCache.p;
  const p = Promise.all([kl('BTCUSDT', '4h', 300), kl('BTCUSDT', '1d', 200)]).then(a => ({ '4h': a[0], '1d': a[1] }));
  btcCache = { t: Date.now(), p };
  p.catch(() => { btcCache = { t: 0, p: null }; });
  return p;
}

// Rassemble tout ce dont le moteur a besoin pour une crypto.
// Deux sources n'entrent pas dans la note : les annonces de Binance et le financement sur les autres plateformes.
// Avec « defer », l'analyse ne les attend pas : elles arrivent ensuite par « later » (une promesse de { ann, venues })
// et complètent l'affichage. Sans « defer » (le Garde), tout est attendu comme avant.
async function load(symbol, opt) {
  opt = opt || {};
  const isBtc = symbol === 'BTCUSDT';
  const q = '?symbol=' + symbol;
  const extra = opt.light ? null : opt.defer ? { ann: soft(annFor(symbol)), venues: soft(venues(symbol)) }
    : { ann: soft(within(annFor(symbol), 2000)), venues: soft(within(venues(symbol), 2500)) };
  const now0 = extra && !opt.defer;
  const req = {
    k15: kl(symbol, '15m', 200), k1: kl(symbol, '1h', 300), k4: kl(symbol, '4h', 300), kd: kl(symbol, '1d', 200),
    btc: isBtc ? Promise.resolve(null) : btcKlines(),
    prem: soft(get('/fapi/v1/premiumIndex' + q)),
    fund: soft(get('/fapi/v1/fundingRate' + q + '&limit=4')),
    oi: soft(get('/futures/data/openInterestHist' + q + '&period=1h&limit=30')),
    ls: soft(get('/futures/data/globalLongShortAccountRatio' + q + '&period=1h&limit=120')),
    top: soft(get('/futures/data/topLongShortPositionRatio' + q + '&period=1h&limit=2')),
    taker: soft(get('/futures/data/takerlongshortRatio' + q + '&period=1h&limit=4')),
    t24: soft(get('/fapi/v1/ticker/24hr' + q)),
    book: opt.light ? Promise.resolve(null) : soft(get('/fapi/v1/depth' + q + '&limit=100')),
    contract: soft(within(contract(symbol), 2500)),          // au pire 2,5 s d'attente la première fois ; la réponse est gardée ensuite
    ann: now0 ? extra.ann : Promise.resolve(null),
    cal: soft(within(calendar(), 2000)),
    venues: now0 ? extra.venues : Promise.resolve(null)
  };
  const keys = Object.keys(req), vals = await Promise.all(keys.map(k => req[k])), r = {};
  keys.forEach((k, i) => { r[k] = vals[i]; });

  const num = a => (Array.isArray(a) ? a : []);
  let funding = null;
  const fh = num(r.fund);
  let intervalH = 8;
  if (fh.length >= 2) { const h = Math.round((fh[fh.length - 1].fundingTime - fh[fh.length - 2].fundingTime) / 3600000); if (h >= 1 && h <= 8) intervalH = h; }
  if (r.prem && isFinite(+r.prem.lastFundingRate)) funding = { last: +r.prem.lastFundingRate, intervalH };
  else if (fh.length) funding = { last: +fh[fh.length - 1].fundingRate, intervalH };
  const t24 = r.t24 && isFinite(+r.t24.quoteVolume) ? { chgPct: +r.t24.priceChangePercent, quoteVol: +r.t24.quoteVolume, high: +r.t24.highPrice, low: +r.t24.lowPrice, last: +r.t24.lastPrice } : null;
  const price = r.prem && +r.prem.markPrice > 0 ? +r.prem.markPrice : t24 && t24.last > 0 ? t24.last : null;
  const out = {
    symbol, now: r.prem && r.prem.time ? +r.prem.time : Date.now(), price,
    k: { '15m': r.k15, '1h': r.k1, '4h': r.k4, '1d': r.kd }, btc: r.btc,
    funding,
    oi: num(r.oi).map(x => ({ t: +x.timestamp, q: +x.sumOpenInterest })),
    ls: num(r.ls).map(x => ({ t: +x.timestamp, long: +x.longAccount })),
    top: num(r.top).map(x => ({ t: +x.timestamp, long: +x.longAccount })),
    taker: num(r.taker).map(x => ({ t: +x.timestamp, buy: +x.buyVol, sell: +x.sellVol })),
    t24,
    book: r.book && r.book.bids ? { bids: r.book.bids.map(x => [+x[0], +x[1]]), asks: r.book.asks.map(x => [+x[0], +x[1]]) } : null,
    contract: r.contract || null, ann: r.ann || [], cal: r.cal || [], venues: r.venues || []
  };
  if (extra && opt.defer) out.later = Promise.all([extra.ann, extra.venues]).then(x => ({ ann: x[0] || [], venues: x[1] || [] }));
  return out;
}

// ---------- sources annexes, toutes gratuites et sans clé. Chacune est facultative : si elle ne répond pas, l'appli s'en passe. ----------
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('trop long')), ms))]);
const memo = {};
function cached(key, ttl, fn) {
  const c = memo[key];
  if (c && Date.now() - c.t < ttl) return c.p;
  const p = fn(); memo[key] = { t: Date.now(), p };
  p.catch(() => { delete memo[key]; });
  return p;
}
async function ext(url, timeout) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), timeout || 8000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(to); }
}
// État des contrats chez Binance (un contrat qui va être retiré a une date de fin proche).
// La fiche complète de Binance pèse plus d'un mégaoctet. Vigie n'en garde que trois valeurs par contrat et les range dans
// la mémoire du téléphone : moins de 3 heures, elle sert telle quelle ; jusqu'à 24 heures, elle sert tout de suite et se
// rafraîchit quelques secondes plus tard, sans faire attendre l'analyse ; au-delà, ou la première fois, on attend Binance.
const CT_FRESH = 3 * 3600000, CT_MAX = 24 * 3600000, CT_KEY = 'vigie.contrats';
let ct = null, ctBusy = null, ctTimer = null;
function ctStored() {
  try { const s = JSON.parse(root.localStorage.getItem(CT_KEY)); if (s && typeof s.t === 'number' && s.t <= Date.now() && s.m && typeof s.m === 'object') return s; } catch (e) { /* pas de mémoire (le Garde) ou contenu illisible */ }
  return null;
}
function ctRefresh() {
  if (ctBusy) return ctBusy;
  ctBusy = get('/fapi/v1/exchangeInfo', 12000).then(j => {
    const m = {};
    for (const s of j.symbols || []) if (s.contractType === 'PERPETUAL') m[s.symbol] = [s.status, +s.deliveryDate, +s.onboardDate];
    ct = { t: Date.now(), m };
    try { root.localStorage.setItem(CT_KEY, JSON.stringify(ct)); } catch (e) { /* mémoire pleine ou absente : on s'en passe */ }
    return m;
  });
  const done = () => { ctBusy = null; }; ctBusy.then(done, done);
  return ctBusy;
}
function contracts() {
  if (!ct) ct = ctStored();
  const age = ct ? Date.now() - ct.t : Infinity;
  if (age < CT_FRESH) return Promise.resolve(ct.m);
  if (age < CT_MAX) {
    if (!ctBusy && !ctTimer) ctTimer = setTimeout(() => { ctTimer = null; ctRefresh().catch(() => {}); }, 3000);
    return Promise.resolve(ct.m);
  }
  return ctRefresh();
}
async function contract(symbol) {
  const x = (await contracts())[symbol];
  return Array.isArray(x) ? { status: String(x[0]), deliveryDate: +x[1], onboardDate: +x[2] } : null;
}
// Annonces officielles de Binance (nouveaux contrats, retraits, maintenance).
function announcements() {
  return cached('ann', 20 * 60000, async () => {
    const j = await ext('https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=20', 6000), out = [];
    for (const c of (j.data && j.data.catalogs) || []) {
      if (![48, 161, 49, 157].includes(+c.catalogId)) continue;
      for (const a of c.articles || []) out.push({ title: String(a.title || '').trim(), date: +a.releaseDate, cat: +c.catalogId, link: 'https://www.binance.com/fr/support/announcement/' + encodeURIComponent(String(a.code || '')) });
    }
    return out.sort((a, b) => b.date - a.date);
  });
}
async function annFor(symbol) {
  const t = V.fmt.coin(symbol).replace(/^1000/, '');
  if (t.length < 2) return [];
  const re = new RegExp('(^|[^A-Za-z0-9])(1000)?' + t.replace(/[^A-Za-z0-9]/g, '') + '(USDT)?([^A-Za-z0-9]|$)');
  const all = await announcements(), since = Date.now() - 21 * 86400000;
  return all.filter(a => a.date > since && re.test(a.title)).slice(0, 2);
}
// Humeur du marché : indice de peur et d'avidité, poids du Bitcoin, variation du marché entier, cryptos à la mode.
function fngLabel(v) { return v < 25 ? 'peur extrême' : v < 45 ? 'peur' : v <= 55 ? 'neutre' : v <= 75 ? 'avidité' : 'avidité extrême'; }
function mood() {
  return cached('mood', 10 * 60000, async () => {
    const [f, g, t] = await Promise.all([soft(ext('https://api.alternative.me/fng/?limit=2')), soft(ext('https://api.coingecko.com/api/v3/global')), soft(ext('https://api.coingecko.com/api/v3/search/trending'))]);
    const out = {};
    if (f && f.data && f.data[0]) { const v = +f.data[0].value; if (isFinite(v)) out.fng = { value: v, label: fngLabel(v), prev: f.data[1] ? +f.data[1].value : null }; }
    if (g && g.data) { const d = g.data; if (d.market_cap_percentage && isFinite(+d.market_cap_percentage.btc)) out.dom = +d.market_cap_percentage.btc; if (isFinite(+d.market_cap_change_percentage_24h_usd)) out.capChg = +d.market_cap_change_percentage_24h_usd; }
    if (t && Array.isArray(t.coins)) out.trending = t.coins.map(c => c.item && String(c.item.symbol || '').toUpperCase()).filter(Boolean).slice(0, 8);
    if (!out.fng && out.dom == null && !out.trending) throw new Error('aucune source');
    return out;
  });
}
// Veille préparée toutes les deux heures par le dépôt de Vigie : calendrier économique et actualités en français.
const veilleUrl = () => txt(root.VIGIE_VEILLE) || 'https://raw.githubusercontent.com/DenisSilvestre23/vigie/main/donnees/veille.json';
function veille(age) {
  // Copie fraîche demandée (on attend un chiffre publié) : une adresse qui change toutes les 30 secondes évite la copie gardée par le serveur de fichiers.
  const frais = age > 0 && age < 5 * 60000, u = veilleUrl();
  return cached('veille', age > 0 ? age : 15 * 60000, () => ext(frais ? u + (u.includes('?') ? '&' : '?') + 't=' + Math.floor(Date.now() / 30000) : u, 6000));
}
// age : ancienneté maximale de la copie en mémoire (15 minutes d'ordinaire, moins quand on attend un chiffre publié)
async function calendar(age) {
  const v = await veille(age);
  // Chiffres de l'annonce (précédent, attendu, publié) : seuls de vrais chiffres passent, tout autre texte est écarté.
  const num = x => (typeof x === 'string' && /^[<>]?-?\d[\d.,]{0,9}[%KMBT]?$/.test(x) ? x : null);
  return ((v && v.calendrier) || []).filter(e => e && isFinite(+e.t) && e.titre).map(e => {
    const o = { t: +e.t, titre: String(e.titre) };
    const L = (Array.isArray(e.lignes) ? e.lignes : []).slice(0, 6).filter(l => l && typeof l.nom === 'string' && l.nom)
      .map(l => ({ nom: l.nom.slice(0, 60), prec: num(l.prec), att: num(l.att), reel: num(l.reel), suivi: typeof l.s === 'string' && !!l.s && l.ok !== 0 && !!l.ref, vu: isFinite(+l.vu) ? +l.vu : null })).filter(l => l.prec || l.att || l.reel);
    if (L.length) o.lignes = L;
    return o;
  }).sort((a, b) => a.t - b.t);
}
// Le calendrier est-il à jour ? Faux s'il n'a pas été relu depuis plus de trois jours, ou si la veille ne répond pas.
async function calendarState() {
  try { const v = await veille(), t = +(v && (v.calMaj || v.maj)) || 0; return { ok: t > 0 && Date.now() - t < 3 * 86400000, since: t }; }
  catch (e) { return { ok: false, since: 0 }; }
}
// Actualités crypto (Cryptoast et Journal du Coin en français, Cointelegraph en anglais) : d'abord la veille, sinon le service gratuit rss2json.
const FEEDS = [['Cryptoast', 'https://cryptoast.fr/feed/'], ['Journal du Coin', 'https://journalducoin.com/feed/'], ['Cointelegraph', 'https://cointelegraph.com/rss']];
function plain(s) { if (typeof DOMParser === 'undefined') return String(s || ''); const d = new DOMParser().parseFromString(String(s || ''), 'text/html'); return (d.body.textContent || '').trim(); }
function news() {
  return cached('news', 20 * 60000, async () => {
    const v = await soft(veille());
    const own = ((v && v.actus) || []).filter(n => n && n.title && /^https:\/\//.test(String(n.link))).map(n => ({ title: String(n.title), link: String(n.link), date: +n.date || 0, source: String(n.source || '') })).sort((a, b) => b.date - a.date);
    if (own.length && Date.now() - own[0].date < 36 * 3600000) return own;
    const res = await Promise.all(FEEDS.map(f => soft(ext('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(f[1]), 8000)))), out = [];
    res.forEach((j, i) => { for (const it of (j && j.status === 'ok' && j.items) || []) {
      const d = Date.parse(String(it.pubDate || '').replace(' ', 'T') + 'Z'), link = String(it.link || '');
      if (/^https:\/\//.test(link) && it.title) out.push({ title: plain(it.title), link, date: isFinite(d) ? d : 0, source: FEEDS[i][0] });
    } });
    if (!out.length) throw new Error('aucune actualité');
    return out.sort((a, b) => b.date - a.date);
  });
}
const NAMES = { BTC: ['bitcoin'], ETH: ['ethereum', 'ether'], SOL: ['solana'], INJ: ['injective'], NEAR: ['near protocol', 'near'], HYPE: ['hyperliquid'], ARB: ['arbitrum'], XRP: ['xrp', 'ripple'], BNB: ['bnb'], DOGE: ['dogecoin'], ADA: ['cardano'], LINK: ['chainlink'], AVAX: ['avalanche'], SUI: ['sui'], TON: ['toncoin'], DOT: ['polkadot'], LTC: ['litecoin'], TRX: ['tron'], UNI: ['uniswap'], AAVE: ['aave'], PEPE: ['pepe'], ZEC: ['zcash'], STRK: ['starknet'], SHIB: ['shiba'], XLM: ['stellar'], BCH: ['bitcoin cash'], APT: ['aptos'], OP: ['optimism'], ATOM: ['cosmos'], FIL: ['filecoin'], TAO: ['bittensor'], ENA: ['ethena'], WLD: ['worldcoin'], ONDO: ['ondo'], TIA: ['celestia'], SEI: ['sei'], PENGU: ['pudgy'], WIF: ['dogwifhat'], XMR: ['monero'], KAS: ['kaspa'] };
async function newsFor(symbol) {
  const t = V.fmt.coin(symbol).replace(/^1000/, ''), words = (NAMES[t] || []).concat(t.length >= 3 ? [t.toLowerCase()] : []);
  if (!words.length) return [];
  const re = new RegExp('(^|[^a-zà-ÿ0-9])(' + words.map(w => w.replace(/[^a-z0-9 ]/g, '')).join('|') + ')([^a-zà-ÿ0-9]|$)', 'i');
  return (await news()).filter(n => re.test(n.title)).slice(0, 4);
}

// ---------- ce que disent les autres plateformes et les autres marchés ----------
// Financement de la même crypto ailleurs, ramené à 8 heures pour être comparable à Binance.
let hlCache = { t: 0, p: null };
function hyperliquid() {
  if (hlCache.p && Date.now() - hlCache.t < 60000) return hlCache.p;
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 6000);
  const p = fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs' }), signal: ctl.signal })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(j => { const m = {}; (j[0].universe || []).forEach((u, i) => { if (j[1][i] && isFinite(+j[1][i].funding)) m[u.name] = +j[1][i].funding; }); return m; })
    .finally(() => clearTimeout(to));
  hlCache = { t: Date.now(), p }; p.catch(() => { hlCache = { t: 0, p: null }; });
  return p;
}
async function venues(symbol) {
  const coin = V.fmt.coin(symbol), bare = coin.replace(/^1000/, ''), k = coin !== bare;
  const heures = h => (h >= 1 && h <= 8 ? h : 8);
  const res = await Promise.all([
    soft(ext('https://api.bybit.com/v5/market/tickers?category=linear&symbol=' + symbol, 4000).then(j => { const x = j.result.list[0]; return { name: 'Bybit', rate8h: +x.fundingRate * 8 / heures(+x.fundingIntervalHour) }; })),
    soft(ext('https://www.okx.com/api/v5/public/funding-rate?instId=' + bare + '-USDT-SWAP', 4000).then(j => { const x = j.data[0]; return { name: 'OKX', rate8h: +x.fundingRate * 8 / heures(Math.round((+x.nextFundingTime - +x.fundingTime) / 3600000)) }; })),
    soft(hyperliquid().then(m => { const f = m[k ? 'k' + bare : bare]; if (f == null) throw new Error('absent'); return { name: 'Hyperliquid', rate8h: f * 8 }; }))
  ]);
  return res.filter(v => v && isFinite(v.rate8h));
}
// Le contexte autour de la crypto : Wall Street et l'or (contrats Binance), nervosité attendue du Bitcoin (Deribit),
// acheteurs américains (écart de prix Coinbase / Binance), argent disponible dans le marché (stablecoins, via la veille).
function context() {
  return cached('context', 5 * 60000, async () => {
    const now = Date.now();
    const [list, dv, cb, bs, v] = await Promise.all([
      soft(symbols()),
      soft(ext('https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&resolution=43200&start_timestamp=' + (now - 30 * 86400000) + '&end_timestamp=' + now, 6000)),
      soft(ext('https://api.exchange.coinbase.com/products/BTC-USD/ticker', 5000)),
      soft(ext('https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT', 5000)),
      soft(veille())
    ]);
    const out = {}, chg = sym => { const x = (list || []).find(t => t.symbol === sym); return x && isFinite(x.chgPct) ? x.chgPct : null; };
    const wall = { nasdaq: chg('QQQUSDT'), sp500: chg('SPYUSDT'), or: chg('XAUUSDT') };
    if (wall.nasdaq != null || wall.sp500 != null || wall.or != null) out.wall = wall;
    const d = dv && dv.result && Array.isArray(dv.result.data) ? dv.result.data.map(r => +r[4]).filter(x => x > 0) : [];
    if (d.length >= 10) out.dvol = { value: d[d.length - 1], avg: d.reduce((a, b) => a + b, 0) / d.length };
    const c = cb && +cb.price, b = bs && +bs.price;
    if (c > 0 && b > 0 && Math.abs(c / b - 1) < 0.02) out.premium = c / b - 1;
    const st = v && v.marche && v.marche.stables;
    if (st && isFinite(+st.total) && +st.total > 0) out.stables = { total: +st.total, chg7: isFinite(+st.chg7) ? +st.chg7 : null, chg30: isFinite(+st.chg30) ? +st.chg30 : null };
    if (!Object.keys(out).length) throw new Error('aucune source');
    return out;
  });
}
// Liquidations en direct : les positions que Binance ferme de force, toutes cryptos confondues.
// Rien n'est demandé au serveur : l'appli écoute le flux tant qu'elle est ouverte et garde une heure d'historique.
const liq = (function () {
  const ev = []; let ws = null, since = 0, wanted = false, retry = 0, timer = null;
  const url = () => txt(root.VIGIE_WS) || 'wss://fstream.binance.com/market/ws/!forceOrder@arr';
  function open() {
    if (ws || !wanted || typeof WebSocket === 'undefined') return;
    let w; try { w = new WebSocket(url()); } catch (e) { return again(); }
    ws = w;
    w.onopen = () => { retry = 0; if (!since) since = Date.now(); };
    w.onmessage = m => {
      let j; try { j = JSON.parse(m.data); } catch (e) { return; }
      const o = j && j.o; if (!o || !o.s) return;
      const usd = +o.q * +(+o.ap > 0 ? o.ap : o.p), t = +o.T || Date.now();
      if (!(usd > 0)) return;
      ev.push({ t, s: o.s, long: o.S === 'SELL', usd });          // un ordre de vente forcé ferme un acheteur, et inversement
      const cut = Date.now() - 3600000; while (ev.length && (ev[0].t < cut || ev.length > 6000)) ev.shift();
    };
    w.onclose = () => { if (ws === w) { ws = null; again(); } };
    w.onerror = () => { try { w.close(); } catch (e) { /* déjà fermé */ } };
  }
  function again() { if (!wanted || timer) return; timer = setTimeout(() => { timer = null; open(); }, Math.min(60000, 2000 * Math.pow(2, retry++))); }
  function start() { wanted = true; open(); }
  function stop() { wanted = false; since = 0; ev.length = 0; if (timer) { clearTimeout(timer); timer = null; } if (ws) { const w = ws; ws = null; try { w.close(); } catch (e) { /* déjà fermé */ } } }
  // Total liquidé sur la fenêtre demandée, pour une crypto ou pour tout le marché.
  function stats(symbol, ms) {
    const now = Date.now(), from = now - ms, out = { longs: 0, shorts: 0, n: 0, span: since ? Math.min(ms, now - since) : 0 };
    for (const e of ev) if (e.t >= from && (!symbol || e.s === symbol)) { if (e.long) out.longs += e.usd; else out.shorts += e.usd; out.n++; }
    return out;
  }
  return { start, stop, stats, live: () => !!ws && ws.readyState === 1 };
})();

// Liste des cryptos négociables, de la plus échangée à la moins échangée.
let symCache = { t: 0, v: null };
async function symbols() {
  if (symCache.v && Date.now() - symCache.t < 300000) return symCache.v;
  const all = await get('/fapi/v1/ticker/24hr', 15000);
  const v = all.filter(x => /^[A-Z0-9]+USDT$/.test(x.symbol) && +x.quoteVolume > 0 && Date.now() - +x.closeTime < 3 * 86400000)
    .map(x => ({ symbol: x.symbol, last: +x.lastPrice, chgPct: +x.priceChangePercent, quoteVol: +x.quoteVolume }))
    .sort((a, b) => b.quoteVol - a.quoteVol);
  symCache = { t: Date.now(), v };
  return v;
}
async function quote(symbol) {
  const p = await get('/fapi/v1/premiumIndex?symbol=' + symbol, 6000);
  return { price: +p.markPrice, time: +p.time };
}

root.VigieData = { load, symbols, quote, mood, news, newsFor, announcements, contract, calendar, calendarState, veille, venues, context, liq };
})(typeof globalThis !== 'undefined' ? globalThis : this);
