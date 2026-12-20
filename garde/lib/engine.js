/* Vigie — moteur d'analyse.
   Fonctions pures : aucune connexion réseau, aucun affichage.
   Tout ce que l'écran montre est calculé ici, à partir des données Binance. */
(function (root) {
'use strict';

// ---------- petits outils ----------
const last = a => a[a.length - 1];
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const NBSP = decodeURIComponent('%C2%A0');   // espace insécable

function fr(n, dec) {                       // 12345.678 -> "12 345.68" : point décimal, comme sur Binance
  if (!isFinite(n)) return '–';
  const s = Math.abs(n).toFixed(dec), neg = n < 0 && +s !== 0;          // pas de « −0 » : un nombre arrondi à zéro s'écrit sans signe
  const [i, d] = s.split('.');
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return (neg ? '−' : '') + g + (d ? '.' + d : '');
}
function fmtPrice(p) {
  if (!isFinite(p)) return '–';
  const a = Math.abs(p);
  const dec = a >= 10000 ? 0 : a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.1 ? 4 : a >= 0.01 ? 5 : a >= 0.001 ? 6 : 8;
  return fr(p, dec);
}
const fmtPct = (x, dec) => { const d = dec == null ? 1 : dec; return (+(x * 100).toFixed(d) > 0 ? '+' : '') + fr(x * 100, d) + NBSP + '%'; };
const fmtAbsPct = (x, dec) => fr(Math.abs(x) * 100, dec == null ? 1 : dec) + NBSP + '%';
function fmtUsd(x) {
  const a = Math.abs(x);
  const r = a >= 2000 ? Math.round(x / 100) * 100 : a >= 200 ? Math.round(x / 10) * 10 : Math.round(x);
  return fr(r, 0) + NBSP + '$';
}
function fmtVol(x) {
  if (x >= 1e9) return fr(x / 1e9, 1) + NBSP + 'Md$';
  if (x >= 1e6) return fr(x / 1e6, x >= 1e7 ? 0 : 1) + NBSP + 'M$';
  return fr(x / 1e3, 0) + NBSP + 'k$';
}
const coinName = s => String(s || '').replace(/USDT$/, '');
const liste = a => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' et ' + a[a.length - 1]);

// ---------- indicateurs ----------
function ema(v, n) {
  const out = new Array(v.length).fill(NaN);
  if (v.length < n) return out;
  let e = 0; for (let i = 0; i < n; i++) e += v[i];
  e /= n; out[n - 1] = e;
  const k = 2 / (n + 1);
  for (let i = n; i < v.length; i++) { e = v[i] * k + e * (1 - k); out[i] = e; }
  return out;
}
function rsi(c, n) {
  n = n || 14;
  const out = new Array(c.length).fill(NaN);
  if (c.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    g = (g * (n - 1) + (d > 0 ? d : 0)) / n;
    l = (l * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
function trueRange(h, l, c) {
  const tr = new Array(h.length);
  tr[0] = h[0] - l[0];
  for (let i = 1; i < h.length; i++) tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  return tr;
}
function atr(h, l, c, n) {
  n = n || 14;
  const out = new Array(h.length).fill(NaN);
  if (h.length < n) return out;
  const tr = trueRange(h, l, c);
  let a = 0; for (let i = 0; i < n; i++) a += tr[i];
  a /= n; out[n - 1] = a;
  for (let i = n; i < h.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}
function adx(h, l, c, n) {
  n = n || 14;
  const N = h.length, out = new Array(N).fill(NaN);
  if (N < 2 * n + 1) return out;
  const tr = trueRange(h, l, c), pdm = new Array(N).fill(0), mdm = new Array(N).fill(0);
  for (let i = 1; i < N; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }
  let sTR = 0, sP = 0, sM = 0;
  for (let i = 1; i <= n; i++) { sTR += tr[i]; sP += pdm[i]; sM += mdm[i]; }
  const dx = new Array(N).fill(NaN);
  const calc = i => {
    const pdi = sTR ? 100 * sP / sTR : 0, mdi = sTR ? 100 * sM / sTR : 0;
    dx[i] = pdi + mdi ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0;
  };
  calc(n);
  for (let i = n + 1; i < N; i++) {
    sTR = sTR - sTR / n + tr[i]; sP = sP - sP / n + pdm[i]; sM = sM - sM / n + mdm[i];
    calc(i);
  }
  let a = 0; for (let i = n; i < 2 * n; i++) a += dx[i];
  a /= n; out[2 * n - 1] = a;
  for (let i = 2 * n; i < N; i++) { a = (a * (n - 1) + dx[i]) / n; out[i] = a; }
  return out;
}
// Sommets et creux marquants : un sommet est plus haut que les k bougies de chaque côté.
function pivots(h, l, k) {
  const highs = [], lows = [];
  for (let i = k; i < h.length - k; i++) {
    let isH = true, isL = true;
    for (let j = 1; j <= k; j++) {
      if (!(h[i] > h[i - j]) || !(h[i] >= h[i + j])) isH = false;
      if (!(l[i] < l[i - j]) || !(l[i] <= l[i + j])) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push({ i, p: h[i] });
    if (isL) lows.push({ i, p: l[i] });
  }
  return { highs, lows };
}

// ---------- bougies ----------
function parseKlines(raw) {
  const K = { t: [], o: [], h: [], l: [], c: [], v: [], qv: [], ct: [] };
  for (const r of raw || []) {
    K.t.push(+r[0]); K.o.push(+r[1]); K.h.push(+r[2]); K.l.push(+r[3]); K.c.push(+r[4]);
    K.v.push(+r[5]); K.ct.push(+r[6]); K.qv.push(+r[7]);
  }
  return K;
}
// On ne garde que les bougies terminées : une bougie en cours donne de faux signaux.
function closedOnly(K, now) {
  if (!K || !K.t.length) return K;
  let n = K.t.length;
  while (n > 0 && K.ct[n - 1] > now) n--;
  if (n === K.t.length) return K;
  const out = {}; for (const key of Object.keys(K)) out[key] = K[key].slice(0, n);
  return out;
}

// ---------- tendance ----------
const TF_NAME = { '15m': '15 min', '1h': '1 h', '4h': '4 h', '1d': 'jour' };
const TF_PROSE = { '15m': '15 min', '1h': '1 h', '4h': '4 h', '1d': 'journalière' };
const echelles = tfs => (tfs.length === 1 ? 'à l\'échelle ' : 'aux échelles ') + liste(tfs.map(tf => TF_PROSE[tf]));
function trendTF(K) {
  if (!K || K.c.length < 55) return null;
  const c = K.c, n = c.length;
  const e20 = ema(c, 20), e50 = ema(c, 50), a = atr(K.h, K.l, c, 14), r = rsi(c, 14), dx = adx(K.h, K.l, c, 14);
  const A = a[n - 1] || 1e-12;
  const slopeRaw = (e50[n - 1] - e50[n - 6]) / A;
  const slope = slopeRaw > 0.15 ? 1 : slopeRaw < -0.15 ? -1 : 0;
  const from = Math.max(0, n - 120);
  const pv = pivots(K.h.slice(from), K.l.slice(from), 3);
  let struct = 0;
  if (pv.highs.length >= 2 && pv.lows.length >= 2) {
    const hh = pv.highs[pv.highs.length - 1].p > pv.highs[pv.highs.length - 2].p;
    const hl = pv.lows[pv.lows.length - 1].p > pv.lows[pv.lows.length - 2].p;
    struct = hh && hl ? 1 : !hh && !hl ? -1 : 0;
  }
  const raw = (c[n - 1] > e20[n - 1] ? 1 : -1) + (e20[n - 1] > e50[n - 1] ? 1 : -1) + slope + struct;
  return { score: raw / 4, e20: e20[n - 1], e50: e50[n - 1], atr: A, rsi: r[n - 1], adx: dx[n - 1], close: c[n - 1], struct, slope };
}
function trendLabel(s) {
  if (s >= 0.6) return 'hausse nette';
  if (s >= 0.25) return 'plutôt en hausse';
  if (s > -0.25) return 'sans direction';
  if (s > -0.6) return 'plutôt en baisse';
  return 'baisse nette';
}
function trendSet(ks, weights) {
  const tfs = {}; let sum = 0, w = 0;
  for (const tf of Object.keys(weights)) {
    const t = trendTF(ks && ks[tf]);
    tfs[tf] = t;
    if (t) { sum += t.score * weights[tf]; w += weights[tf]; }
  }
  const score = w ? sum / w : 0;
  return { score, label: trendLabel(score), tfs, coverage: w };
}
// Rejeu de l'historique : ce sont les tendances 1 h et 4 h de la crypto qui séparent le mieux gagnants et perdants.
const W_COIN = { '4h': 0.40, '1h': 0.40, '15m': 0.10, '1d': 0.10 };
const W_BTC = { '4h': 0.60, '1d': 0.40 };
const TF_ORDER = ['15m', '1h', '4h', '1d'];

// ---------- niveaux ----------
function buildLevels(ks, price, A, t24) {
  const L = [];
  const add = (p, src, w) => { if (isFinite(p) && p > 0) L.push({ p, src, w }); };
  const k1 = ks['1h'], k4 = ks['4h'], kd = ks['1d'];
  if (k1 && k1.c.length > 20) {
    const from = Math.max(0, k1.c.length - 200);
    const pv = pivots(k1.h.slice(from), k1.l.slice(from), 3);
    pv.highs.forEach(x => add(x.p, 'sommet récent (1 h)', 1));
    pv.lows.forEach(x => add(x.p, 'creux récent (1 h)', 1));
  }
  if (k4 && k4.c.length > 20) {
    const from = Math.max(0, k4.c.length - 150);
    const pv = pivots(k4.h.slice(from), k4.l.slice(from), 2);
    pv.highs.forEach(x => add(x.p, 'sommet marquant (4 h)', 2));
    pv.lows.forEach(x => add(x.p, 'creux marquant (4 h)', 2));
  }
  if (kd && kd.c.length >= 2) {
    const n = kd.c.length;
    add(kd.h[n - 1], 'plus haut de la veille', 2); add(kd.l[n - 1], 'plus bas de la veille', 2);
    const mm = d => ({ hi: Math.max.apply(null, kd.h.slice(-d)), lo: Math.min.apply(null, kd.l.slice(-d)) });
    if (n >= 7) { const m = mm(7); add(m.hi, 'plus haut de 7 jours', 3); add(m.lo, 'plus bas de 7 jours', 3); }
    if (n >= 30) { const m = mm(30); add(m.hi, 'plus haut de 30 jours', 3); add(m.lo, 'plus bas de 30 jours', 3); }
  }
  if (t24) { add(t24.high, 'plus haut de 24 h', 2); add(t24.low, 'plus bas de 24 h', 2); }
  L.sort((a, b) => a.p - b.p);
  const tol = 0.4 * A, groups = [];
  for (const x of L) {
    const g = last(groups);
    if (g && x.p - g.hi <= tol) { g.items.push(x); g.hi = x.p; } else groups.push({ items: [x], hi: x.p });
  }
  const levels = groups.map(g => {
    let w = 0, pw = 0, best = g.items[0];
    for (const x of g.items) { w += x.w; pw += x.p * x.w; if (x.w > best.w) best = x; }
    return { p: pw / w, src: best.src, w, n: g.items.length };
  });
  const dist = x => Object.assign(x, { dist: Math.abs(x.p - price), distPct: Math.abs(x.p - price) / price });
  return {
    res: levels.filter(x => x.p > price * 1.0002).map(dist),
    sup: levels.filter(x => x.p < price * 0.9998).map(dist).reverse()
  };
}

// ---------- foule : ce que font les autres traders ----------
function crowdFacts(inp, k1h) {
  const f = {};
  if (inp.funding && isFinite(inp.funding.last)) {
    const H = inp.funding.intervalH || 8;
    f.fund8h = inp.funding.last * 8 / H; f.fundH = H;
  }
  if (inp.oi && inp.oi.length >= 25) {
    const a = inp.oi[inp.oi.length - 25].q, b = last(inp.oi).q;
    if (a > 0) f.oiChg24 = b / a - 1;
  }
  if (k1h && k1h.c.length >= 25) f.pxChg24 = last(k1h.c) / k1h.c[k1h.c.length - 25] - 1;
  if (inp.ls && inp.ls.length) {
    const cur = last(inp.ls).long; f.lsLong = cur;
    if (inp.ls.length >= 48) {
      let below = 0; for (const x of inp.ls) if (x.long < cur) below++;
      f.lsRank = below / (inp.ls.length - 1);
    }
  }
  if (inp.top && inp.top.length) f.topLong = last(inp.top).long;
  if (inp.taker && inp.taker.length) {
    const s = inp.taker.slice(-3); let buy = 0, sell = 0;
    for (const x of s) { buy += x.buy; sell += x.sell; }
    if (sell > 0 && buy > 0) f.taker3h = buy / sell;
  }
  return f;
}

// ---------- liquidité ----------
function slippage(book, side, usd) {      // side : +1 achat (on consomme les vendeurs), −1 vente
  if (!book || !book.bids || !book.asks || !book.bids.length || !book.asks.length) return null;
  const mid = (book.bids[0][0] + book.asks[0][0]) / 2;
  const lv = side > 0 ? book.asks : book.bids;
  let left = usd, cost = 0, qty = 0;
  for (const [p, q] of lv) {
    const take = Math.min(left, p * q);
    cost += take; qty += take / p; left -= take;
    if (left <= 1e-9) break;
  }
  if (qty === 0) return null;
  const avg = cost / qty;
  return { pct: Math.abs(avg - mid) / mid, partial: left > 1e-9 };
}

// ---------- analyse d'un sens (achat ou vente) ----------
function analyzeSide(d, ctx, opts) {
  const { price, sym, coin, btc, A, t1h, t15, t4h, levels, cf, inp, leaving, macro } = ctx;
  const S = d > 0 ? 'achat' : 'vente';
  const acheter = d > 0;
  const B = { trend: [], timing: [], crowd: [], room: [], liq: [], profile: [] };
  const push = (blk, pts, text) => B[blk].push({ pts, text, block: blk });

  // 1. Tendance
  const combined = btc ? 0.8 * coin.score + 0.2 * btc.score : coin.score;
  const a = d * combined;
  const agree = TF_ORDER.filter(tf => coin.tfs[tf] && d * coin.tfs[tf].score >= 0.5);
  const against = TF_ORDER.filter(tf => coin.tfs[tf] && d * coin.tfs[tf].score <= -0.5);
  const dirWord = acheter ? 'hausse' : 'baisse', oppWord = acheter ? 'baisse' : 'hausse';
  const tPts = Math.round(d * coin.score * (btc ? 20 : 25));
  if (d * coin.score >= 0.5) push('trend', tPts, `${sym} est en ${dirWord} ${echelles(agree)} : tu ${acheter ? 'achètes' : 'vends'} dans le sens du marché.`);
  else if (d * coin.score >= 0.2) push('trend', tPts, `${sym} penche à la ${dirWord}, sans tendance franche.`);
  else if (d * coin.score > -0.2) push('trend', tPts, `${sym} n'a pas de tendance claire : les faux départs sont fréquents.`);
  else if (d * coin.score > -0.5) push('trend', tPts, `${sym} penche à la ${oppWord} : ton ${S} va plutôt contre le marché.`);
  else push('trend', tPts, `Tu ${acheter ? 'achètes' : 'vends'} contre une ${oppWord} nette de ${sym} (${echelles(against)}).`);
  if (btc) {
    const bPts = Math.round(d * btc.score * 5), b = d * btc.score;
    if (b >= 0.4) push('trend', bPts, `Le Bitcoin est aussi en ${dirWord} : tout le marché pousse dans ton sens.`);
    else if (b <= -0.4) push('trend', bPts, `Le Bitcoin est en ${oppWord} : il tire le marché contre ton ${S}.`);
    else push('trend', bPts, `Le Bitcoin n'aide ni ne gêne (${btc.label}).`);
  }

  // 2. Moment d'entrée
  let x = null, r = null;
  if (t1h) {
    x = d * (price - t1h.e20) / A;                    // > 0 : le prix a déjà couru dans mon sens
    r = acheter ? t1h.rsi : 100 - t1h.rsi;            // élevé : marché déjà tendu dans mon sens
    const rsiTxt = Math.round(t1h.rsi);
    if (x >= 2.5) push('timing', -3, `Le prix est déjà à ${fr(x, 1)} fois son mouvement horaire moyen ${acheter ? 'au-dessus' : 'en dessous'} de sa moyenne : tu arrives tard.`);
    else if (x >= 1.5) push('timing', -1, `Le prix s'est déjà éloigné de sa moyenne horaire : l'entrée est tardive.`);
    else if (x >= -1 && x <= 0.6 && a >= 0.2) push('timing', 3, `Le prix est revenu près de sa moyenne horaire : c'est là qu'on entre dans une tendance, pas ${acheter ? 'au sommet' : 'au fond du trou'}.`);
    else if (x < -1.5) push('timing', -2, `Un mouvement de ${oppWord} puissant est en cours sur 1 h : attends qu'il s'essouffle.`);
    if (r >= 75) push('timing', -2, `Marché déjà très ${acheter ? 'suracheté' : 'survendu'} sur 1 h (indice de force à ${rsiTxt}) : les ${acheter ? 'replis' : 'rebonds'} partent souvent d'ici.`);
    else if (r >= 68) push('timing', -1, `Marché ${acheter ? 'suracheté' : 'survendu'} sur 1 h (indice de force à ${rsiTxt}).`);
    else if (r <= 35 && a >= 0.2) push('timing', 2, `Le ${acheter ? 'repli' : 'rebond'} s'essouffle (indice de force à ${rsiTxt}) dans une tendance à la ${dirWord} : bon moment pour un ${acheter ? 'acheteur' : 'vendeur'}.`);
  }
  if (t4h) {
    const r4 = acheter ? t4h.rsi : 100 - t4h.rsi;
    if (r4 >= 78) push('timing', -2, `Même sur 4 h, le marché est à l'extrême (indice de force à ${Math.round(t4h.rsi)}).`);
  }
  if (t15) {
    const s15 = d * t15.score;
    if (s15 >= 0.5) push('timing', 2, `Le très court terme (15 min) repart dans ton sens.`);
    else if (s15 <= -0.5) push('timing', -2, `Le très court terme (15 min) va encore contre toi : attends qu'il se retourne.`);
  }

  // 3. Foule
  let myPay = null, crowdRisk = 0;
  if (cf.fund8h != null) {
    myPay = acheter ? cf.fund8h : -cf.fund8h;
    const camp = acheter ? 'acheteurs' : 'vendeurs';
    if (myPay >= 0.0008) push('crowd', -8, `Les ${camp} paient cher pour rester en position (${fmtAbsPct(cf.fund8h, 3)} par 8 h) : ton camp est surchargé, terrain des retournements violents.`);
    else if (myPay >= 0.0003) push('crowd', -4, `Les ${camp} paient pour rester en position (${fmtAbsPct(cf.fund8h, 3)} par 8 h) : ton camp commence à être chargé.`);
    else if (myPay <= -0.0003) push('crowd', 3, `Tu es payé pour tenir la position : c'est le camp d'en face qui est surchargé.`);
    crowdRisk += clamp(myPay / 0.001, 0, 1) * 40;
  }
  if (cf.lsLong != null && cf.lsRank != null) {
    const myShare = acheter ? cf.lsLong : 1 - cf.lsLong;
    const myRank = acheter ? cf.lsRank : 1 - cf.lsRank;     // proche de 1 : mon camp plus fourni que d'habitude
    const camp = acheter ? 'acheteurs' : 'vendeurs';
    if (myRank >= 0.85 && myShare >= (acheter ? 0.65 : 0.45)) {
      push('crowd', -5, `${Math.round(myShare * 100)}${NBSP}% des comptes sont ${camp}, plus que d'habitude : quand tout le monde est du même côté, le marché part souvent à l'opposé.`);
      crowdRisk += 25;
    } else if (myRank <= 0.15) {
      push('crowd', 3, `Peu de comptes sont ${camp} en ce moment (${Math.round(myShare * 100)}${NBSP}%) : si ceux d'en face doivent couper, ça pousse dans ton sens.`);
    } else crowdRisk += clamp((myRank - 0.5) * 2, 0, 1) * 12;
  }
  if (cf.oiChg24 != null && cf.pxChg24 != null) {
    const mv = d * cf.pxChg24, oi = cf.oiChg24;
    if (oi >= 0.07 && mv >= 0.02) push('crowd', 3, `De nouvelles positions s'ouvrent dans ton sens (${fmtPct(oi, 0)} de positions ouvertes en 24 h).`);
    else if (oi >= 0.07 && mv <= -0.02) push('crowd', -4, `De nouvelles positions alimentent le mouvement contre toi (${fmtPct(oi, 0)} de positions ouvertes en 24 h).`);
    else if (oi <= -0.07 && mv >= 0.02) push('crowd', -2, `Le mouvement dans ton sens vient surtout de positions qui se ferment : il peut s'épuiser.`);
    else if (oi <= -0.07 && mv <= -0.02) push('crowd', 2, `Le mouvement contre toi vient de positions qui se ferment, pas de nouveaux entrants : il peut s'épuiser.`);
  }
  if (cf.taker3h != null) {
    const tk = acheter ? cf.taker3h : 1 / cf.taker3h;
    if (tk >= 1.15) push('crowd', 2, `Depuis 3 h, les ordres pressés vont dans ton sens.`);
    else if (tk <= 0.87) push('crowd', -3, `Depuis 3 h, les ordres pressés vont contre toi.`);
  }
  if (r != null) crowdRisk += clamp((r - 50) / 30, 0, 1) * 20;
  if (x != null) crowdRisk += clamp(x / 3, 0, 1) * 15;
  crowdRisk = Math.round(clamp(crowdRisk, 0, 100));

  // 4. Plan : stop, taille, sortie
  const ahead = acheter ? levels.res : levels.sup;       // obstacles sur le chemin
  // Stop : à 2 fois le mouvement horaire moyen.
  // (Rejeu d'un an sur 15 cryptos, décembre 2026 : le stop serré derrière le premier niveau sautait deux fois sur trois.
  //  À 2 fois le mouvement, moins de sorties pour rien et un résultat positif sur les 4 trimestres ; le caler derrière un niveau n'apportait rien de plus.)
  const stop = price - d * 2 * A, stopWhy = `à 2 fois le mouvement moyen d'une heure`;
  const risk = Math.abs(stop - price), stopPct = risk / price;
  const fee = 2 * (opts.feeRate != null ? opts.feeRate : 0.0005);
  const strong = ahead.filter(l => l.w >= 2);            // un simple creux horaire n'est pas un obstacle
  const first = strong[0] || null;
  const roomR = first ? first.dist / risk : Infinity;
  // Pas d'objectif de prix : dans le même rejeu, sortir au premier obstacle coupait les gagnants et rendait le plan perdant ;
  // garder la position le rendait gagnant. Le premier obstacle reste un simple repère.
  // Sortie (rejeu de trois ans, décembre 2026, net de frais, de financement et de glissement) : sortir au feu rouge coupait les gagnants (+0,12 R par trade) ;
  // ne sortir que lorsque la tendance du jour passe contre la position donnait +0,71 R, mieux sur chacune des trois années et sur les 15 cryptos.
  // Feu vert et trade fermé dans la journée (rejeu de trois ans, 15 décembre 2026, outils/banc-jour.js) : le feu vert ne donne aucun avantage à un trade fermé en 24 h
  // (−0,01 R net), ni en 8 h, ni en 4 h, quel que soit le stop. L'avantage vient de la durée : +0,05 R gardé 3 jours au plus, +0,11 R une semaine, +0,25 R deux semaines, +0,74 R sans limite.
  // Entrer plus tôt (départ de la tendance 1 h, 15 min et 1 h alignés, note à 55 ou 60) ne change rien : entre +0,64 et +0,75 R avec la même sortie. Le seuil du feu vert n'a donc pas été touché.
  const maxLoss = opts.maxLoss || 150, usual = opts.usualSize || 10000;
  const ideal = maxLoss / (stopPct + fee);
  const capped = ideal > usual;                         // jamais plus gros que sa taille habituelle
  const size = capped ? usual : ideal;
  // Palier (version 4.12) : le prix où la position a gagné deux fois la distance du stop. Rejoué le 20 décembre 2026 sur trois ans et 30 cryptos,
  // dont 15 que Vigie n'avait jamais vues (outils/banc-30.js) : 35 % des trades pris au feu vert y arrivent (délai médian 19 heures), et 28 % de ceux
  // qui finissent au stop y étaient d'abord passés. Encaisser la moitié à ce palier et laisser courir le reste : 35 % de trades gagnants au lieu de 11 %,
  // plus longue série de pertes 27 au lieu de 149, pire creux 195 R au lieu de 362 R, mais gain moyen +0,20 R au lieu de +0,39 R.
  // Même rendement par unité de creux : c'est un choix de confort, pas un gain. Le plan le propose, il ne l'impose pas.
  const plan = {
    entry: price, stop, stopPct, stopWhy, obst: first ? { p: first.p, src: first.src, r: roomR } : null, roomR, size, capped, lossAtStop: size * (stopPct + fee), maxLoss,
    usualSize: usual, usualLoss: usual * (stopPct + fee), fees: size * fee,
    palier: price + d * 2 * Math.abs(price - stop), palierGain: 2 * size * stopPct
  };
  const obst = acheter ? 'résistance' : 'support';
  if (!first) push('room', 0, `Aucun niveau marquant devant : le prix est en terrain dégagé.`);
  else push('room', 0, `Premier ${obst} marquant : ${fmtPrice(first.p)} (${first.src}), à ${fr(roomR, 1)} fois la distance de ton stop.`);

  // 5. Liquidité
  const vol = inp.t24 ? inp.t24.quoteVol : null;
  if (vol != null) {
    if (vol < 15e6) push('liq', -9, `Crypto peu échangée (${fmtVol(vol)} par jour) : mèches, écarts de prix, sorties difficiles.`);
    else if (vol < 50e6) push('liq', -4, `Crypto moyennement échangée (${fmtVol(vol)} par jour) : les mouvements y sont plus brutaux.`);
  }
  const slip = slippage(inp.book, d, usual);
  if (slip && (slip.pct >= 0.0015 || slip.partial)) push('liq', -3, `Un ordre au marché de ${fmtUsd(usual)} décale le prix d'environ ${fmtAbsPct(slip.pct, 2)}${slip.partial ? ' ou plus' : ''}.`);
  if (A / price >= 0.025) push('liq', -2, `Très nerveux en ce moment : environ ${fmtAbsPct(A / price)} de mouvement par heure.`);

  // 6. Son historique
  const P = opts.profile;
  if (P && P.bySide) {
    const sideKey = acheter ? 'LONG' : 'SHORT';
    const ss = P.bySymbolSide && P.bySymbolSide[inp.symbol + '|' + sideKey];
    const sy = P.bySymbol && P.bySymbol[inp.symbol];
    const st = ss && ss.n >= 8 ? ss : P.bySide[sideKey];
    const sur = ss && ss.n >= 8 ? ` sur ${sym}` : '';
    const mot = acheter ? 'achats' : 'ventes';
    if (st && st.n >= 8) {      // information seulement, sans point : un mois d'historique reflète surtout le sens du marché de ce mois-là
      if (st.net < 0 && st.win < 0.4) push('profile', 0, `Dans ton historique, tes ${mot}${sur} perdent : ${Math.round(st.win * 100)}${NBSP}% de gagnants sur ${st.n} trades.`);
      else if (st.net > 0 && st.win >= 0.5) push('profile', 0, `Dans ton historique, tes ${mot}${sur} gagnent : ${Math.round(st.win * 100)}${NBSP}% de gagnants sur ${st.n} trades.`);
    }
    if ((!sy || sy.n < 3) && P.rare && P.rare.net < 0) push('profile', -3, `Tu connais peu ${sym} : les cryptos que tu as tradées une ou deux fois t'ont coûté ${fmtUsd(Math.abs(P.rare.net))} au total.`);
  }

  // Note finale
  const lim = { trend: [-25, 25], timing: [-5, 5], crowd: [-15, 10], room: [0, 0], liq: [-13, 0], profile: [-3, 0] };
  const pts = {}; let score = 50;
  for (const k of Object.keys(B)) { pts[k] = clamp(B[k].reduce((s, l) => s + l.pts, 0), lim[k][0], lim[k][1]); score += pts[k]; }
  if (a <= -0.5) score = Math.min(score, 40);
  // Contre la tendance du jour, pas de feu vert. (Rejeu d'un an : ces feux verts-là perdaient sur les deux moitiés de l'année, les autres gagnaient.)
  const jour = coin.tfs['1d'], contreJour = !!jour && d * jour.score <= -0.25, bride = contreJour && score > 60;
  if (contreJour) score = Math.min(score, 60);
  if (vol != null && vol < 5e6) score = Math.min(score, 40);
  if (crowdRisk >= 75) score = Math.min(score, 55);
  if (leaving) score = Math.min(score, 40);                 // on n'ouvre pas de position sur un contrat qui ferme
  const waitMacro = macro && score >= 65;                    // on n'ouvre pas de position juste avant une grande annonce
  if (macro) score = Math.min(score, 60);
  score = Math.round(clamp(score, 0, 100));
  const verdict = score >= 65 ? 'vert' : score >= 45 ? 'orange' : 'rouge';
  let title, advice;
  if (verdict === 'vert') { title = 'Conditions favorables'; advice = `Les conditions sont réunies pour un${acheter ? ' achat' : 'e vente'}. Tiens-toi au plan, et garde la position tant que la tendance du jour tient.`; }
  else if (waitMacro) { title = 'Annonce imminente'; advice = `Laisse passer l'annonce avant d'ouvrir un${acheter ? ' achat' : 'e vente'}.`; }
  else if (verdict === 'orange') {
    title = bride ? 'Contre la tendance du jour' : pts.trend < 8 ? 'Pas de tendance nette' : pts.crowd <= -5 ? 'Camp surchargé' : pts.liq <= -9 ? 'Marché trop mince' : pts.liq <= -4 ? 'Volume moyen' : pts.timing <= -3 ? 'Bon sens, moment discutable' : 'Conditions moyennes';
    advice = bride ? `Le court terme va dans ton sens, mais pas la tendance du jour : au mieux un ${acheter ? 'rebond' : 'repli'} passager. Attends que le jour se retourne, ou divise ta taille par deux.`
      : 'Attends un meilleur moment, ou divise ta taille par deux.';
  } else { title = a <= -0.2 ? 'Contre la tendance' : 'Conditions défavorables'; advice = 'Rien ne presse : passe ton tour sur ce trade.'; }
  const all = [].concat(B.trend, B.timing, B.crowd, B.room, B.liq, B.profile);
  const reasons = all.filter(l => l.pts !== 0).sort((p, q) => Math.abs(q.pts) - Math.abs(p.pts)).slice(0, 3);
  // Signal de sortie d'une position ouverte dans ce sens : la tendance du jour est passée contre elle. Sans historique journalier suffisant, on retombe sur le feu rouge.
  const jourSens = jour ? d * jour.score : null, exit = jour ? contreJour : verdict === 'rouge';
  return { dir: d, score, verdict, title, advice, reasons, blocks: B, pts, plan, crowdRisk, align: a, exit, jourSens };
}

// Le sens à afficher dans une liste : aucun quand rien n'est net (meilleur sens orange et faible).
function clearSide(long, short, best) {
  if (!best) return null;
  const b = best === 'long' ? long : short;
  return b.verdict === 'vert' || b.score >= 55 ? best : null;
}

// ---------- analyse complète ----------
function analyze(inp, opts) {
  opts = opts || {};
  const now = inp.now || Date.now();
  const ks = {}; for (const tf of Object.keys(inp.k || {})) ks[tf] = closedOnly(inp.k[tf], now);
  const bk = inp.btc ? {} : null;
  if (bk) for (const tf of Object.keys(inp.btc)) bk[tf] = closedOnly(inp.btc[tf], now);
  const coin = trendSet(ks, W_COIN);
  const btc = bk ? trendSet(bk, W_BTC) : null;
  const backdrop = btc || (inp.symbol === 'BTCUSDT' ? trendSet(ks, W_BTC) : null);          // tendance de fond du Bitcoin, sur 4 h et 1 jour
  const t1h = coin.tfs['1h'], t15 = coin.tfs['15m'], t4h = coin.tfs['4h'];
  if (!t1h) return { ok: false, error: 'Pas assez d\'historique pour analyser cette crypto.' };
  const price = inp.price || t1h.close;
  const A = t1h.atr;
  const levels = buildLevels(ks, price, A, inp.t24);
  const cf = crowdFacts(inp, ks['1h']);
  const sym = coinName(inp.symbol);
  const events = contractEvents(inp, now);
  const leaving = events.some(e => e.code === 'delist' || e.code === 'closed');
  const macro = macroSoon(inp.cal, now);
  if (macro) events.push({ level: 'orange', code: 'macro', t: macro.t, text: macro.t > now
    ? `Annonce américaine dans ${Math.max(1, Math.round((macro.t - now) / 60000))}${NBSP}min, à ${heureFr(macro.t, opts.timezone)} : ${macro.titre}. Le marché peut bouger fort, dans un sens comme dans l'autre.`
    : `Annonce américaine publiée à ${heureFr(macro.t, opts.timezone)} : ${macro.titre}. Le marché digère encore la nouvelle.` });
  const ctx = { price, sym, coin, btc, A, t1h, t15, t4h, levels, cf, inp, leaving, macro: !!macro };
  const long = analyzeSide(1, ctx, opts), short = analyzeSide(-1, ctx, opts);
  const best = Math.max(long.score, short.score) < 45 ? null : long.score >= short.score ? 'long' : 'short';

  // Lecture du marché : le résumé d'analyste, indépendant du sens choisi
  const lecture = [];
  const names = TF_ORDER.filter(tf => coin.tfs[tf]);
  const up = names.filter(tf => coin.tfs[tf].score >= 0.5);
  const dn = names.filter(tf => coin.tfs[tf].score <= -0.5);
  if (dn.length && up.length) lecture.push(`${sym} est en baisse ${echelles(dn)} mais en hausse ${echelles(up)} : les échelles de temps se contredisent.`);
  else if (dn.length) lecture.push(`${sym} est en baisse ${echelles(dn)}.`);
  else if (up.length) lecture.push(`${sym} est en hausse ${echelles(up)}.`);
  else lecture.push(`${sym} n'a pas de direction nette en ce moment.`);
  if (btc) lecture.push(`Le Bitcoin, qui entraîne tout le marché, est ${btc.label === 'sans direction' ? 'sans direction' : 'en ' + btc.label.replace('plutôt en ', 'légère ')}.`);
  if (cf.fund8h != null) {
    if (cf.fund8h <= -0.0003) lecture.push(`Les vendeurs paient pour garder leurs positions : ils sont nombreux, un rebond brutal est possible.`);
    else if (cf.fund8h >= 0.0003) lecture.push(`Les acheteurs paient pour garder leurs positions : ils sont nombreux, une chute brutale est possible.`);
  }
  const ven = (inp.venues || []).filter(v => isFinite(v.rate8h));
  if (ven.length >= 2 && cf.fund8h != null) {
    const avg = ven.reduce((x, v) => x + v.rate8h, 0) / ven.length, noms = liste(ven.map(v => v.name));
    if (Math.abs(cf.fund8h) >= 0.0003 && avg * cf.fund8h > 0 && Math.abs(avg) >= 0.0002) lecture.push(`Même excès chez ${noms} : ce n'est pas propre à Binance.`);
    else if (Math.abs(cf.fund8h) >= 0.0003 && Math.abs(avg) < 0.0001) lecture.push(`Chez ${noms}, le financement est calme : l'excès est propre à Binance.`);
    else if (Math.abs(cf.fund8h) < 0.0001 && Math.abs(avg) >= 0.0003) lecture.push(`Chez ${noms}, les ${avg > 0 ? 'acheteurs' : 'vendeurs'} paient pour garder leurs positions : le camp est plus chargé qu'il n'y paraît chez Binance.`);
  }
  if (cf.oiChg24 != null && Math.abs(cf.oiChg24) >= 0.07) lecture.push(`Les positions ouvertes ont ${cf.oiChg24 > 0 ? 'augmenté' : 'diminué'} de ${fmtAbsPct(cf.oiChg24, 0)} en 24 h.`);
  if (levels.res[0] || levels.sup[0]) lecture.push(`${levels.res[0] ? 'Résistance la plus proche : ' + fmtPrice(levels.res[0].p) + '. ' : ''}${levels.sup[0] ? 'Support le plus proche : ' + fmtPrice(levels.sup[0].p) + '.' : ''}`.trim());

  const next = macro ? null : (inp.cal || []).filter(e => e.t > now && e.t - now < 18 * 3600000).sort((x, y) => x.t - y.t)[0];
  if (next) lecture.push(`Rendez-vous à ${heureFr(next.t, opts.timezone)} : ${next.titre}. Le marché peut bouger fort à ce moment-là.`);

  return {
    ok: true, symbol: inp.symbol, sym, price, now, coin, btc, atr1h: A, atrPct: A / price,
    levels, crowd: cf, vol24: inp.t24 ? inp.t24.quoteVol : null, chg24: inp.t24 ? inp.t24.chgPct : null,
    long, short, best: leaving ? null : best, clear: clearSide(long, short, leaving ? null : best), backdrop, venues: inp.venues || [], lecture, events,
    chart: { t: ks['1h'].t.slice(-72), c: ks['1h'].c.slice(-72) }
  };
}


// ---------- rendez-vous économiques ----------
function partsFr(ms, tz, o) {
  let f; try { f = new Intl.DateTimeFormat('fr-FR', Object.assign({ timeZone: tz || undefined }, o)); } catch (e) { f = new Intl.DateTimeFormat('fr-FR', o); }
  return f.formatToParts(new Date(ms)).reduce((m, x) => (m[x.type] = x.value, m), {});
}
function heureFr(ms, tz) {                  // "14 h 30", "20 h"
  const p = partsFr(ms, tz, { hour: '2-digit', minute: '2-digit', hour12: false });
  return (+p.hour % 24) + NBSP + 'h' + (p.minute === '00' ? '' : NBSP + p.minute);
}
function jourFr(ms, tz) {                   // "mercredi 9 décembre"
  const p = partsFr(ms, tz, { weekday: 'long', day: 'numeric', month: 'long' });
  return `${p.weekday} ${p.day} ${p.month}`;
}
function dayKey(ms, tz) { const p = partsFr(ms, tz, { year: 'numeric', month: '2-digit', day: '2-digit' }); return `${p.year}-${p.month}-${p.day}`; }
// Grande annonce toute proche : de 45 minutes avant à 15 minutes après.
function macroSoon(cal, now) {
  let best = null;
  for (const e of cal || []) { const dt = e.t - now; if (dt >= -15 * 60000 && dt <= 45 * 60000 && (!best || e.t < best.t)) best = e; }
  return best;
}

// ---------- bilan du compte : gains réalisés, frais, financement ----------
const CASH = /^(USDT|USDC|FDUSD|BUSD|BFUSD|USD1|TUSD)$/;       // monnaies comptées comme des dollars
function bilan(rows, now, tz) {
  const DAY = 86400000, mk = () => ({ pnl: 0, fees: 0, funding: 0, net: 0 });
  const d7 = mk(), d30 = mk(), byDay = {}, bySym = {};
  let autres = 0, n = 0;
  for (const r of rows || []) {
    const t = +r.time, v = +r.income;
    if (!isFinite(t) || !isFinite(v) || t > now || now - t > 30 * DAY) continue;
    const k = r.incomeType === 'REALIZED_PNL' ? 'pnl' : r.incomeType === 'COMMISSION' ? 'fees' : r.incomeType === 'FUNDING_FEE' ? 'funding' : null;
    if (!k) continue;
    if (r.asset && !CASH.test(r.asset)) { autres++; continue; }
    n++;
    d30[k] += v; d30.net += v;
    if (now - t <= 7 * DAY) { d7[k] += v; d7.net += v; }
    const dk = dayKey(t, tz); byDay[dk] = (byDay[dk] || 0) + v;
    if (r.symbol) bySym[r.symbol] = (bySym[r.symbol] || 0) + v;
  }
  const days = [];
  for (let i = 29; i >= 0; i--) { const dk = dayKey(now - i * DAY, tz); if (!days.length || days[days.length - 1].day !== dk) days.push({ day: dk, t: now - i * DAY, net: byDay[dk] || 0 }); }
  const act = days.filter(d => Math.abs(d.net) >= 0.005);
  const best = act.reduce((m, d) => (!m || d.net > m.net ? d : m), null), worst = act.reduce((m, d) => (!m || d.net < m.net ? d : m), null);
  const symbols = Object.keys(bySym).map(s => ({ symbol: s, net: bySym[s] })).sort((a, b) => b.net - a.net);
  return { n, d7, d30, days, best: best && best.net > 0 ? best : null, worst: worst && worst.net < 0 ? worst : null,
    up: act.filter(d => d.net > 0).length, down: act.filter(d => d.net < 0).length, symbols, autres };
}

// ---------- événements sur le contrat ----------
function dateFr(ms) { const d = new Date(ms); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'); }
function contractEvents(inp, now) {
  const ev = [], c = inp.contract;
  if (c) {
    if (c.status && c.status !== 'TRADING') ev.push({ level: 'rouge', code: 'closed', text: `Ce contrat n'est plus négociable sur Binance.` });
    else if (c.deliveryDate && c.deliveryDate > now && c.deliveryDate - now < 30 * 86400000) ev.push({ level: 'rouge', code: 'delist', text: `Binance retire ce contrat le ${dateFr(c.deliveryDate)} : les positions encore ouvertes seront fermées d'office.` });
    if (c.onboardDate && now - c.onboardDate < 14 * 86400000) ev.push({ level: 'orange', code: 'new', text: `Contrat ouvert il y a ${Math.max(1, Math.round((now - c.onboardDate) / 86400000))} jours : peu d'historique, l'analyse est moins fiable.` });
  }
  for (const a of inp.ann || []) ev.push({ level: 'info', code: 'ann', text: `Annonce Binance du ${dateFr(a.date)} : « ${a.title} »`, link: a.link });
  return ev;
}

// ---------- surveillance des positions ouvertes (règles du Garde du corps) ----------
// pos   : { symbol, amt (positif = achat, négatif = vente), entry, mark, pnl, liq, notional }
// ordres: [{ symbol, side 'BUY'|'SELL', type, trigger, close, reduce }]
const RANK = { rouge: 0, orange: 1, info: 2 };
// Le stop d'une position : un ordre stop dans le sens opposé, du même côté en mode « couverture », placé du côté de la perte.
// Un stop suiveur compte aussi, même si son prix d'activation n'est pas encore atteint : son prix n'est alors pas connu (price null).
function findStop(pos, orders) {
  const want = pos.amt > 0 ? 'SELL' : 'BUY', cote = pos.pside || 'BOTH';
  const mine = (orders || []).filter(o => o.symbol === pos.symbol && o.side === want && /STOP/.test(o.type || '') && !/TAKE_PROFIT/.test(o.type || '') &&
    (cote === 'BOTH' || !o.pside || o.pside === 'BOTH' || o.pside === cote));
  const c = mine.filter(o => isFinite(o.trigger) && o.trigger > 0 && (pos.amt > 0 ? o.trigger < pos.mark : o.trigger > pos.mark));
  if (c.length) {
    c.sort((a, b) => Math.abs(a.trigger - pos.mark) - Math.abs(b.trigger - pos.mark));     // le stop le plus proche du prix
    return { price: c[0].trigger, loss: (c[0].trigger - pos.entry) * pos.amt, type: c[0].type };
  }
  const suiveur = mine.find(o => /TRAILING/.test(o.type || ''));
  return suiveur ? { price: null, loss: null, type: suiveur.type, trailing: true, callback: suiveur.callback || null } : null;
}
const stopTexte = p => (p.stop ? (p.stop.price ? fmtPrice(p.stop.price) : 'suiveur') : p.stopUnknown ? 'non vérifié' : 'aucun');
function assessPosition(pos, orders, a, opts) {
  opts = opts || {};
  const maxLoss = opts.maxLoss || 150, usual = opts.usualSize || 10000;
  const buy = pos.amt > 0, sym = coinName(pos.symbol), mot = buy ? 'achat' : 'vente', de = buy ? 'ton achat' : 'ta vente';
  const notional = Math.abs(pos.notional || pos.amt * pos.mark);
  const pnlPct = pos.entry > 0 ? (pos.mark - pos.entry) / pos.entry * (buy ? 1 : -1) : 0;
  const stop = findStop(pos, orders);
  const stopUnknown = !stop && opts.stopsKnown === false;      // Binance n'a pas renvoyé toute la liste des ordres : impossible d'affirmer qu'il n'y a pas de stop
  const liqDist = pos.liq > 0 ? Math.abs(pos.liq - pos.mark) / pos.mark : null;
  const al = [], add = (level, code, text) => al.push({ level, code, text, symbol: pos.symbol });
  if (!stop) { if (!stopUnknown) add('rouge', 'nostop', `Pas de stop sur ${de} ${sym} (${fmtUsd(notional)} engagés).`); }
  else if (stop.loss != null && stop.loss < -2 * maxLoss) add('orange', 'farstop', `Ton stop sur ${sym} te coûterait ${fmtUsd(Math.abs(stop.loss))}, plus du double de ta limite de ${fmtUsd(maxLoss)}.`);
  if (pos.pnl <= -2 * maxLoss) add('rouge', 'loss2', `${sym} : perte en cours de ${fmtUsd(Math.abs(pos.pnl))}, le double de ta limite de ${fmtUsd(maxLoss)}.`);
  else if (pos.pnl <= -maxLoss) add('orange', 'loss1', `${sym} : perte en cours de ${fmtUsd(Math.abs(pos.pnl))}. Ta limite par trade (${fmtUsd(maxLoss)}) est dépassée.`);
  // Prix parti contre lui : jamais avant le stop du plan (2 fois le mouvement horaire), et jamais avant 2 %.
  const atrPct = a && a.ok ? a.atrPct : null;
  const seuil = Math.max(0.02, 2 * (atrPct || 0));
  if (pnlPct <= -seuil) add(pnlPct <= -2 * seuil ? 'rouge' : 'orange', 'adverse', seuil > 0.02
    ? `${sym} est à ${fmtAbsPct(pnlPct)} contre toi : c'est plus loin que le stop du plan (${fmtAbsPct(seuil)}).`
    : opts.profile && opts.profile.tenus
      ? `${sym} est à ${fmtAbsPct(pnlPct)} contre toi. Dans ton historique, aucun trade parti à plus de 2 % dans le mauvais sens n'est revenu sans passer par 4 % ou plus.`
      : `${sym} est à ${fmtAbsPct(pnlPct)} contre toi.`);
  if (liqDist != null && liqDist < Math.max(0.05, 3 * (atrPct || 0))) add('rouge', 'liq', `${sym} : liquidation à ${fmtAbsPct(liqDist)} du prix actuel.`);
  if (notional > 1.5 * usual) add('orange', 'size', `${sym} : position de ${fmtUsd(notional)}, bien au-dessus de ta taille habituelle (${fmtUsd(usual)}).`);
  let verdict = null;
  if (a && a.ok) {
    const s = buy ? a.long : a.short; verdict = { score: s.score, verdict: s.verdict, title: s.title };
    if (a.events && a.events.some(e => e.code === 'delist')) add('rouge', 'delist', `${sym} : ${a.events.find(e => e.code === 'delist').text}`);
    const sortir = s.exit != null ? s.exit : s.verdict === 'rouge';      // une analyse d'avant la version 4.7 n'a pas ce champ
    if (sortir && s.jourSens != null) add('orange', 'turn', `La tendance du jour est passée contre ${de} ${sym} : c'est le signal de sortie du plan.`);
    else if (sortir) add('orange', 'turn', `Le feu est rouge pour ${de} ${sym} (${s.title.toLowerCase()}) : c'est le signal de sortie du plan.`);
    else if (s.verdict === 'rouge') add('info', 'weak', `Feu rouge pour ${de} ${sym}, mais la tendance du jour tient : ne renforce pas, garde ton stop. Ce n'est pas un signal de sortie.`);
    if (s.crowdRisk >= 60) add('orange', 'squeeze', `${sym} : risque élevé de retournement violent contre ${de}.`);
  }
  al.sort((x, y) => RANK[x.level] - RANK[y.level]);
  return { symbol: pos.symbol, sym, dir: buy ? 1 : -1, mot, notional, entry: pos.entry, mark: pos.mark, pnl: pos.pnl, pnlPct, stop, stopUnknown, liqDist, verdict, alerts: al,
    level: al.length ? al[0].level : 'ok' };
}
function assessAccount(snap, analyses, opts) {
  opts = opts || {};
  const usual = opts.usualSize || 10000;
  const stopsKnown = snap.stopsKnown !== false, po = stopsKnown ? opts : Object.assign({}, opts, { stopsKnown: false });
  const ps = (snap.positions || []).map(p => assessPosition(p, snap.orders, analyses && analyses[p.symbol], po));
  ps.sort((x, y) => (RANK[x.level] == null ? 3 : RANK[x.level]) - (RANK[y.level] == null ? 3 : RANK[y.level]) || y.notional - x.notional);
  const exposure = ps.reduce((s, p) => s + p.notional, 0), pnl = ps.reduce((s, p) => s + p.pnl, 0);
  const alerts = [];
  if (exposure > 3 * usual) alerts.push({ level: 'orange', code: 'exposure', text: `${fmtUsd(exposure)} engagés au total sur ${ps.length} positions : c'est plus de 3 fois ta taille habituelle.` });
  const sells = ps.filter(p => p.dir < 0).length, buys = ps.length - sells;
  if (ps.length >= 2 && (sells === ps.length || buys === ps.length)) alerts.push({ level: 'info', code: 'samebet', text: `Tes ${ps.length} ${sells ? 'ventes' : 'achats'} sont un seul et même pari : si le marché ${sells ? 'rebondit' : 'chute'}, ${sells ? 'elles' : 'ils'} perdent ensemble.` });
  for (const p of ps) for (const x of p.alerts) alerts.push(x);
  alerts.sort((x, y) => RANK[x.level] - RANK[y.level]);
  return { positions: ps, alerts, stopsKnown, totals: { n: ps.length, exposure, pnl, nostop: ps.filter(p => !p.stop && !p.stopUnknown).length, inconnu: ps.filter(p => p.stopUnknown).length },
    level: alerts.length ? alerts[0].level : 'ok' };
}

// ---------- revue des trades fermés ----------
// Reconstitue les allers-retours à partir des exécutions de Binance.
// fills : [{ symbol, time, side 'BUY'|'SELL', pside, price, qty, pnl, fee, order }] ; pnl ≠ 0 seulement quand l'exécution réduit une position.
// income : les lignes du bilan (pour le financement payé ou reçu pendant le trade).
function roundTrips(fills, income) {
  const by = {}, out = [];
  for (const f of (fills || []).slice().sort((a, b) => a.time - b.time)) { const k = f.symbol + '|' + (f.pside || 'BOTH'); (by[k] = by[k] || []).push(f); }
  const open = (f, d) => ({ symbol: f.symbol, dir: d, entryT: f.time, exitT: f.time, inQty: 0, inCost: 0, outQty: 0, outCost: 0, gross: 0, fee: 0, maxQty: 0, orders: {}, adds: 0 });
  for (const k of Object.keys(by)) {
    let pos = 0, t = null;
    const close = () => {
      const entry = t.inCost / t.inQty, exit = t.outCost / t.outQty;
      let funding = 0;
      for (const r of income || []) if (r.incomeType === 'FUNDING_FEE' && r.symbol === t.symbol && r.time >= t.entryT && r.time <= t.exitT && CASH.test(r.asset || 'USDT')) funding += r.income;
      out.push({ id: t.symbol + '|' + t.entryT + '|' + t.exitT, symbol: t.symbol, dir: t.dir, entryT: t.entryT, exitT: t.exitT, entry, exit, notional: t.maxQty * entry,
        gross: t.gross, fee: t.fee, funding, net: t.gross - t.fee + funding, durH: (t.exitT - t.entryT) / 3600000, nIn: Object.keys(t.orders).length, adds: t.adds });
      t = null; pos = 0;
    };
    for (const f of by[k]) {
      if (!(f.qty > 0) || !(f.price > 0)) continue;
      const d = f.side === 'BUY' ? 1 : -1, key = f.order != null ? f.order : f.time; let q = f.qty;
      if (!t) { if (f.pnl) continue; t = open(f, d); }      // une réduction sans position connue = fin d'un trade ouvert avant la période : on ne peut pas le juger
      if (d === t.dir) {
        if (!(key in t.orders)) { if (t.inQty > 0 && d * (f.price - t.inCost / t.inQty) < -0.002 * f.price) t.adds++; t.orders[key] = 1; }      // renfort à un prix moins bon que l'entrée
        t.inQty += q; t.inCost += q * f.price; t.fee += f.fee || 0; pos += q; if (pos > t.maxQty) t.maxQty = pos;
      } else {
        const c = Math.min(q, pos), part = c / q;
        t.outQty += c; t.outCost += c * f.price; t.gross += f.pnl || 0; t.fee += (f.fee || 0) * part; t.exitT = f.time; pos -= c; q -= c;
        if (pos <= 1e-9 * t.maxQty) {
          close();
          if (q > 1e-12) { t = open(f, d); t.orders[key] = 1; t.inQty = q; t.inCost = q * f.price; t.fee = (f.fee || 0) * (1 - part); pos = q; t.maxQty = q; }      // retournement : le reste ouvre le trade suivant
        }
      }
    }
  }
  return out.sort((a, b) => a.entryT - b.entryT);
}
const FAUTES = { stop: 'Stop du plan dépassé', limite: 'Pertes au-delà de ta limite', rouge: 'Entrées au feu rouge', jour: 'Entrées contre la tendance du jour',
  taille: 'Positions trop grosses', renfort: 'Renforts sur une position perdante', court: `Allers-retours de moins d'une heure`, tot: 'Gagnants coupés trop tôt' };
function dureeFr(h) { return h < 1 ? Math.max(1, Math.round(h * 60)) + NBSP + 'min' : h < 48 ? fr(h, h < 10 && Math.round(h * 10) % 10 ? 1 : 0) + NBSP + 'h' : fr(h / 24, 1) + NBSP + 'jours'; }
// t : un aller-retour ; a : l'analyse rejouée au moment de l'entrée (ou null) ; path : { mae, mfe, after } en parts du prix
// (mae = le plus loin contre lui pendant le trade, after = le plus loin dans son sens dans les 24 h après la sortie).
function debrief(t, a, path, opts) {
  opts = opts || {};
  const maxLoss = opts.maxLoss || 150, usual = opts.usualSize || 10000, lost = t.net < 0, P = [];
  const add = (kind, code, text) => P.push({ kind, code, text });
  const s = a && a.ok ? (t.dir > 0 ? a.long : a.short) : null, stopPct = s ? s.plan.stopPct : null;
  if (s) {
    const jr = a.coin.tfs['1d'];
    if (s.verdict === 'rouge') add('faute', 'rouge', `Entrée au feu rouge (${s.score} sur 100, ${s.title.toLowerCase()}).`);
    else if (jr && t.dir * jr.score <= -0.25) add('faute', 'jour', `Entrée contre la tendance du jour : au mieux un ${t.dir > 0 ? 'rebond' : 'repli'} passager.`);
    else if (s.verdict === 'orange' && t.notional > 0.75 * usual) add('info', 'orange', `Feu orange (${s.score} sur 100) : le plan conseillait d'attendre ou de diviser la taille par deux, tu as engagé ${fmtUsd(t.notional)}.`);      // une remarque, pas une faute : sur un an, l'orange ne gagne ni ne perd
    else if (s.verdict === 'vert') add('bien', 'vert', `Entrée au feu vert (${s.score} sur 100), dans le sens du marché.`);
  }
  const planLoss = stopPct != null ? t.notional * (stopPct + 0.001) : null;
  if (lost && path && planLoss != null && path.mae >= 1.25 * stopPct && -t.net >= 1.25 * planLoss)
    add('faute', 'stop', `Le stop du plan était à ${fmtAbsPct(stopPct)} de ton entrée. Le prix est allé jusqu'à ${fmtAbsPct(path.mae)} contre toi et tu as tenu : ${fmtUsd(-t.net)} perdus, contre environ ${fmtUsd(planLoss)} avec le stop.`);
  else if (lost && -t.net >= 1.5 * maxLoss) add('faute', 'limite', `Perte de ${fmtUsd(-t.net)} : ${fr(-t.net / maxLoss, 1)} fois ta limite de ${fmtUsd(maxLoss)} par trade.`);
  if (t.notional > 1.5 * usual) add('faute', 'taille', `Position de ${fmtUsd(t.notional)}, bien au-dessus de ta taille habituelle (${fmtUsd(usual)}).`);
  if (lost && t.adds >= 1) add('faute', 'renfort', `Tu as renforcé ${t.adds > 1 ? t.adds + ' fois ' : ''}une position qui perdait déjà.`);
  if (lost && t.durH < 1) add('faute', 'court', `Aller-retour de ${dureeFr(t.durH)} : trop court pour que la tendance joue. Ces trades-là coûtent surtout des frais.`);
  if (!lost && s && s.verdict !== 'rouge' && path && path.after != null && path.after >= 2 * stopPct && t.durH < 48)
    add('faute', 'tot', `Gagnant coupé tôt : dans les 24 h après ta sortie, le prix a encore fait ${fmtAbsPct(path.after)} dans ton sens. Le plan dit de garder tant que la tendance du jour tient.`);
  if (!lost && t.durH >= 24) add('bien', 'tenu', `Gagnant tenu ${dureeFr(t.durH)} : ce sont ces trades-là qui paient les stops.`);
  if (lost && -t.net <= 1.1 * maxLoss && !P.some(x => x.code === 'stop')) add('bien', 'coupe', `Perte coupée à ${fmtUsd(-t.net)}, dans ta limite.`);
  const cost = t.fee - t.funding;
  if (cost > 20 && cost > 0.3 * Math.abs(t.gross)) add('info', 'frais', `Frais et financement : ${fmtUsd(cost)}, une grosse part du résultat de ce trade.`);
  const fautes = P.filter(x => x.kind === 'faute').map(x => x.code);
  const head = !s ? `Je n'ai pas pu rejouer le marché de ce moment-là.`
    : lost ? (fautes.length ? 'Ce qui a coûté ce trade :' : 'Rien à te reprocher : la perte est restée dans le plan. Trois trades sur quatre finissent ainsi.')
    : fautes.includes('rouge') || fautes.includes('jour') ? 'Gagné, mais contre le plan : sur la durée, ces entrées-là ne rapportent rien.'
    : fautes.length ? 'Gagné, avec un point à corriger :' : 'Bien joué : un trade dans le plan.';
  return { light: s ? { score: s.score, verdict: s.verdict, title: s.title } : null, stopPct, points: P, fautes, head };
}
// Ce qui revient le plus, du plus coûteux au moins coûteux. list : [{ net, fautes: [codes] }]
function debriefSummary(list) {
  const by = {}, clean = { n: 0, net: 0 }; let net = 0, wins = 0;
  for (const r of list) {
    net += r.net; if (r.net > 0) wins++;
    if (!r.fautes.length) { clean.n++; clean.net += r.net; }
    for (const c of r.fautes) { const b = by[c] || (by[c] = { code: c, label: FAUTES[c] || c, n: 0, net: 0 }); b.n++; b.net += r.net; }
  }
  return { n: list.length, net, win: list.length ? wins / list.length : 0, clean, fautes: Object.keys(by).map(k => by[k]).sort((x, y) => x.net - y.net) };
}

// ---------- levier : ce que devient le plan avec un levier donné ----------
// Le levier ne change ni la taille ni la perte en dollars : il change la mise à engager, et l'endroit où Binance liquide la position.
// o.brackets : paliers de Binance pour cette crypto ([{ cap, mmr, cum, lev }], du plus petit au plus gros). Sans eux, 1 % de marge de maintien, par prudence.
const LEVIERS = [1, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150];
function levier(plan, lev, o) {
  o = o || {};
  const br = Array.isArray(o.brackets) && o.brackets.length ? o.brackets : null, top = br ? br[0].lev : 150;
  const L = clamp(Math.round(+lev) || 1, 1, top);
  const b = br ? (br.find(x => plan.size <= x.cap) || br[br.length - 1]) : null;
  const mmr = b ? b.mmr : 0.01, cum = b && plan.size > 0 ? (b.cum || 0) / plan.size : 0;
  const mise = plan.size / L;
  const liqPct = Math.max(0, 1 / L - mmr + cum);          // distance entre l'entrée et la liquidation, en marge isolée
  const GARDE = 1.2, den = GARDE * plan.stopPct + mmr - cum;    // la liquidation doit rester au moins 20 % plus loin que le stop
  const maxLev = clamp(den > 0 ? Math.floor(1 / den + 1e-9) : top, 1, top);
  return { lev: L, top, mise, perteMise: mise > 0 ? plan.lossAtStop / mise : 0, liqPct, exact: !!b, avantStop: liqPct <= plan.stopPct, juste: liqPct > plan.stopPct && L > maxLev, maxLev };
}
// Levier voisin dans l'échelle : pas = +1 ou −1. Une valeur hors échelle (x21 réglé dans Binance) rejoint le cran d'à côté.
function levierPas(lev, pas, top) {
  const max = top || 150, E = LEVIERS.filter(x => x <= max); if (E[E.length - 1] !== max) E.push(max);
  const nx = pas > 0 ? E.find(x => x > lev) : E.slice().reverse().find(x => x < lev);
  return nx == null ? clamp(lev, 1, max) : nx;
}

// ---------- chiffres des annonces économiques ----------
// Tels que la source les écrit : « 0.3% » -> « 0.3 % », « -0.1% » -> « −0.1 % », « 195K » -> « 195 000 », « 7.44M » -> « 7.44 millions ».
const CHIFFRE = /^([<>]?)(-?\d[\d.,]*)([%KMBT]?)$/;
function fmtChiffre(s) {
  const m = CHIFFRE.exec(String(s == null ? '' : s).trim()); if (!m) return '';
  const n = parseFloat(m[2].replace(/,/g, '')); if (!isFinite(n)) return '';
  const dec = (m[2].split('.')[1] || '').length, u = m[3], pre = m[1] === '<' ? 'moins de ' : m[1] === '>' ? 'plus de ' : '';
  if (u === 'K') return pre + fr(n * 1000, 0);
  if (u === 'M' || u === 'B' || u === 'T') return pre + fr(n, dec) + NBSP + { M: 'million', B: 'milliard', T: 'billion' }[u] + (Math.abs(n) >= 2 ? 's' : '');
  return pre + fr(n, dec) + (u === '%' ? NBSP + '%' : '');
}
// Chiffre publié face au chiffre attendu : 1 au-dessus, −1 en dessous, 0 conforme, null si la comparaison n'a pas de sens.
function cmpChiffre(reel, att) {
  const a = CHIFFRE.exec(String(reel == null ? '' : reel).trim()), b = CHIFFRE.exec(String(att == null ? '' : att).trim());
  if (!a || !b || a[1] || b[1] || a[3] !== b[3]) return null;
  const x = parseFloat(a[2].replace(/,/g, '')), y = parseFloat(b[2].replace(/,/g, ''));
  return !isFinite(x) || !isFinite(y) ? null : Math.abs(x - y) < 1e-9 ? 0 : x > y ? 1 : -1;
}

const api = { ema, rsi, atr, adx, pivots, parseKlines, closedOnly, trendTF, trendSet, trendLabel, buildLevels, slippage, analyze, findStop, stopTexte, assessPosition, assessAccount, contractEvents, macroSoon, bilan, roundTrips, debrief, debriefSummary, levier, levierPas, LEVIERS, cmpChiffre,
  fmt: { fr, price: fmtPrice, pct: fmtPct, absPct: fmtAbsPct, usd: fmtUsd, vol: fmtVol, coin: coinName, heure: heureFr, jour: jourFr, dayKey, duree: dureeFr, chiffre: fmtChiffre }, TF_NAME };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.Vigie = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
