/* Vigie — connexion à Binance (marché des contrats perpétuels).
   Données publiques uniquement : aucune clé, aucun compte, rien n'est envoyé ailleurs. */
(function (root) {
'use strict';
const base = () => root.VIGIE_BASE || 'https://fapi.binance.com';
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
async function load(symbol, opt) {
  opt = opt || {};
  const isBtc = symbol === 'BTCUSDT';
  const q = '?symbol=' + symbol;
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
    ann: opt.light ? Promise.resolve(null) : soft(within(annFor(symbol), 2000)),
    cal: soft(within(calendar(), 2000))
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
  return {
    symbol, now: r.prem && r.prem.time ? +r.prem.time : Date.now(), price,
    k: { '15m': r.k15, '1h': r.k1, '4h': r.k4, '1d': r.kd }, btc: r.btc,
    funding,
    oi: num(r.oi).map(x => ({ t: +x.timestamp, q: +x.sumOpenInterest })),
    ls: num(r.ls).map(x => ({ t: +x.timestamp, long: +x.longAccount })),
    top: num(r.top).map(x => ({ t: +x.timestamp, long: +x.longAccount })),
    taker: num(r.taker).map(x => ({ t: +x.timestamp, buy: +x.buyVol, sell: +x.sellVol })),
    t24,
    book: r.book && r.book.bids ? { bids: r.book.bids.map(x => [+x[0], +x[1]]), asks: r.book.asks.map(x => [+x[0], +x[1]]) } : null,
    contract: r.contract || null, ann: r.ann || [], cal: r.cal || []
  };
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
function contracts() {
  return cached('contracts', 12 * 3600000, async () => {
    const j = await get('/fapi/v1/exchangeInfo', 12000), m = {};
    for (const s of j.symbols || []) if (s.contractType === 'PERPETUAL') m[s.symbol] = { status: s.status, deliveryDate: +s.deliveryDate, onboardDate: +s.onboardDate };
    return m;
  });
}
async function contract(symbol) { const m = await contracts(); return m[symbol] || null; }
// Annonces officielles de Binance (nouveaux contrats, retraits, maintenance).
function announcements() {
  return cached('ann', 20 * 60000, async () => {
    const j = await ext('https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=20', 6000), out = [];
    for (const c of (j.data && j.data.catalogs) || []) {
      if (![48, 161, 49, 157].includes(+c.catalogId)) continue;
      for (const a of c.articles || []) out.push({ title: String(a.title || '').trim(), date: +a.releaseDate, cat: +c.catalogId, link: 'https://www.binance.com/fr/support/announcement/' + a.code });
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
const veilleUrl = () => root.VIGIE_VEILLE || 'https://raw.githubusercontent.com/DenisSilvestre23/vigie/main/donnees/veille.json';
function veille() { return cached('veille', 15 * 60000, () => ext(veilleUrl(), 6000)); }
async function calendar() {
  const v = await veille();
  return ((v && v.calendrier) || []).filter(e => e && isFinite(+e.t) && e.titre).map(e => ({ t: +e.t, titre: String(e.titre) })).sort((a, b) => a.t - b.t);
}
// Actualités crypto en français (Cryptoast, Journal du Coin) : d'abord la veille, sinon le service gratuit rss2json.
const FEEDS = [['Cryptoast', 'https://cryptoast.fr/feed/'], ['Journal du Coin', 'https://journalducoin.com/feed/']];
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

root.VigieData = { load, symbols, quote, mood, news, newsFor, announcements, contract, calendar, veille };
})(typeof globalThis !== 'undefined' ? globalThis : this);
