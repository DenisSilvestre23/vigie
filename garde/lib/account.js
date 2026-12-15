/* Vigie — lecture du compte Binance avec une clé en LECTURE SEULE.
   Sert à l'onglet Garde de l'appli (la clé reste dans le téléphone) et au Garde du corps serveur.
   Ce fichier ne contient aucun appel capable de passer un ordre ou de déplacer de l'argent.
   Une seule demande ressemble à un ordre : l'essai à blanc de canTrade(), envoyé à l'adresse de TEST de Binance
   (où rien n'est jamais exécuté) pour vérifier que la clé n'a PAS le droit de trader. */
(function (root) {
'use strict';
const txt = v => (typeof v === 'string' && v ? v : null);          // un réglage de remplacement doit être un texte, jamais un élément de la page
const base = () => txt(root.VIGIE_BASE) || 'https://fapi.binance.com';
const spot = () => txt(root.VIGIE_SPOT) || 'https://api.binance.com';
function fail(code, msg) { const e = new Error(msg); e.code = code; return e; }
let offset = null;
async function serverOffset() {
  if (offset != null) return offset;
  try { const r = await fetch(base() + '/fapi/v1/time'); const j = await r.json(); offset = +j.serverTime - Date.now(); } catch (e) { return 0; }
  return offset;
}
// Une demande à Binance. Une coupure de réseau d'une seconde ne doit ni faire échouer une lecture ni faire croire
// qu'il n'y a pas de stop : une lecture (GET) est donc retentée deux fois, après une courte pause, et aucune demande
// n'attend plus de 15 secondes. L'essai à blanc de canTrade (POST) n'est jamais retenté.
const pause = ms => new Promise(res => setTimeout(res, ms));
const delai = ms => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined);
const PAUSES = [0, 400, 1500];
async function raw(host, path, creds, params, method) {
  const essais = !method || method === 'GET' ? PAUSES.length : 1;
  for (let i = 0; ; i++) {
    if (PAUSES[i]) await pause(root.VIGIE_SANS_PAUSE ? 0 : PAUSES[i]);
    const qs = (params ? params + '&' : '') + 'recvWindow=10000&timestamp=' + (Date.now() + await serverOffset());
    const sig = await creds.sign(qs);
    let r;
    try { r = await fetch(host + path + '?' + qs + '&signature=' + sig, { method: method || 'GET', headers: { 'X-MBX-APIKEY': creds.key }, cache: 'no-store', signal: delai(15000) }); }
    catch (e) { if (i + 1 < essais) continue; throw fail('net', essais > 1 ? 'Binance ne répond pas (' + essais + ' essais). Réessaie dans une minute.' : 'Pas de connexion à Binance.'); }
    if (r.status >= 500 && r.status <= 504 && i + 1 < essais) continue;       // panne passagère du côté de Binance
    let j = null; try { j = await r.json(); } catch (e) { /* réponse illisible */ }
    return { r, j };
  }
}
async function signed(path, creds, params) {
  let { r, j } = await raw(base(), path, creds, params);
  if (!(r.ok && j != null) && j && j.code === -1021) { offset = null; ({ r, j } = await raw(base(), path, creds, params)); }      // horloge décalée : on se recale et on redemande une fois
  if (r.ok && j != null) return j;
  const c = j && j.code;
  if (c === -1021) { offset = null; throw fail('time', 'Horloge décalée par rapport à Binance. Réessaie.'); }
  if (c === -1022) throw fail('key', 'La clé secrète ne correspond pas à la clé API.');
  if (r.status === 401 || c === -2014 || c === -2015) throw fail('key', 'Binance refuse cette clé. Vérifie qu\'elle est bien copiée, que « Lecture » est activée et qu\'aucune restriction d\'adresse IP ne la bloque.');
  if (r.status === 429 || r.status === 418) throw fail('rate', 'Binance demande de ralentir. Réessaie dans une minute.');
  if (r.status === 451 || r.status === 403) throw fail('geo', 'Binance refuse la connexion depuis cet endroit ou ce réseau.');
  throw fail('api', (j && j.msg) || 'Réponse inattendue de Binance (' + r.status + ').');
}
const list = x => (Array.isArray(x) ? x : x && Array.isArray(x.orders) ? x.orders : []);
const soft = p => p.then(v => v, () => null);
const num = v => { const n = +v; return isFinite(n) ? n : 0; };

// Photo du compte : positions ouvertes, ordres stop en attente, solde.
// stopsKnown : vrai seulement si les DEUX listes d'ordres ont été lues. Sinon on ne peut pas affirmer qu'une position
// n'a pas de stop, et personne ne doit le dire à sa place : warn donne la raison, pour le journal.
async function snapshot(creds) {
  const warn = [], note = (p, quoi) => p.then(v => v, e => { warn.push(quoi + ' : ' + (e && e.message || 'erreur')); return null; });
  const [pr, algo, open, acc] = await Promise.all([
    signed('/fapi/v3/positionRisk', creds),
    note(signed('/fapi/v1/openAlgoOrders', creds), 'ordres stop'),      // ordres conditionnels (stop, take-profit, stop suiveur)
    note(signed('/fapi/v1/openOrders', creds), 'ordres en attente'),
    soft(signed('/fapi/v3/account', creds))
  ]);
  const positions = list(pr).filter(p => Math.abs(num(p.positionAmt)) > 0).map(p => {
    const amt = num(p.positionAmt), mark = num(p.markPrice);
    return { symbol: p.symbol, pside: p.positionSide || 'BOTH', amt, entry: num(p.entryPrice), mark, pnl: num(p.unRealizedProfit != null ? p.unRealizedProfit : p.unrealizedProfit),
      liq: num(p.liquidationPrice), notional: num(p.notional) || amt * mark, updated: num(p.updateTime) };
  });
  const orders = [];
  for (const o of list(algo)) {
    if (o.algoStatus && !/^(NEW|WORKING|ACTIVE)$/i.test(o.algoStatus)) continue;
    orders.push({ symbol: o.symbol, side: o.side, pside: o.positionSide || 'BOTH', type: o.orderType || o.type || '', trigger: num(o.triggerPrice != null ? o.triggerPrice : o.stopPrice),
      activate: num(o.activatePrice), callback: num(o.callbackRate != null ? o.callbackRate : o.priceRate), close: !!o.closePosition, reduce: !!o.reduceOnly });
  }
  for (const o of list(open)) orders.push({ symbol: o.symbol, side: o.side, pside: o.positionSide || 'BOTH', type: o.origType || o.type || '', trigger: num(o.stopPrice),
    activate: num(o.activatePrice), callback: num(o.priceRate), close: !!o.closePosition, reduce: !!o.reduceOnly });
  const balance = acc ? { wallet: num(acc.totalWalletBalance), unrealized: num(acc.totalUnrealizedProfit), margin: num(acc.totalMarginBalance), available: num(acc.availableBalance) } : null;
  return { positions, orders, balance, stopsKnown: algo != null && open != null, warn, time: Date.now() };
}

// Historique des gains, frais et financements sur les derniers jours (Binance garde environ trois mois).
// Lu par tranches de 7 jours et par pages de 1000 lignes.
async function income(creds, days, until) {
  const end = until || Date.now() + await serverOffset(), start = end - (days || 30) * 86400000, out = [], seen = new Set();
  let calls = 0;
  for (let from = start; from < end; from += 7 * 86400000) {
    let a = from, b = Math.min(from + 7 * 86400000 - 1, end);
    while (a <= b && calls++ < 80) {
      const page = list(await signed('/fapi/v1/income', creds, 'startTime=' + Math.floor(a) + '&endTime=' + Math.floor(b) + '&limit=1000'));
      let tmin = Infinity, tmax = -Infinity;
      for (const r of page) {
        const t = num(r.time); tmin = Math.min(tmin, t); tmax = Math.max(tmax, t);
        const id = [r.tranId, r.tradeId, r.incomeType, r.symbol, r.time, r.income].join('|');
        if (seen.has(id)) continue; seen.add(id);
        out.push({ symbol: r.symbol || '', incomeType: r.incomeType, income: num(r.income), asset: r.asset || '', time: t });
      }
      if (page.length < 1000) break;
      if (num(page[0].time) <= num(page[page.length - 1].time)) a = tmax > a ? tmax : a + 1;      // page pleine, du plus ancien au plus récent : on repart de la dernière ligne
      else b = tmin < b ? tmin : b - 1;                                                             // ou l'inverse si Binance répond du plus récent au plus ancien
    }
  }
  return out.sort((x, y) => x.time - y.time);
}

// ---------- droits de la clé ----------
// Essai à blanc. On présente à Binance, à son adresse de TEST, une demande d'achat volontairement absurde
// (0.001 BTC à 1 dollar : même à la vraie adresse, deux règles de Binance la refuseraient). Seule la réponse compte :
// « permission refusée » = la clé ne peut pas trader (false) ; une réponse sur la demande elle-même = elle le peut (true) ;
// pas de réponse exploitable = on ne sait pas (null).
async function canTrade(creds) {
  let x; try { x = await raw(base(), '/fapi/v1/order/test', creds, 'symbol=BTCUSDT&side=BUY&type=LIMIT&timeInForce=GTC&quantity=0.001&price=1', 'POST'); } catch (e) { return null; }
  const c = x.j && x.j.code;
  if (x.r.status === 401 || c === -2015 || c === -2014) return false;
  if (x.r.status === 200) return true;
  if (x.r.status === 400 && typeof c === 'number' && ((c <= -2010 && c >= -2030) || (c <= -4000 && c >= -5999))) return true;      // demande examinée puis rejetée : la permission existe
  return null;
}
// Sur le serveur, Binance donne la liste exacte des permissions de la clé (adresse fermée aux pages web, d'où l'essai à blanc dans l'appli).
const RIGHTS = { enableWithdrawals: 'les retraits', enableFutures: 'le trading des contrats à terme (Futures)', enableSpotAndMarginTrading: 'le trading au comptant et sur marge',
  enableMargin: 'les emprunts sur marge', enableInternalTransfer: 'les transferts vers un autre compte', permitsUniversalTransfer: 'les transferts entre portefeuilles',
  enableVanillaOptions: 'le trading des options', enableFixApiTrade: 'le trading par FIX', enablePortfolioMarginTrading: 'le trading en marge de portefeuille' };
// Réponse : { known, readOnly, can: [permissions en trop], other: [droits inconnus de Vigie], ipRestrict (true, false ou null si inconnu) }
async function rights(creds) {
  if (typeof document === 'undefined') {
    let x = null; try { x = await raw(spot(), '/sapi/v1/account/apiRestrictions', creds); } catch (e) { /* on se rabat sur l'essai à blanc */ }
    if (x && x.r.ok && x.j && typeof x.j.enableReading === 'boolean') {
      const on = Object.keys(x.j).filter(k => x.j[k] === true && k !== 'enableReading' && /^(enable|permits)/.test(k));
      const can = on.filter(k => RIGHTS[k]).map(k => RIGHTS[k]), other = on.filter(k => !RIGHTS[k]);          // « other » : un droit que Vigie ne connaît pas encore, signalé sans rien couper
      return { known: true, readOnly: !can.length, can, other, ipRestrict: typeof x.j.ipRestrict === 'boolean' ? x.j.ipRestrict : null };
    }
  }
  const t = await canTrade(creds);
  return { known: t != null, readOnly: t === false, can: t ? [RIGHTS.enableFutures] : [], other: [], ipRestrict: null };
}

// ---------- la clé secrète dans le navigateur ----------
// Elle est confiée au navigateur sous une forme « non extractible » : l'appli peut s'en servir pour signer une demande,
// mais plus personne, pas même l'appli, ne peut la relire ni la recopier. Elle n'est jamais écrite en clair dans le téléphone.
const hex = buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
const signerOf = k => async qs => hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(qs)));
function vault(mode, fn) {
  return new Promise((res, rej) => {
    let q; try { q = indexedDB.open('vigie', 1); } catch (e) { return rej(e); }
    q.onupgradeneeded = () => q.result.createObjectStore('coffre');
    q.onerror = () => rej(q.error); q.onblocked = () => rej(new Error('coffre occupé'));
    q.onsuccess = () => {
      const db = q.result; let out;
      try {
        const tx = db.transaction('coffre', mode), rq = fn(tx.objectStore('coffre'));
        rq.onsuccess = () => { out = rq.result; };
        tx.oncomplete = () => { db.close(); res(out); };
        tx.onerror = tx.onabort = () => { db.close(); rej(tx.error || new Error('coffre refusé')); };
      } catch (e) { db.close(); rej(e); }
    };
  });
}
// sealed(secret) -> { sign, keep } : keep() range la clé dans le coffre et répond true si le navigateur l'a bien gardée.
async function sealed(secret) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return { sign: signerOf(k), keep: () => vault('readwrite', s => s.put(k, 'secret')).then(() => true, () => false) };
}
async function unseal() { try { const k = await vault('readonly', s => s.get('secret')); return k ? signerOf(k) : null; } catch (e) { return null; } }
async function forget() { try { await vault('readwrite', s => s.delete('secret')); } catch (e) { /* rien à effacer */ } }
// ---------- exécutions (achats et ventes réellement passés), pour la revue des trades ----------
// Binance ne répond que par fenêtres de 7 jours et crypto par crypto. Lecture seule.
const STABLE = /^(USDT|USDC|FDUSD|BUSD|BFUSD|USD1|TUSD)$/;
async function fills(creds, symbols, days, until) {
  const end = until || Date.now() + await serverOffset(), start = end - (days || 30) * 86400000, out = [];
  let calls = 0;
  for (const sym of symbols || []) {
    const seen = new Set();
    for (let from = start; from < end; from += 7 * 86400000) {
      let a = from; const b = Math.min(from + 7 * 86400000 - 1, end);
      while (a <= b && calls++ < 400) {
        const page = list(await signed('/fapi/v1/userTrades', creds, 'symbol=' + sym + '&startTime=' + Math.floor(a) + '&endTime=' + Math.floor(b) + '&limit=1000'));
        let tmax = -Infinity;
        for (const r of page) {
          const t = num(r.time); tmax = Math.max(tmax, t);
          const id = r.id + '|' + r.orderId + '|' + t; if (seen.has(id)) continue; seen.add(id);
          out.push({ symbol: sym, time: t, side: r.side, pside: r.positionSide || 'BOTH', price: num(r.price), qty: num(r.qty), pnl: num(r.realizedPnl),
            fee: STABLE.test(r.commissionAsset || 'USDT') ? num(r.commission) : 0, order: r.orderId });
        }
        if (page.length < 1000) break;
        a = tmax > a ? tmax : a + 1;                      // page pleine : on repart de la dernière exécution lue
      }
    }
  }
  return out.sort((x, y) => x.time - y.time);
}

