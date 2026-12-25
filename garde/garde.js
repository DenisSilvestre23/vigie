#!/usr/bin/env node
/* Vigie — le Garde.
   Il tourne jour et nuit sur une petite machine et écrit sur Telegram.
   Sans clé Binance : il veille sur le marché (point du matin, cryptos suivies, grandes annonces).
   Avec une clé Binance en LECTURE SEULE : il surveille aussi les positions du compte.
   Il ne peut ni passer d'ordre ni déplacer d'argent : il n'appelle que des lectures.
   Il vérifie lui-même que sa clé ne sait rien faire d'autre que lire, et la retire de la machine si ce n'est plus le cas.

   node garde.js             tourne en continu
   node garde.js --config    règle Telegram, la clé Binance et les cryptos suivies (questions à l'écran)
   node garde.js --test      vérifie tout ce qui est réglé et envoie un message d'essai
   node garde.js --diag      relit plusieurs fois le réseau, le compte, les stops et le bilan, sans rien envoyer
   node garde.js --bitaxe A  surveille l'adresse Bitcoin A et prévient si le Bitaxe trouve un bloc (« non » pour arrêter)
   node garde.js --autotest  vérifie le programme lui-même, sans réseau                              */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const V = require('./lib/engine.js');           // même moteur que l'appli
globalThis.Vigie = V;
require('./lib/data.js');
const A = require('./lib/account.js');
const D = globalThis.VigieData, F = V.fmt;

const ICON = { rouge: '🔴', orange: '🟠', vert: '🟢', info: 'ℹ️', ok: '🟢' };
const clean = s => String(s).replace(/ /g, ' ');
const HOUR = 3600000, MIN = 60000, DAY = 24 * HOUR;
const DEFAULTS = { binanceKey: '', binanceSecret: '', telegramToken: '', telegramChat: '', favoris: ['BTC', 'ETH', 'SOL'],
  maxLoss: 150, usualSize: 10000, briefAt: '07:30', eveningAt: '22:30', weeklyAt: '18:00', timezone: 'Europe/Zurich',
  everySeconds: 60, watchMinutes: 5, remindHours: 2, stopGraceMinutes: 3, signaux: true, maxSignaux: 4, quiet: ['23:00', '07:00'], mood: true, carnet: true, palier: true, lien: true, appUrl: 'https://denissilvestre23.github.io/vigie/', githubToken: '', githubRepo: 'DenisSilvestre23/vigie',
  btcAdresse: '', btcMinutes: 10 };
const symOf = s => { s = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return !s ? '' : /USDT$/.test(s) ? s : s + 'USDT'; };
const signe = x => (Math.round(x) >= 0 ? '+' : '−') + F.fr(Math.abs(Math.round(x)), 0) + ' $';          // au dollar près, pour les bilans
const plur = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

