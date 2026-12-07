/* Vigie — lecture du compte Binance avec une clé en LECTURE SEULE.
   Sert à l'onglet Garde de l'appli (la clé reste dans le téléphone) et au Garde du corps serveur.
   Ce fichier ne contient aucun appel capable de passer un ordre ou de déplacer de l'argent. */
(function (root) {
'use strict';
const base = () => root.VIGIE_BASE || 'https://fapi.binance.com';
function fail(code, msg) { const e = new Error(msg); e.code = code; return e; }
let offset = null;
async function serverOffset() {
  if (offset != null) return offset;
  try { const r = await fetch(base() + '/fapi/v1/time'); const j = await r.json(); offset = +j.serverTime - Date.now(); } catch (e) { return 0; }
  return offset;
}
async function signed(path, creds, params) {
  const qs = (params ? params + '&' : '') + 'recvWindow=10000&timestamp=' + (Date.now() + await serverOffset());
  const sig = await creds.sign(qs);
  let r;
  try { r = await fetch(base() + path + '?' + qs + '&signature=' + sig, { headers: { 'X-MBX-APIKEY': creds.key }, cache: 'no-store' }); }
  catch (e) { throw fail('net', 'Pas de connexion à Binance.'); }
  let j = null; try { j = await r.json(); } catch (e) { /* réponse illisible */ }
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
async function snapshot(creds) {
  const [pr, algo, open, acc] = await Promise.all([
    signed('/fapi/v3/positionRisk', creds),
    soft(signed('/fapi/v1/openAlgoOrders', creds)),      // ordres conditionnels (stop, take-profit, stop suiveur)
    soft(signed('/fapi/v1/openOrders', creds)),
    soft(signed('/fapi/v3/account', creds))
  ]);
  const positions = list(pr).filter(p => Math.abs(num(p.positionAmt)) > 0).map(p => {
    const amt = num(p.positionAmt), mark = num(p.markPrice);
    return { symbol: p.symbol, amt, entry: num(p.entryPrice), mark, pnl: num(p.unRealizedProfit != null ? p.unRealizedProfit : p.unrealizedProfit),
      liq: num(p.liquidationPrice), notional: num(p.notional) || amt * mark, updated: num(p.updateTime) };
  });
  const orders = [];
  for (const o of list(algo)) {
    if (o.algoStatus && !/^(NEW|WORKING|ACTIVE)$/i.test(o.algoStatus)) continue;
    orders.push({ symbol: o.symbol, side: o.side, type: o.orderType || o.type || '', trigger: num(o.triggerPrice != null ? o.triggerPrice : o.stopPrice), close: !!o.closePosition, reduce: !!o.reduceOnly });
  }
  for (const o of list(open)) orders.push({ symbol: o.symbol, side: o.side, type: o.origType || o.type || '', trigger: num(o.stopPrice), close: !!o.closePosition, reduce: !!o.reduceOnly });
  const balance = acc ? { wallet: num(acc.totalWalletBalance), unrealized: num(acc.totalUnrealizedProfit), margin: num(acc.totalMarginBalance), available: num(acc.availableBalance) } : null;
  return { positions, orders, balance, stopsKnown: algo != null || open != null, time: Date.now() };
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

// Signature dans le navigateur (la clé secrète ne quitte jamais l'appareil).
function browserSigner(secret) {
  let k = null; const enc = new TextEncoder();
  return async qs => {
    k = k || crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', await k, enc.encode(qs));
    return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
  };
}
const api = { snapshot, income, browserSigner, resetClock: () => { offset = null; } };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
root.VigieAccount = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