// Réglages du compte pour une crypto : le levier choisi dans Binance, le type de marge, et les paliers de marge de maintien.
// Lecture seule. Chaque partie est facultative : ce que Binance ne renvoie pas reste « inconnu », sans bloquer le reste.
async function setup(creds, symbol) {
  const q = 'symbol=' + encodeURIComponent(symbol);
  const [c, b] = await Promise.all([soft(signed('/fapi/v1/symbolConfig', creds, q)), soft(signed('/fapi/v1/leverageBracket', creds, q))]);
  const one = a => (Array.isArray(a) ? a.find(x => x && x.symbol === symbol) || null : a && a.symbol === symbol ? a : null);
  const cfg = one(c), lb = one(b), lev = cfg ? Math.round(num(cfg.leverage)) : 0, mt = cfg ? String(cfg.marginType || '').toUpperCase() : '';
  const brackets = (lb && Array.isArray(lb.brackets) ? lb.brackets : []).map(x => ({ cap: num(x.notionalCap), mmr: num(x.maintMarginRatio), cum: num(x.cum), lev: Math.round(num(x.initialLeverage)) }))
    .filter(x => x.cap > 0 && x.mmr > 0 && x.mmr < 0.6 && x.lev >= 1).sort((x, y) => x.cap - y.cap);
  return { symbol, leverage: lev >= 1 && lev <= 500 ? lev : null, isolated: /^ISOLATED$/.test(mt) ? true : /^CROSS(ED)?$/.test(mt) ? false : null, brackets: brackets.length ? brackets : null, time: Date.now() };
}

const api = { snapshot, setup, income, fills, canTrade, rights, sealed, unseal, forget, resetClock: () => { offset = null; } };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.VigieAccount = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