// ---------- Bitaxe : l'adresse Bitcoin qui recevrait le gain (version 4.14) ----------
// Une adresse bc1 porte sa propre somme de contrôle (BIP 173 et 350) : une faute de frappe est refusée.
function adresseBtc(a) {
  a = String(a || '').trim(); if (a !== a.toLowerCase() && a !== a.toUpperCase()) return '';
  a = a.toLowerCase(); if (!/^bc1[qp][02-9ac-hj-np-z]{38,58}$/.test(a)) return '';
  const v = [...a.slice(3)].map(c => 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.indexOf(c)); let k = 1;
  for (const x of [3, 3, 0, 2, 3, ...v]) { const b = k >>> 25; k = ((k & 0x1ffffff) << 5) ^ x; [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => { if ((b >>> i) & 1) k ^= g; }); }
  return k === (v[0] === 0 ? 1 : 0x2bc830a3) ? a : '';
}
const BTC_BASES = ['https://mempool.space/api', 'https://blockstream.info/api'];      // deux sites publics, même format : le second sert si le premier ne répond pas
// Les blocs trouvés pour cette adresse : des transactions « coinbase », celles que seul un mineur gagnant peut recevoir. Un virement ordinaire n'en est pas une.
async function blocsGagnes(adr, bases) {
  let err = null;
  for (const b of bases || BTC_BASES) try {
    const r = await fetch(`${b}/address/${adr}/txs`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('réponse ' + r.status);
    const l = await r.json(); if (!Array.isArray(l)) throw new Error('réponse illisible');
    return l.filter(x => x && x.txid && x.status && x.status.confirmed && (x.vin || []).some(v => v.is_coinbase))
      .map(x => ({ id: x.txid, sats: (x.vout || []).reduce((n, v) => n + (v.scriptpubkey_address === adr ? +v.value || 0 : 0), 0), bloc: x.status.block_height, t: (x.status.block_time || 0) * 1000 })).filter(x => x.sats > 0);
  } catch (e) { err = e; }
  throw err || new Error('aucun site ne répond');
}

function createGarde(o) {
  const cfg = Object.assign({}, DEFAULTS, o.config);
  const now = o.now || (() => Date.now());
  const tgBase = o.telegramBase || 'https://api.telegram.org', ghBase = o.githubBase || 'https://api.github.com';
  const statePath = o.statePath || path.join(__dirname, 'etat.json');
  const hide = x => [cfg.binanceSecret, cfg.binanceKey, cfg.telegramToken, cfg.githubToken].filter(k => k && String(k).length >= 8).reduce((t, k) => t.split(String(k)).join('•••'), String(x));
  const out = o.log || ((...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a));
  const log = (...a) => out(...a.map(hide));          // un secret ne peut pas se retrouver dans le journal, même par accident
  const opts = { maxLoss: cfg.maxLoss, usualSize: cfg.usualSize, profile: cfg.profile || null, timezone: cfg.timezone };
  const creds = { key: cfg.binanceKey, sign: async qs => crypto.createHmac('sha256', cfg.binanceSecret).update(qs).digest('hex') };
  let hasKey = !!(cfg.binanceKey && cfg.binanceSecret); const canTalk = !!(cfg.telegramToken && cfg.telegramChat);
  const favs = (Array.isArray(cfg.favoris) ? cfg.favoris : []).map(symOf).filter(Boolean).slice(0, 10);
  let st = { alerts: {}, positions: {}, briefDay: null, eveningDay: null, weekKey: null, downSince: null, downTold: false, keyTold: false, tgOffset: 0,
    watch: {}, watchAt: 0, sigAt: {}, sigDay: null, sigN: 0, macro: {}, pub: {}, stopsDownSince: null, stopsDownTold: false, fermes: [], carnet: [] };
  try { st = Object.assign(st, JSON.parse(fs.readFileSync(statePath, 'utf8'))); } catch (e) { /* premier lancement */ }
  const rare = {}; const logRare = (msg, t) => { if (!rare[msg] || t - rare[msg] >= 10 * MIN) { rare[msg] = t; log(msg); } };
  const save = () => { try { fs.writeFileSync(statePath, JSON.stringify(st)); } catch (e) { log('état non enregistré :', e.message); } };

  async function tg(method, body) {
    const r = await fetch(`${tgBase}/bot${cfg.telegramToken}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !j.ok) throw new Error('Telegram : ' + ((j && j.description) || r.status));
    return j.result;
  }
  // Sans Telegram, le message est écrit dans le journal : on voit ce que le Garde aurait envoyé.
  async function say(text, clavier) {
    if (!canTalk) { log('[message non envoyé, Telegram pas encore réglé]\n' + clean(text)); return true; }
    try { await tg('sendMessage', { chat_id: cfg.telegramChat, text: hide(clean(text)), disable_web_page_preview: true, ...(clavier ? { reply_markup: clavier } : {}) }); return true; }
    catch (e) { log('message non envoyé :', e.message); return false; }
  }
  function local(t) {
    const p = new Intl.DateTimeFormat('fr-CH', { timeZone: cfg.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date(t)).reduce((m, x) => (m[x.type] = x.value, m), {});
    return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour === '24' ? '00' : p.hour}:${p.minute}`, dimanche: /^dim/i.test(p.weekday) };
  }
  const due = (hm, at) => !!at && hm >= at && hm < at.slice(0, 2) + ':59';                 // dans l'heure prévue
  const isQuiet = hm => { const q = cfg.quiet; if (!Array.isArray(q) || q.length !== 2) return false; return q[0] <= q[1] ? hm >= q[0] && hm < q[1] : hm >= q[0] || hm < q[1]; };

  const cache = {};
  async function analyse(sym) {
    const c = cache[sym]; if (c && now() - c.t < 55000) return c.a;
    const a = V.analyze(await D.load(sym, { light: true }), opts); cache[sym] = { t: now(), a }; return a;
  }
  // La clé du Garde ne doit savoir faire qu'une chose : lire. Vérifié au démarrage, à chaque nouvelle clé, puis une fois par jour.
  // Si elle peut trader, retirer ou transférer, elle est retirée de la machine et la lecture du compte s'arrête.
  const keyId = () => crypto.createHash('sha256').update(String(cfg.binanceKey)).digest('hex').slice(0, 12);
  async function checkKey(t) {
    if (!hasKey) return null;
    const fresh = st.rightsKey === keyId();
    if (fresh && t - (st.rightsAt || 0) < 24 * HOUR - MIN) return null;
    if (fresh && t - (st.rightsTry || 0) < HOUR - MIN) return null;
    st.rightsTry = t; if (!fresh) { st.rightsKey = keyId(); st.rightsAt = 0; st.rightsOther = ''; }
    let r; try { r = await A.rights(creds); } catch (e) { r = { known: false, can: [], other: [] }; }
    if (!r.known) { log('clé : droits pas encore vérifiés (Binance n\'a pas répondu), nouvel essai dans une heure.'); return r; }
    st.rightsAt = t;
    if (r.can.length) {
      const quoi = r.can.join(', ');
      hasKey = false; cfg.binanceKey = ''; cfg.binanceSecret = '';
      let efface = false;
      if (o.configPath) try { const c = JSON.parse(fs.readFileSync(o.configPath, 'utf8')); delete c.binanceKey; delete c.binanceSecret; fs.writeFileSync(o.configPath, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 }); efface = true; } catch (e) { log('clé : réglages non réécrits :', e.message); }
      log(`clé : elle autorise ${quoi}. ${efface ? 'Retirée de la machine.' : 'Je ne m\'en sers plus.'}`);
      await say(`${ICON.rouge} Ta clé Binance n'est pas en lecture seule : elle autorise ${quoi}.\n${efface ? 'Je l\'ai retirée de la machine' : 'Je ne m\'en sers plus'} et j'arrête de lire ton compte.\nDans Binance, supprime cette clé, crée-en une nouvelle avec la seule case « Activer la lecture », puis relance « sudo vigie-garde config ».`);
    } else if (r.other && r.other.length && st.rightsOther !== r.other.join(',')) {
      st.rightsOther = r.other.join(',');
      log('clé : Binance signale un droit que je ne connais pas :', st.rightsOther);
      await say(`${ICON.orange} Binance signale sur ta clé un droit que je ne connais pas (${st.rightsOther}). Vérifie dans Binance, à « Gestion des API », que la seule case cochée est « Activer la lecture ».`);
    }
    return r;
  }
  async function read() {
    const snap = await A.snapshot(creds), an = {};
    await Promise.all(snap.positions.slice(0, 8).map(p => analyse(p.symbol).then(a => { an[p.symbol] = a; }, () => {})));
    return { snap, an, res: V.assessAccount(snap, an, opts) };
  }
  // Lien vers l'appli, ouverte sur la bonne crypto et dans le bon sens (version 4.13). Le nom est après le dièse : il n'est pas envoyé au serveur du site.
  const lien = (sym, dir) => (cfg.lien && cfg.appUrl && /^[A-Z0-9]{2,20}USDT$/.test(sym || '') ? `\nOuvrir dans Vigie : ${cfg.appUrl}#${sym.replace(/USDT$/, '')}${dir > 0 ? '-a' : dir < 0 ? '-v' : ''}` : '');
  const posLine = p => `${p.sym} : ${p.mot} de ${F.usd(p.notional)}, ${p.pnl >= 0 ? '+' : ''}${F.usd(p.pnl)} (${F.pct(p.pnlPct)}). Stop : ${V.stopTexte(p)}.${p.verdict ? ` Feu ${p.verdict.verdict} (${p.verdict.score}).` : ''}`;
  function summary(res, title) {
    const t = res.totals, L = [title];
    if (!t.n) L.push('Aucune position ouverte.');
    else {
      L.push(`${plur(t.n, 'position')}, ${F.usd(t.exposure)} engagés, ${t.pnl >= 0 ? '+' : ''}${F.usd(t.pnl)} en cours.`);
      res.positions.forEach(p => L.push('• ' + posLine(p)));
      if (res.alerts.length) { L.push(''); res.alerts.forEach(a => L.push(`${ICON[a.level]} ${a.text}`)); }
      else L.push(`${ICON.ok} Rien à signaler.`);
    }
    return L.join('\n');
  }

  // ---------- veille du marché : les cryptos suivies ----------
  const sens = k => (k === 'long' ? 'achat' : 'vente');
  const favLine = a => { const b = a.clear && a[a.clear]; return `• ${a.sym} : ${b ? `${sens(a.clear)} ${b.score} ${ICON[b.verdict] || ''}` : 'rien de net'}`.trim(); };
  function planLine(a, k) {
    const p = a[k].plan; if (!p) return '';
    return `Plan : entrée vers ${F.price(p.entry)}, stop ${F.price(p.stop)} (${F.absPct(p.stopPct)}), sortie quand la tendance du jour se retourne. Taille ${F.usd(p.size)} pour risquer ${F.usd(p.lossAtStop != null ? p.lossAtStop : p.maxLoss)} au stop.` + (p.palier > 0 ? ` Palier à ${F.price(p.palier)} : deux fois ton risque, tu peux y encaisser la moitié.` : '');
  }
  function analyseText(a) {
    const L = [`${a.sym} à ${F.price(a.price)} $.${a.backdrop ? ' Bitcoin sur 4 h et 1 jour : ' + a.backdrop.label + '.' : ''}`];
    for (const k of ['long', 'short']) L.push(`${k === 'long' ? 'Achat' : 'Vente'} : ${a[k].score} sur 100 ${ICON[a[k].verdict]} ${a[k].title}`);
    (a.events || []).filter(e => e.level !== 'info').forEach(e => L.push(`${ICON[e.level] || ''} ${e.text}`));
    if (a.best) { L.push(''); L.push(`Le plus net : ${sens(a.best)}.`); a[a.best].reasons.forEach(r => L.push('• ' + r.text)); const pl = planLine(a, a.best); if (pl) L.push(pl); }
    else if (a.lecture && a.lecture[0]) { L.push(''); L.push(a.lecture[0]); }
    L.push(''); L.push('Une aide à la décision, pas un ordre : le plan complet est dans Vigie.' + lien(a.symbol, a.best === 'long' ? 1 : a.best === 'short' ? -1 : 0));
    return L.join('\n');
  }
  async function watch(t, hm, day) {
    const out = [], seen = {};
    if (st.sigDay !== day) { st.sigDay = day; st.sigN = 0; }
    for (const sym of favs) {
      let a; try { a = await analyse(sym); } catch (e) { log('veille', sym, ':', e.message); continue; }
      if (!a.ok) continue;
      seen[sym] = true;
      const b = a.best && a[a.best], key = sym + '|' + (a.best || ''), old = st.watch[sym];
      const same = old && old.key === key && old.green > 0;
      const green = b && b.verdict === 'vert' ? (same ? old.green + 1 : 1) : 0;
      const cur = st.watch[sym] = { key, green, score: b ? b.score : 0, known: true, told: !!(green && same && old.told) };
      // Un signal part quand le feu est vert deux passages de suite, une seule fois par série verte, au plus une fois toutes les 6 h par crypto et par sens.
      // S'il tombe pendant les heures calmes ou après le plafond du jour, il part dès que c'est de nouveau possible, si le feu est toujours vert.
      if (cfg.signaux && old && old.known && green >= 2 && !cur.told && !isQuiet(hm) && st.sigN < cfg.maxSignaux && t - (st.sigAt[key] || 0) >= 6 * HOUR) {
        cur.told = true; st.sigAt[key] = t; st.sigN++;
        out.push(`${ICON.vert} ${a.sym} : conditions favorables à ${a.best === 'long' ? 'l\'achat' : 'la vente'} (${b.score} sur 100), à ${F.price(a.price)} $.\n` +
          b.reasons.map(r => '• ' + r.text).join('\n') + `\n${planLine(a, a.best)}\nUne aide à la décision, pas un ordre : vérifie dans Vigie avant d'agir.` + lien(a.symbol, a.best === 'long' ? 1 : -1));
      }
    }
    for (const k of Object.keys(st.watch)) if (!favs.includes(k)) delete st.watch[k];
    for (const k of Object.keys(st.sigAt)) if (t - st.sigAt[k] > 24 * HOUR) delete st.sigAt[k];
    st.watchAt = t;
    if (!canTalk && Object.keys(seen).length) log('veille :', favs.filter(s => seen[s]).map(s => `${F.coin(s)} ${st.watch[s].key.split('|')[1] ? sens(st.watch[s].key.split('|')[1]) + ' ' + st.watch[s].score : 'rien de net'}`).join(', '));
    return out;
  }
  // Grandes annonces américaines : un rappel une demi-heure avant, avec le chiffre attendu ; puis le chiffre publié dès que la veille l'a trouvé.
  const surprise = l => { const c = l.reel && l.att ? V.cmpChiffre(l.reel, l.att) : null; return c == null ? '' : c > 0 ? ' : plus haut que prévu' : c < 0 ? ' : plus bas que prévu' : ' : comme prévu'; };
  const prevus = e => (e.lignes || []).filter(l => l.att || l.prec).slice(0, 3).map(l => `• ${l.nom} : ${l.att ? 'attendu ' + F.chiffre(l.att) : 'pas de prévision'}${l.prec ? ', précédent ' + F.chiffre(l.prec) : ''}`);
  async function macro(t) {
    if (!st.pub) st.pub = {};
    // Une annonce suivie vient de tomber et son chiffre n'est pas encore là : on relit la veille à chaque passage au lieu de tous les quarts d'heure.
    const cal = await D.calendar(st.guette ? 1 : 0).catch(() => []), out = []; let attente = null;
    for (const e of cal) {
      const k = e.t + '|' + e.titre, dt = e.t - t;
      if (dt > 0 && dt <= 30 * MIN && !st.macro[k]) { st.macro[k] = t; const pv = prevus(e);
        out.push(`⏰ Dans ${Math.max(1, Math.round(dt / MIN))} min, à ${F.heure(e.t, cfg.timezone)} : ${e.titre}.${pv.length ? '\n' + pv.join('\n') : ''}\nLe marché peut bouger fort, dans un sens comme dans l'autre. Évite d'ouvrir une position juste avant et vérifie tes stops.`); }
      const suivies = (e.lignes || []).filter(l => l.suivi || l.reel), pub = suivies.filter(l => l.reel);
      if (dt <= 0 && -dt <= 3 * HOUR && suivies.length && !st.pub[k]) {
        if (pub.length) { st.pub[k] = t;
          out.push(`📊 ${e.titre}, publié à ${F.heure(e.t, cfg.timezone)} :\n` + pub.map(l => `• ${l.nom} : ${F.chiffre(l.reel)}${l.att || l.prec ? ` (${[l.att ? 'attendu ' + F.chiffre(l.att) : '', l.prec ? 'précédent ' + F.chiffre(l.prec) : ''].filter(Boolean).join(', ')})` : ''}${surprise(l)}`).join('\n')); }
        else if (attente == null || -dt < attente) attente = -dt;
      }
    }
    st.guette = attente != null;
    for (const k of Object.keys(st.macro)) if (t - st.macro[k] > 48 * HOUR) delete st.macro[k];
    for (const k of Object.keys(st.pub)) if (t - st.pub[k] > 48 * HOUR) delete st.pub[k];
    return { cal, out, attente };
  }
  async function marketText(t) {
    const L = [];
    if (cfg.mood) {
      const m = await D.mood().catch(() => null); if (m && m.fng) L.push(`Humeur du marché : ${m.fng.value} sur 100 (${m.fng.label}).`);
      const c = await D.context().catch(() => null), w = c && c.wall;
      if (w && (w.nasdaq != null || w.sp500 != null)) L.push(`Bourse américaine sur 24 h : ${[w.nasdaq != null ? 'Nasdaq ' + F.pct(w.nasdaq / 100) : '', w.sp500 != null ? 'S&P 500 ' + F.pct(w.sp500 / 100) : ''].filter(Boolean).join(', ')}.${w.or != null ? ' Or ' + F.pct(w.or / 100) + '.' : ''}`);
    }
    const rows = [];
    for (const sym of favs) { try { const a = await analyse(sym); if (a.ok) rows.push(a); } catch (e) { /* une crypto illisible n'empêche pas les autres */ } }
    const btc = rows.find(a => a.backdrop); if (btc) L.push(`Bitcoin sur 4 h et 1 jour : ${btc.backdrop.label}.`);
    if (rows.length) { L.push('Tes cryptos, le sens le mieux noté :'); rows.sort((x, y) => Math.max(y.long.score, y.short.score) - Math.max(x.long.score, x.short.score)).forEach(a => L.push(favLine(a))); }
    return L;
  }
  function agendaLines(cal, t, horizon) {
    const att = e => { const l = (e.lignes || []).find(x => x.att); return l ? ` (attendu ${F.chiffre(l.att)}${l.prec ? ', précédent ' + F.chiffre(l.prec) : ''})` : ''; };
    return cal.filter(e => e.t > t - 15 * MIN && e.t - t < horizon).map(e => `• ${V.fmt.dayKey(e.t, cfg.timezone) === V.fmt.dayKey(t, cfg.timezone) ? '' : F.jour(e.t, cfg.timezone) + ', '}${F.heure(e.t, cfg.timezone)} : ${e.titre}${att(e)}`);
  }
  async function bilanText(days) {
    const b = V.bilan(await A.income(creds, days, now()), now(), cfg.timezone), d = days <= 7 ? b.d7 : b.d30;
    if (!b.n) return `Aucun trade fermé sur les ${days} derniers jours.`;
    const L = [`Résultat net : ${signe(d.net)}.`, `Gains et pertes des trades fermés : ${signe(d.pnl)}. Frais : ${signe(d.fees)}. Financement : ${signe(d.funding)}.`];
    const dd = b.days.slice(-days), up = dd.filter(x => x.net > 0.005).length, dn = dd.filter(x => x.net < -0.005).length;
    L.push(`${plur(up, 'jour')} dans le vert, ${dn} dans le rouge.`);
    const best = dd.reduce((m, x) => (!m || x.net > m.net ? x : m), null), worst = dd.reduce((m, x) => (!m || x.net < m.net ? x : m), null);
    if (best && best.net > 0) L.push(`Meilleur jour : ${F.jour(best.t, cfg.timezone)}, ${signe(best.net)}.`);
    if (worst && worst.net < 0) L.push(`Jour le plus dur : ${F.jour(worst.t, cfg.timezone)}, ${signe(worst.net)}.`);
    if (days > 7 && b.symbols.length) L.push(`Ce qui a le plus rapporté : ${b.symbols.filter(s => s.net > 0).slice(0, 3).map(s => `${F.coin(s.symbol)} ${signe(s.net)}`).join(', ') || 'rien'}. Ce qui a le plus coûté : ${b.symbols.filter(s => s.net < 0).slice(-3).reverse().map(s => `${F.coin(s.symbol)} ${signe(s.net)}`).join(', ') || 'rien'}.`);
    return L.join('\n');
  }

  // Avec un jeton GitHub limité au dépôt de Vigie, le Garde lance lui-même la veille (calendrier, actualités) toutes les deux heures,
  // sans dépendre de l'horloge de GitHub. Le jeton ne sert qu'à cela.
  // attente : âge de la dernière annonce dont on attend le chiffre publié (null s'il n'y en a pas). Dans ce cas la veille est relancée plus souvent :
  // 2 minutes après l'annonce, puis toutes les 6 minutes pendant une demi-heure, puis tous les quarts d'heure (3 heures au plus).
  async function declencher(t, attente) {
    if (!cfg.githubToken) return;
    const depuis = t - (st.veilleAt || 0); let du = depuis >= 2 * HOUR - MIN;                     // le rythme ordinaire
    if (!du && attente != null && attente >= 2 * MIN) {
      const dejaApres = (st.veilleAt || 0) >= t - attente + 2 * MIN - 5000;                        // déjà lancée depuis « annonce + 2 minutes » ?
      du = !dejaApres || depuis >= (attente < 30 * MIN ? 6 : 15) * MIN - 5000;
    }
    if (!du) return;
    st.veilleAt = t;
    st.veilleAt = t;
    try {
      const r = await fetch(`${ghBase}/repos/${cfg.githubRepo}/actions/workflows/veille.yml/dispatches`, { method: 'POST', headers: { authorization: 'Bearer ' + cfg.githubToken, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'vigie-garde' }, body: JSON.stringify({ ref: 'main' }) });
      if (r.status === 204) { if (st.veilleKo) log('veille : de nouveau lancée normalement.'); st.veilleKo = false; }
      else if (!st.veilleKo) { st.veilleKo = true; log(`veille : GitHub refuse le lancement (réponse ${r.status}). Le jeton est peut-être expiré : sudo vigie-garde config`); }
    } catch (e) { log('veille : lancement impossible (' + e.message + ')'); }
  }

  // ---------- Bitaxe (version 4.14) ----------
  const btc = adresseBtc(cfg.btcAdresse), btcCourt = btc.slice(0, 8) + '…' + btc.slice(-6), btcFmt = x => F.fr(x / 1e8, 8).replace(/0{1,5}$/, '') + ' BTC';
  const REPONDS = '👉 Appuie sur le bouton « J\'ai vu » ou réponds OK. Sans réponse, je continue de te le rappeler.';
  const BOUTON = { keyboard: [[{ text: '🎉 J\'ai vu' }]], resize_keyboard: true, one_time_keyboard: true };
  // Un bloc n'est noté « annoncé » que si le message est vraiment parti : sinon il repart au passage suivant.
  async function bitaxe(t) {
    if (!btc) return;
    if (!st.btc || st.btc.adr !== btc) st.btc = { adr: btc, at: 0, lu: 0, dit: [], att: [] };
    // Le gain annoncé est rappelé tant qu'il n'a pas répondu : tous les quarts d'heure pendant deux heures, puis toutes les heures, jour et nuit, sans fin.
    for (const x of st.btc.att.slice()) {
      if (t - x.sent < (t - x.t0 < 2 * HOUR ? 15 : 60) * MIN - 5000) continue;
      if (await say(`🔔 Rappel ${x.n + 1} : TON BITAXE A TROUVÉ UN BLOC ! ${btcFmt(x.sats)} sont sur ton adresse ${btcCourt}.\nLa preuve : https://mempool.space/tx/${x.id}\n\n${REPONDS}`, BOUTON)) { x.sent = t; x.n++; save(); }
    }
    if (t - st.btc.at < cfg.btcMinutes * MIN - 5000) return;
    st.btc.at = t;
    let l; try { l = await blocsGagnes(btc, o.btcBases); } catch (e) { logRare('bitaxe : adresse non lue (' + e.message + ')', t); return; }
    st.btc.lu = t;
    for (const x of l) if (!st.btc.dit.includes(x.id)) {
      const ok = await say(`🎉🎉🎉 TON BITAXE A TROUVÉ UN BLOC !\n${btcFmt(x.sats)} sont arrivés sur ton adresse ${btcCourt}, ${F.jour(x.t, cfg.timezone)} à ${F.heure(x.t, cfg.timezone)} (bloc ${x.bloc}).\n\nTu ne peux pas les dépenser tout de suite : Bitcoin les bloque pendant 100 blocs, environ 17 heures. C'est normal.\nLa preuve : https://mempool.space/tx/${x.id}\n\n${ICON.rouge} Ne donne tes 24 mots à personne et ne paie aucun « frais » pour recevoir ce gain : ceux qui te le demanderont sont des escrocs.\n\n${REPONDS}`, BOUTON);
      if (ok) { st.btc.dit.push(x.id); st.btc.att.push({ id: x.id, sats: x.sats, t0: t, sent: t, n: 0 }); save(); } else st.btc.at = 0;
    }
  }
  async function bitaxeText() {
    if (!btc) return 'La surveillance du Bitaxe n\'est pas réglée.';
    const l = await blocsGagnes(btc, o.btcBases);
    return (l.length ? `🎉 ${plur(l.length, 'bloc')} trouvé${l.length > 1 ? 's' : ''} : ${btcFmt(l.reduce((n, x) => n + x.sats, 0))}.` : 'Pas encore de bloc trouvé. Je regarde toutes les ' + cfg.btcMinutes + ' minutes et je t\'écris tout de suite si ça arrive.') + `\nTon adresse : https://mempool.space/address/${btc}`;
  }

  // ---------- un passage ----------
  // ---------- carnet de bord (version 4.12) ----------
  // Une position a disparu du compte. Le bilan n'est écrit que si les exécutions de Binance montrent bien un trade fermé sur cette crypto et dans ce sens :
  // une lecture incomplète du compte ne peut donc pas produire un faux « fermé ». Sans trade trouvé, on réessaie aux passages suivants (6 fois, 30 minutes au plus), puis on abandonne sans rien dire.
  async function clotures(t) {
    const out = [], reste = [];
    for (const f of st.fermes.slice(0, 4)) {
      let trip = null;
      try {
        const days = Math.min(30, Math.max(1, Math.ceil((t - f.since) / DAY) + 1));
        const trips = V.roundTrips(await A.fills(creds, [f.symbol], days, t), await A.income(creds, days, t));
        trip = trips.filter(x => x.symbol === f.symbol && x.dir === f.dir && x.exitT >= f.since - 2 * MIN && !st.carnet.some(y => y.id === x.id)).pop() || null;
      } catch (e) { logRare('carnet : ' + e.message, t); }
      if (!trip) { if (++f.n < 6 && t - f.vu < 30 * MIN) reste.push(f); else log('carnet : aucun trade fermé trouvé pour', f.symbol); continue; }
      const c = f.c || {}, L = [];
      L.push(`${trip.net >= 0 ? '✅' : '❌'} ${F.coin(f.symbol)} : ${f.dir > 0 ? 'achat fermé' : 'vente fermée'}, ${signe(trip.net)} en ${F.duree(trip.durH)}, frais compris.`);
      L.push((c.v ? `Feu à l'entrée : ${c.v} (${c.sc}).` : c.anc ? 'Feu à l\'entrée : non noté, la position était ouverte avant le carnet.' : 'Feu à l\'entrée : non lu.')
        + (!c.sv && !c.su && !c.anc && trip.durH * 60 >= cfg.stopGraceMinutes ? ' Aucun stop vu pendant ce trade.' : ''));
      if (c.best > 0 && c.best - trip.net >= cfg.maxLoss) L.push(`Au mieux, la position gagnait ${signe(c.best)}.`);
      st.carnet.push({ id: trip.id, t: trip.exitT, s: f.symbol, d: f.dir, net: Math.round(trip.net * 100) / 100, h: Math.round(trip.durH * 100) / 100, v: c.v || null, sc: c.sc == null ? null : c.sc, sv: !!c.sv, best: c.best || 0, n: Math.round(trip.notional) });
      if (st.carnet.length > 400) st.carnet = st.carnet.slice(-400);
      out.push(L.join('\n'));
    }
    st.fermes = reste.concat(st.fermes.slice(4));
    return out;
  }
  // Le total du carnet, feu par feu : est-ce que les trades pris au feu vert rapportent plus que les autres ?
  function carnetText(days, t) {
    const a = (st.carnet || []).filter(x => x.t >= t - days * DAY);
    if (!a.length) return '';
    const somme = g => g.reduce((s, x) => s + x.net, 0), L = [`${plur(a.length, 'trade')} ${a.length > 1 ? 'fermés' : 'fermé'}, ${signe(somme(a))} au total.`];
    for (const [v, nom] of [['vert', 'Au feu vert'], ['orange', 'Au feu orange'], ['rouge', 'Au feu rouge'], [null, 'Feu non noté']]) {
      const g = a.filter(x => (x.v || null) === v); if (!g.length) continue;
      L.push(`• ${nom} : ${plur(g.length, 'trade')}, ${signe(somme(g))}, ${plur(g.filter(x => x.net > 0).length, 'gagnant')}.`);
    }
    const courts = a.filter(x => x.h < 1);
    if (courts.length >= 2) L.push(`• Tenus moins d'une heure : ${plur(courts.length, 'trade')}, ${signe(somme(courts))}.`);
    return L.join('\n');
  }
  const carnetLigne = x => `• ${F.coin(x.s)} ${x.d > 0 ? 'achat' : 'vente'} : ${signe(x.net)} en ${F.duree(x.h)}${x.v ? ', feu ' + x.v : ''}`;

  async function tick() {
    const t = now(), lo = local(t), out = [];
    if (canTalk && !listening) await commands(0).catch(e => log('commandes Telegram :', e.message));

    // 1. Le compte, si une clé est réglée (et seulement si elle ne sait que lire)
    await checkKey(t).catch(e => log('clé :', e.message));
    let res = null, error = null;
    if (hasKey) {
      let r = null;
      try { r = await read(); }
      catch (e) {
        error = e.message;
        if (e.code === 'key') { if (!st.keyTold) st.keyTold = await say(`${ICON.rouge} Binance refuse la clé du Garde. Je ne vois plus ton compte.\n${e.message}`); }
        else {
          if (!st.downSince) st.downSince = t;
          if (!st.downTold && t - st.downSince >= 10 * MIN) st.downTold = await say(`${ICON.orange} Je n'arrive plus à lire ton compte depuis 10 minutes (${e.message}) Je réessaie chaque minute. Tes positions ne sont plus surveillées pendant ce temps.`);
          log('lecture impossible :', e.message);
        }
      }
      if (r) {
        if (st.downTold || st.keyTold) await say(`${ICON.ok} De nouveau connecté à ton compte. La surveillance reprend.`);
        st.downSince = null; st.downTold = false; st.keyTold = false;
        res = r.res;
        // La liste des ordres stop n'a pas pu être lue en entier : on ne conclut rien, on le note, et on le dit au bout de 10 minutes.
        const connu = res.stopsKnown !== false, GRACE = cfg.stopGraceMinutes * MIN;
        if (!connu) {
          if (!st.stopsDownSince) st.stopsDownSince = t;
          logRare('ordres stop non lus : ' + ((r.snap.warn || []).join(' ; ') || 'raison inconnue'), t);
          if (!st.stopsDownTold && res.totals.n && t - st.stopsDownSince >= 10 * MIN) st.stopsDownTold = await say(`${ICON.orange} Binance ne me renvoie plus la liste de tes ordres stop depuis 10 minutes : je ne peux plus vérifier que tes positions sont protégées. Regarde-les dans Binance. Je réessaie chaque minute.`);
        } else {
          if (st.stopsDownTold) out.push(`${ICON.ok} Je relis de nouveau tes ordres stop.`);
          st.stopsDownSince = null; st.stopsDownTold = false;
        }
        const seenPos = {}, seenAl = {}, attente = {}, nonConfirme = {};
        for (const p of res.positions) {
          const k = p.symbol + (p.dir > 0 ? '+' : '-'); seenPos[k] = true;
          const old = st.positions[k], since = old ? old.since : t;
          // Depuis quand la position est vue SANS stop, sur des lectures complètes. Avant le délai (3 minutes), ce n'est pas une alerte :
          // on laisse le temps de poser le stop après l'entrée, ou de le déplacer (annulation puis nouveau stop).
          const noStop = p.stop ? null : connu ? (old && old.noStop) || t : (old && old.noStop) || null;
          const confirme = !p.stop && connu && noStop != null && t - noStop >= GRACE;
          if (!p.stop && !confirme) { nonConfirme[p.symbol] = true; p.alerts = p.alerts.filter(a => a.code !== 'nostop'); }
          let told = old ? old.told !== false : false;
          if (!told) {
            // Nouvelle position : un seul message, dès que son stop est vu, ou à la fin du délai s'il n'y en a toujours pas.
            if (p.stop || confirme || t - since >= GRACE) {
              out.push(`Nouvelle position. ${posLine(p)}` + p.alerts.filter(a => a.level !== 'info').map(a => `\n${ICON[a.level]} ${a.text}`).join('') + lien(p.symbol, p.dir));
              p.alerts.forEach(a => { st.alerts[a.code + ':' + p.symbol] = { level: a.level, sent: t }; });
              told = true;
            } else attente[p.symbol] = true;                 // on attend encore : ses alertes partiront avec ce message
          } else if (p.stop && st.alerts['nostop:' + p.symbol]) out.push(`${ICON.ok} ${p.sym} : stop détecté${p.stop.price ? ' à ' + F.price(p.stop.price) : ' (stop suiveur)'}.`);
          // Carnet de bord (version 4.12) : ce que le Garde note tant que la position est ouverte, pour le bilan à la fermeture.
          // anc : position déjà ouverte quand le carnet a commencé (son feu à l'entrée n'a pas été noté). v, sc : feu et note à l'entrée, lus dans les 5 premières minutes.
          // r0 : distance du stop du plan à l'entrée (2 fois le mouvement horaire). best : meilleur gain vu. sv : un stop a été vu. su : la liste des stops n'a pas toujours pu être lue.
          const c = old && old.c ? old.c : { anc: !!old, v: null, sc: null, r0: null, best: 0, n: 0, sv: false, su: false, pal: false };
          const jeune = !c.anc && t - since < 5 * MIN, an1 = r.an && r.an[p.symbol];
          if (c.v == null && jeune && p.verdict) { c.v = p.verdict.verdict; c.sc = p.verdict.score; }
          if (c.r0 == null && an1 && an1.ok && an1.atrPct > 0) { c.r0 = Math.max(0.005, 2 * an1.atrPct); if (!jeune && p.pnlPct >= 2 * c.r0) c.pal = true; }      // déjà au-delà du palier quand le suivi commence : pas d'alerte à retardement
          if (p.pnl > c.best) c.best = Math.round(p.pnl);
          if (p.notional > c.n) c.n = Math.round(p.notional);
          if (p.stop) c.sv = true; else if (p.stopUnknown) c.su = true;
          // Palier : la position a gagné deux fois le risque du plan. Une seule alerte par position, jamais avant le message « Nouvelle position ».
          if (cfg.palier && told && c.r0 && !c.pal && p.pnlPct >= 2 * c.r0) {
            c.pal = true;
            out.push(`🎯 ${p.sym} : ${p.dir > 0 ? 'ton achat' : 'ta vente'} gagne ${F.usd(p.pnl)} (${F.pct(p.pnlPct)}), deux fois le risque du plan. Rejoué sur trois ans : un trade sur trois arrive ici, et plus d'un sur quatre de ceux qui finissent au stop y était passé. Tu peux encaisser la moitié et laisser courir le reste tant que la tendance du jour tient.` + lien(p.symbol, p.dir));
          }
          st.positions[k] = { stop: p.stop ? true : connu ? false : !!(old && old.stop), since, told, noStop, c };
        }
        for (const k of Object.keys(st.positions)) if (!seenPos[k]) {
          const o = st.positions[k];
          if (cfg.carnet) st.fermes.push({ symbol: k.slice(0, -1), dir: k.slice(-1) === '+' ? 1 : -1, since: o.since, c: o.c || { anc: true }, vu: t, n: 0 });
          delete st.positions[k];
        }
        if (st.fermes.length) (await clotures(t)).forEach(x => out.push(x));
        res.alerts = res.alerts.filter(a => !(a.code === 'nostop' && nonConfirme[a.symbol]));
        for (const a of res.alerts) {
          if (a.symbol && attente[a.symbol]) continue;
          const k = a.code + ':' + (a.symbol || 'compte'); seenAl[k] = true;
          if (a.level === 'info') continue;
          const old = st.alerts[k];
          if (!old) { out.push(`${ICON[a.level]} ${a.text}`); st.alerts[k] = { level: a.level, sent: t }; }
          else if (a.level === 'rouge' && t - old.sent >= cfg.remindHours * HOUR) { out.push(`${ICON.rouge} Toujours d'actualité : ${a.text}`); old.sent = t; }
        }
        for (const k of Object.keys(st.alerts)) if (!seenAl[k]) delete st.alerts[k];
      }
    }

    // 2. Le marché : grandes annonces, puis les cryptos suivies toutes les quelques minutes
    const m = await macro(t).catch(e => { log('calendrier :', e.message); return { cal: [], out: [], attente: null }; });
    await declencher(t, m.attente);
    m.out.forEach(x => out.push(x));
    if (favs.length && t - st.watchAt >= cfg.watchMinutes * MIN - 5000) (await watch(t, lo.hm, lo.day).catch(e => { log('veille :', e.message); return []; })).forEach(x => out.push(x));
    if (out.length) await say(out.join('\n\n'));

    // 3. Les rendez-vous fixes
    if (st.briefDay !== lo.day && due(lo.hm, cfg.briefAt) && (!hasKey || res)) {
      const L = [`Point du matin, ${F.jour(t, cfg.timezone)}.`].concat(await marketText(t).catch(() => []));
      const ag = agendaLines(m.cal, t, 18 * HOUR);
      if (ag.length) { L.push('Annonces américaines du jour :'); ag.forEach(x => L.push(x)); }
      const cs = await D.calendarState().catch(() => ({ ok: true })); if (!cs.ok) L.push('Le calendrier des annonces n\'est plus à jour : vérifie-les toi-même aujourd\'hui.');
      if (res) { L.push(''); L.push(summary(res, 'Ton compte.')); }
      if (await say(L.join('\n'))) st.briefDay = lo.day;
    }
    if (res && st.eveningDay !== lo.day && due(lo.hm, cfg.eveningAt)) {
      st.eveningDay = lo.day;
      const n = res.totals.n, sans = res.positions.filter(p => !p.stop && !p.stopUnknown).length, inconnus = res.positions.filter(p => p.stopUnknown).length;
      if (n) await say(`Point du soir. Tu gardes ${plur(n, 'position')} pour la nuit, ${F.usd(res.totals.exposure)} engagés.\n` + res.positions.map(p => '• ' + posLine(p)).join('\n') +
        (sans ? `\n${ICON.rouge} ${sans > 1 ? sans + ' positions n\'ont' : 'Une position n\'a'} pas de stop : pendant que tu dors, rien ne limite la perte.` : inconnus ? `\n${ICON.orange} Je n'ai pas pu vérifier ${inconnus > 1 ? 'les stops de ' + inconnus + ' positions' : 'le stop d\'une position'} : regarde dans Binance avant de dormir.` : `\n${ICON.ok} Chaque position a son stop.`));
    }
    if (hasKey && res && lo.dimanche && st.weekKey !== lo.day && due(lo.hm, cfg.weeklyAt)) {
      try { const ct = carnetText(7, t); if (await say('Bilan de la semaine.\n' + await bilanText(7) + (ct ? '\n\nTon carnet, feu par feu.\n' + ct : ''))) st.weekKey = lo.day; } catch (e) { log('bilan de la semaine :', e.message); }
    }
    await bitaxe(t).catch(e => log('bitaxe :', e.message));
    save();
    return error ? { error, sent: out } : { res, sent: out };
  }

  // Commandes reçues sur Telegram, uniquement depuis la conversation autorisée.
  const AIDE = () => `Je suis le Garde de Vigie.${hasKey ? ' Je surveille ton compte Binance en lecture seule et je t\'écris quand quelque chose demande ton attention : position sans stop, perte au-delà de ta limite, trop d\'argent engagé, liquidation proche, marché qui se retourne.' : ' Ton compte Binance n\'est pas encore branché : pour l\'instant je veille seulement sur le marché.'}\n\n` +
    'Écris le nom d\'une crypto (par exemple SOL) pour avoir son analyse.\n/marche : l\'humeur du marché et tes cryptos suivies.\n/agenda : les grandes annonces de la semaine.\n/etat : tes positions maintenant.\n/bilan : ton résultat sur 7 et 30 jours.\n/carnet : tes derniers trades, feu par feu.' + (btc ? '\n/bitaxe : ton Bitaxe a-t-il trouvé un bloc ?' : '');
  let listening = false;
  async function listen() {                              // boucle d'écoute : Telegram garde la demande ouverte jusqu'au prochain message
    listening = true;
    for (;;) { try { await commands(25); } catch (e) { log('commandes Telegram :', e.message); await new Promise(r => setTimeout(r, 15000)); } }
  }
  async function commands(wait) {
    const ups = await tg('getUpdates', { offset: st.tgOffset, timeout: wait || 0, allowed_updates: ['message'] });
    for (const u of ups || []) {
      st.tgOffset = u.update_id + 1;
      const m = u.message; if (!m || String(m.chat.id) !== String(cfg.telegramChat)) continue;
      const raw = String(m.text || '').trim(), txt = raw.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      try {
        if (st.btc && st.btc.att && st.btc.att.length && /^(\W*(j.?ai vu|vu|ok|okay|oui|merci)\b)/.test(txt)) {
          st.btc.att = []; save(); log('bitaxe : gain vu, rappels arrêtés.');
          await say('✅ C\'est noté, j\'arrête les rappels. Félicitations ! 🎉\nLes bitcoins seront utilisables environ 17 heures après le bloc. Garde tes 24 mots pour toi.', { remove_keyboard: true });
        } else if (txt.startsWith('/etat')) await say(hasKey ? summary((await read()).res, 'État de ton compte.') : 'Ton compte Binance n\'est pas encore branché au Garde.');
        else if (txt.startsWith('/bilan')) await say(hasKey ? 'Sur 7 jours.\n' + await bilanText(7) + '\n\nSur 30 jours.\n' + await bilanText(30) : 'Ton compte Binance n\'est pas encore branché au Garde.');
        else if (txt.startsWith('/carnet')) { const ct = carnetText(30, now()); await say(!hasKey ? 'Ton compte Binance n\'est pas encore branché au Garde.' : ct ? 'Ton carnet, 30 derniers jours.\n' + ct + '\n\nDerniers trades :\n' + st.carnet.slice(-5).reverse().map(carnetLigne).join('\n') : 'Ton carnet est encore vide. Il se remplit tout seul, à chaque trade fermé.'); }
        else if (txt.startsWith('/bitaxe')) await say(await bitaxeText());
        else if (txt.startsWith('/marche')) await say((await marketText(now())).join('\n') || 'Le marché ne répond pas pour l\'instant.');
        else if (txt.startsWith('/agenda')) { const ag = agendaLines(await D.calendar().catch(() => []), now(), 8 * 24 * HOUR); await say(ag.length ? 'Grandes annonces américaines à venir :\n' + ag.join('\n') : 'Aucune grande annonce américaine connue pour les prochains jours.'); }
        else if (/^(\/aide|\/start|bonjour|salut|hello|coucou)/.test(txt)) await say(AIDE());
        else {
          const cmd = /^\/analyse\s+([a-z0-9]{2,12})/.exec(txt), w = cmd || /^([a-z0-9]{2,12})$/.exec(txt);
          let a = null; if (w) { try { a = await analyse(symOf(w[1])); } catch (e) { a = null; } }
          if (a && a.ok) await say(analyseText(a));
          else if (cmd) await say(`Je ne trouve pas ${cmd[1].toUpperCase()} parmi les contrats de Binance. Vérifie le nom, par exemple SOL ou INJ.`);
          else if (raw) await say('Je n\'ai pas compris. Écris le nom d\'une crypto (par exemple SOL), ou envoie /aide.');
        }
      } catch (e) { await say(`${ICON.orange} Je n'ai pas pu répondre : ${e.message}`); }
    }
    if (ups && ups.length) save();
  }
  async function diag(print) {
    const dort = ms => new Promise(res => setTimeout(res, globalThis.VIGIE_SANS_PAUSE ? 0 : ms)), hote = globalThis.VIGIE_BASE || 'https://fapi.binance.com', N = 10;
    print('Diagnostic du Garde. Rien n\'est envoyé sur Telegram.');
    let ko = 0, lent = 0;
    for (let i = 0; i < N; i++) {
      const t0 = Date.now();
      try { const x = await fetch(hote + '/fapi/v1/time', { cache: 'no-store' }); await x.text(); if (!x.ok) { ko++; print(`   demande ${i + 1} : réponse ${x.status}`); } }
      catch (e) { ko++; print(`   demande ${i + 1} : ${hide(String((e.cause && (e.cause.code || e.cause.message)) || e.message))}`); }
      lent = Math.max(lent, Date.now() - t0); await dort(300);
    }
    print(`1. Réseau vers Binance : ${N - ko} réponses sur ${N}, la plus lente en ${lent} ms.`);
    if (!hasKey) { print('2. Compte Binance : pas encore branché.'); return ko === 0; }
    let ok = ko === 0;
    for (let i = 1; i <= 3; i++) {
      try {
        const { snap, res } = await read();
        if (!snap.stopsKnown) ok = false;
        print(`2.${i} Compte : ${plur(res.totals.n, 'position')} ; liste des ordres stop ${snap.stopsKnown ? 'lue en entier' : 'NON LUE (' + hide((snap.warn || []).join(' ; ')) + ')'}.`);
        for (const p of res.positions) {
          print(`   ${p.sym}, ${p.mot} : stop ${V.stopTexte(p)}.`);
          const os = snap.orders.filter(o => o.symbol === p.symbol);
          if (!os.length) print('      aucun ordre en attente sur ce contrat');
          os.forEach(o => print(`      ordre ${o.side} ${o.type}${o.pside && o.pside !== 'BOTH' ? ' ' + o.pside : ''}, déclenchement ${o.trigger ? F.price(o.trigger) + (o.trigger > p.mark ? ' (au-dessus du prix)' : ' (au-dessous du prix)') : 'non renseigné'}${o.close ? ', ferme la position' : ''}${o.reduce ? ', réduction seule' : ''}`));
        }
      } catch (e) { ok = false; print(`2.${i} Compte : lecture impossible. ${hide(e.message)}`); }
      if (i < 3) await dort(3000);
    }
    for (const [n, jours] of [[3, 7], [4, 30]]) {
      const t0 = Date.now();
      try { await bilanText(jours); print(`${n}. Bilan sur ${jours} jours : lu en ${Date.now() - t0} ms.`); } catch (e) { ok = false; print(`${n}. Bilan sur ${jours} jours : lecture impossible. ${hide(e.message)}`); }
    }
    return ok;
  }
  return { tick, listen, commands, read, say, summary, diag, tg, cfg, favs, get hasKey() { return hasKey; }, canTalk, checkKey, hide, rights: () => A.rights(creds), analyse, analyseText, marketText, bilanText, bitaxe, bitaxeText, btc, state: () => st };
}

// ---------- réglage guidé ----------
async function configure(file) {
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  let muet = false, attente = null, ferme = false; const lignes = [], ecrit = rl._writeToOutput.bind(rl);
  rl._writeToOutput = s => { if (!muet) ecrit(s); else if (/[\r\n]/.test(s)) ecrit('\n'); };          // saisie cachée : rien ne s'affiche pendant la frappe
  rl.on('line', l => { if (attente) { const f = attente; attente = null; f(l); } else lignes.push(l); });
  rl.on('close', () => { ferme = true; if (attente) { const f = attente; attente = null; f(''); } });
  const ask = (q, cache) => new Promise(res => {
    process.stdout.write(q); muet = !!cache && !!process.stdin.isTTY;
    const fin = v => { muet = false; if (!process.stdin.isTTY) process.stdout.write('\n'); res(String(v).trim()); };
    if (lignes.length) fin(lignes.shift()); else if (ferme) fin(''); else attente = fin;
  });
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* pas encore de réglages */ }
  const write = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 }); try { fs.chmodSync(file, 0o600); } catch (e) { /* déjà protégé */ } };
  const tgBase = process.env.VIGIE_TELEGRAM_BASE || 'https://api.telegram.org';
  const tg = async (token, method, body) => { const r = await fetch(`${tgBase}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); const j = await r.json().catch(() => null); if (!j || !j.ok) throw new Error((j && j.description) || 'réponse ' + r.status); return j.result; };
  console.log('\nRéglage du Garde. Pour garder un réglage tel qu\'il est, appuie simplement sur Entrée.\n');

  console.log(`1. Telegram ${cfg.telegramToken && cfg.telegramChat ? '(déjà réglé)' : '(pas encore réglé)'}`);
  const token = await ask('   Jeton du bot, donné par @BotFather (la saisie reste cachée) : ', true);
  if (token) {
    try {
      const me = await tg(token, 'getMe');
      console.log(`   Bot reconnu : @${me.username}.`);
      console.log(`   Maintenant, sur le téléphone qui doit recevoir les alertes : ouvre Telegram, cherche @${me.username} et envoie-lui « bonjour ».`);
      console.log('   J\'attends ce message (3 minutes au plus)…');
      let chat = null; const limit = Date.now() + 180000;
      while (!chat && Date.now() < limit) {
        const ups = await tg(token, 'getUpdates', { timeout: 0, allowed_updates: ['message'] }).catch(() => []);
        const last = (ups || []).filter(u => u.message && u.message.chat && u.message.chat.type === 'private').pop();
        if (last) { chat = last.message.chat; await tg(token, 'getUpdates', { offset: last.update_id + 1, timeout: 0 }).catch(() => {}); }      // ce message est traité : le Garde n'y répondra pas une seconde fois
        else await new Promise(r => setTimeout(r, 3000));
      }
      const qui = chat ? [chat.first_name, chat.last_name].filter(Boolean).join(' ') + (chat.username ? ' (@' + chat.username + ')' : '') : '';
      if (chat && !/^o/i.test(await ask(`   Message reçu de : ${qui || 'sans nom'}. Est-ce bien la bonne personne ? (o/n) : `))) { chat = null; console.log('   Conversation refusée : rien n\'a été enregistré.'); }
      else if (!chat) console.log('   Aucun message reçu : Telegram n\'a pas été modifié. Relance le réglage quand tu veux.');
      if (chat) {
        cfg.telegramToken = token; cfg.telegramChat = String(chat.id); write();
        await tg(token, 'sendMessage', { chat_id: chat.id, text: 'Le Garde de Vigie est relié à cette conversation. Envoie /aide pour voir ce qu\'il sait faire.' }).catch(() => {});
        console.log('   Conversation enregistrée. Un message de confirmation vient de partir.');
      }
    } catch (e) { console.log(`   Telegram refuse ce jeton (${e.message}). Rien n'a été modifié.`); }
  }

  console.log(`\n2. Compte Binance en lecture seule ${cfg.binanceKey ? '(déjà réglé)' : '(pas encore réglé)'}`);
  console.log('   La clé doit avoir pour seule permission « Activer la lecture ». Jamais « Trading », jamais « Retraits ».');
  console.log('   Le mieux : une clé créée rien que pour le Garde (pas celle du téléphone), que Binance limite à l\'adresse de cette machine.');
  let ip = ''; try { const r = await fetch(process.env.VIGIE_IP_URL || 'https://checkip.amazonaws.com', { signal: AbortSignal.timeout(4000) }); const x = (await r.text()).trim(); if (/^\d{1,3}(\.\d{1,3}){3}$/.test(x)) ip = x; } catch (e) { /* adresse inconnue : on s'en passe */ }
  if (ip) console.log(`   Adresse de cette machine, à coller dans Binance à « Restreindre l'accès aux adresses IP de confiance » : ${ip}`);
  const key = await ask('   Clé API : ');
  if (key) {
    const secret = await ask('   Clé secrète (la saisie reste cachée) : ', true);
    try {
      const c = { key, sign: async qs => crypto.createHmac('sha256', secret).update(qs).digest('hex') };
      const snap = await A.snapshot(c), r = await A.rights(c);
      if (r.can.length) console.log(`   Cette clé autorise ${r.can.join(', ')} : je refuse de l'enregistrer.\n   Dans Binance, supprime-la et crée-en une nouvelle avec la seule case « Activer la lecture ».`);
      else {
        cfg.binanceKey = key; cfg.binanceSecret = secret; write();
        console.log(`   Compte lu : ${plur(snap.positions.length, 'position')} ouverte${snap.positions.length > 1 ? 's' : ''}.`);
        console.log(r.known ? '   Droits vérifiés auprès de Binance : lecture seule.' : '   Droits pas encore vérifiés (Binance n\'a pas répondu) : le Garde le fera au démarrage.');
        if (r.ipRestrict === true) console.log('   Clé limitée à des adresses de confiance : même volée, elle ne servirait à rien ailleurs.');
        else if (r.ipRestrict === false) console.log(`   Conseil : dans Binance, limite cette clé à l'adresse de cette machine${ip ? ' (' + ip + ')' : ''}. Volée, elle ne servirait alors à rien ailleurs.`);
      }
    } catch (e) { console.log(`   Lecture impossible : ${e.message}\n   La clé n'a pas été enregistrée.`); }
  }

  console.log('\n3. Cryptos suivies');
  const cur = (cfg.favoris || DEFAULTS.favoris).join(' ');
  const fav = await ask(`   Liste séparée par des espaces [${cur}] : `);
  if (fav) cfg.favoris = fav.split(/[\s,;]+/).map(s => s.toUpperCase().replace(/USDT$/, '').replace(/[^A-Z0-9]/g, '')).filter(Boolean).slice(0, 10);
  const loss = await ask(`   Perte maximale acceptée par trade, en dollars [${cfg.maxLoss || DEFAULTS.maxLoss}] : `);
  if (+loss > 0) cfg.maxLoss = Math.round(+loss);
  const size = await ask(`   Taille habituelle d'une position, en dollars [${cfg.usualSize || DEFAULTS.usualSize}] : `);
  if (+size > 0) cfg.usualSize = Math.round(+size);
  console.log(`\n4. Lancement de la veille par le Garde, facultatif ${cfg.githubToken ? '(déjà réglé)' : '(pas réglé)'}`);
  console.log('   Jeton GitHub « fine-grained » limité au seul dépôt vigie, permission « Actions : lecture et écriture ». Entrée pour passer.');
  const gh = await ask('   Jeton (la saisie reste cachée) : ', true);
  if (gh) {
    const repo = cfg.githubRepo || DEFAULTS.githubRepo, ghBase = process.env.VIGIE_GITHUB_BASE || 'https://api.github.com';
    try {
      const r = await fetch(`${ghBase}/repos/${repo}/actions/workflows/veille.yml`, { headers: { authorization: 'Bearer ' + gh, accept: 'application/vnd.github+json', 'user-agent': 'vigie-garde' } });
      if (r.status === 200) { cfg.githubToken = gh; console.log('   Jeton accepté : le Garde lancera la veille toutes les deux heures.'); }
      else console.log(`   GitHub refuse ce jeton (réponse ${r.status}). Il n'a pas été enregistré.`);
    } catch (e) { console.log(`   GitHub ne répond pas (${e.message}). Le jeton n'a pas été enregistré.`); }
  }
  write(); rl.close();
  console.log('\nRéglages enregistrés. Redémarre le Garde pour qu\'il les prenne en compte (la commande « vigie-garde config » le fait toute seule).');
}

// L'adresse reste dans les réglages de la machine, jamais dans le dépôt public. Aucun autre réglage n'est touché.
async function reglerBitaxe(file, a) {
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8')), non = /^(non|stop)$/i.test(a || ''), adr = non ? '' : adresseBtc(a);
  if (!non && !adr) { console.log('Cette adresse Bitcoin n\'est pas valide. Rien n\'a été modifié.'); process.exitCode = 1; return; }
  const bases = process.env.VIGIE_BTC ? [process.env.VIGIE_BTC] : undefined;
  if (adr) try { console.log(`Adresse lue : ${plur((await blocsGagnes(adr, bases)).length, 'bloc')} trouvé pour l'instant.`); } catch (e) { console.log(`Adresse impossible à lire depuis cette machine (${e.message}). Rien n'a été modifié.`); process.exitCode = 1; return; }
  cfg.btcAdresse = adr; fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  if (!adr) return console.log('Surveillance du Bitaxe arrêtée.');
  const g = createGarde({ config: cfg, telegramBase: process.env.VIGIE_TELEGRAM_BASE, statePath: process.env.VIGIE_STATE });
  const ok = await g.say(`⛏️ Je surveille maintenant ton Bitaxe. S'il trouve un bloc Bitcoin, je t'écris ici tout de suite, jour et nuit, et je te le rappelle jusqu'à ce que tu répondes. Sinon, je ne te dérange pas.\nPour vérifier quand tu veux : /bitaxe\nTon adresse : https://mempool.space/address/${adr}`);
  console.log(!g.canTalk ? 'Adresse enregistrée, mais Telegram n\'est pas réglé.' : ok ? 'Adresse enregistrée. Message de confirmation envoyé sur Telegram.' : 'Adresse enregistrée, mais le message Telegram n\'est pas parti.');
}

// ---------- vérification du programme, sans réseau ----------
function autotest() {
  const T = 1.7e12;
  const k = (n, step, drift) => { const o = { t: [], o: [], h: [], l: [], c: [], v: [], qv: [], ct: [] }; let p = 100 * Math.pow(1 + drift, -n); for (let i = 0; i < n; i++) { const c = p * (1 + drift + drift * 2 * Math.sin(i * 1.7)); o.t.push(T - (n - i) * step); o.o.push(p); o.h.push(Math.max(p, c) * (1 + drift)); o.l.push(Math.min(p, c) * (1 - drift)); o.c.push(c); o.v.push(1000 + (i % 7) * 50); o.qv.push((1000 + (i % 7) * 50) * c); o.ct.push(T - (n - i) * step + step - 1); p = c; } return o; };
  const inp = { symbol: 'TESTUSDT', now: T, k: { '15m': k(200, 900000, 0.0004), '1h': k(300, 3600000, 0.0016), '4h': k(300, 14400000, 0.004), '1d': k(200, 86400000, 0.012) }, btc: null,
    funding: { last: 0.0001, intervalH: 8 }, oi: [], ls: [], top: [], taker: [], t24: { chgPct: 2, quoteVol: 5e8, high: 0, low: 0 }, book: null, contract: null, ann: [], cal: [] };
  inp.price = inp.k['1h'].c[inp.k['1h'].c.length - 1];
  const a = V.analyze(inp, { maxLoss: 150, usualSize: 10000 });
  if (!a.ok || !(a.long.score > a.short.score) || !a.long.plan || !(a.long.plan.stop < a.price)) throw new Error('le moteur ne donne pas le résultat attendu sur une hausse régulière');
  const b = V.bilan([{ symbol: 'TESTUSDT', incomeType: 'REALIZED_PNL', income: 10, asset: 'USDT', time: T - 1000 }, { symbol: 'TESTUSDT', incomeType: 'COMMISSION', income: -1, asset: 'USDT', time: T - 1000 }], T, 'Europe/Zurich');
  if (Math.abs(b.d7.net - 9) > 1e-9) throw new Error('le bilan ne donne pas le résultat attendu');
  const g = createGarde({ config: {}, statePath: path.join(require('os').tmpdir(), 'vigie-autotest-' + process.pid + '.json'), log: () => {} });
  if (g.hasKey || g.canTalk || g.favs.length !== 3) throw new Error('réglages par défaut inattendus');
  if (typeof A.snapshot !== 'function' || typeof A.income !== 'function' || typeof D.load !== 'function' || typeof D.calendar !== 'function') throw new Error('module incomplet');
  if (!adresseBtc('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4') || adresseBtc('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5')) throw new Error('la vérification des adresses Bitcoin ne marche pas');
  console.log('AUTOTEST OK');
}

async function main() {
  const file = process.env.VIGIE_CONFIG || path.join(__dirname, 'config.json');
  if (process.env.VIGIE_BASE) globalThis.VIGIE_BASE = process.env.VIGIE_BASE;            // réservé aux tests
  if (process.env.VIGIE_VEILLE) globalThis.VIGIE_VEILLE = process.env.VIGIE_VEILLE;
  if (process.env.VIGIE_SPOT) globalThis.VIGIE_SPOT = process.env.VIGIE_SPOT;
  const arg = process.argv[2];
  if (arg === '--autotest') return autotest();
  if (arg === '--config') return configure(file);
  if (arg === '--bitaxe') return reglerBitaxe(file, process.argv[3]);
  let config = {};
  if (fs.existsSync(file)) config = JSON.parse(fs.readFileSync(file, 'utf8'));
  else console.log('Pas encore de réglages : le Garde veille sur le marché avec ses réglages de départ, sans rien envoyer.');
  const g = createGarde({ config, configPath: file, telegramBase: process.env.VIGIE_TELEGRAM_BASE, githubBase: process.env.VIGIE_GITHUB_BASE, statePath: process.env.VIGIE_STATE, btcBases: process.env.VIGIE_BTC ? [process.env.VIGIE_BTC] : undefined });
  if (arg === '--diag') { if (!(await g.diag(x => console.log(x)))) process.exitCode = 1; return; }
  if (arg === '--test') {
    let ok = true;
    try { const L = await g.marketText(Date.now()); if (!L.some(x => x.startsWith('•'))) throw new Error('aucune crypto lue'); console.log('1. Marché : lecture réussie.\n' + clean(L.join('\n'))); }
    catch (e) { ok = false; console.log('1. Marché : lecture impossible (' + e.message + ')'); }
    let compte = '';
    if (g.hasKey) {
      try { compte = clean(g.summary((await g.read()).res, 'État de ton compte.')); console.log('\n2. Compte Binance : lecture réussie.\n' + compte); } catch (e) { ok = false; console.log('\n2. Compte Binance : lecture impossible. ' + e.message); }
      try {
        const r = await g.rights();
        if (r.can.length) { ok = false; console.log(`   Droits de la clé : ELLE AUTORISE ${r.can.join(', ')}. Supprime-la dans Binance et recrée-la en lecture seule.`); }
        else console.log('   Droits de la clé : ' + (r.known ? 'lecture seule, vérifié auprès de Binance' : 'pas pu vérifier pour l\'instant') + (r.ipRestrict === true ? ', limitée à des adresses de confiance.' : r.ipRestrict === false ? ', utilisable depuis n\'importe quelle adresse (conseil : la limiter à cette machine).' : '.'));
      } catch (e) { console.log('   Droits de la clé : pas pu vérifier (' + e.message + ').'); }
    }
    else console.log('\n2. Compte Binance : pas encore branché.');
    if (g.canTalk) { const sent = await g.say('Essai du Garde : la connexion à Telegram fonctionne.' + (compte ? '\n\n' + compte : '')); if (!sent) ok = false; console.log('\n3. Telegram : ' + (sent ? 'message d\'essai envoyé.' : 'le message n\'est pas parti, vérifie le jeton et la conversation.')); }
    else console.log('\n3. Telegram : pas encore réglé.');
    if (!ok) process.exitCode = 1;
    return;
  }
  console.log(`Garde démarré. Un passage toutes les ${g.cfg.everySeconds} secondes. Compte Binance : ${g.hasKey ? 'branché' : 'pas encore branché'}. Telegram : ${g.canTalk ? 'réglé' : 'pas encore réglé'}. Cryptos suivies : ${g.favs.map(F.coin).join(', ') || 'aucune'}. Lancement de la veille : ${g.cfg.githubToken ? 'par le Garde' : 'par GitHub seul'}.`);
  if (g.canTalk) g.listen();
  for (;;) {
    try { await g.tick(); } catch (e) { console.error(new Date().toISOString(), 'erreur inattendue :', g.hide(e.message)); }
    await new Promise(r => setTimeout(r, g.cfg.everySeconds * 1000));
  }
}
module.exports = { createGarde, DEFAULTS, adresseBtc };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
