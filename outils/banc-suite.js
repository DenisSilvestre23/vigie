// Suite du banc d'essai (à coller dans la page de Vigie APRÈS banc.js et BT.load).
// Sert à rejouer la revue du 9 décembre 2026 : note du vrai moteur, plan « stop du moteur, sortie au feu rouge ou 7 jours ».
// Rappel : coller ce fichier en UN appel sans « await » avant (la page interdit eval après une attente).
// Ordre : BT.load(BT.SYMS, 365) -> BT.scan3(BT.SYMS, BT.start, BT.now).then(r => { BT.rows = r; BT.prep(); BT.cand(x => x.score, 'real'); })
BT.SYMS = BT.SYMS || ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'INJUSDT', 'NEARUSDT', 'HYPEUSDT', 'ARBUSDT', 'XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT', 'ADAUSDT', 'BNBUSDT', 'LINKUSDT', '1000PEPEUSDT'];
BT.q = BT.q || (r => Math.min(3, Math.floor(4 * (r.t - BT.start) / (BT.now - BT.start))));
BT.scan3 = async (syms, from, to) => {
  const V = window.Vigie, H = 3600000, rows = [], o = { maxLoss: 150, usualSize: 10000 }; let n = 0;
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const sc = x => x ? x.score : null;
  for (const s of syms) for (let t = Math.ceil(from / H) * H; t <= to; t += H) {
    const inp = BT.inputAt(s, t, {}); if (!inp) continue; const a = V.analyze(inp, o); if (!a.ok) continue;
    const T = a.coin.tfs, B = a.btc ? a.btc.tfs : T, h1 = T['1h'], cf = a.crowd, A = a.atr1h;
    const lv = (arr, strong) => arr.filter(l => !strong || l.w >= 2).slice(0, 8).map(l => +(l.dist / A).toFixed(2)).filter(x => x <= 14);
    const base = { s, t, atr: A, vol: a.vol24, tf: [sc(T['15m']), sc(h1), sc(T['4h']), sc(T['1d'])], btf: [sc(B['4h']), sc(B['1d'])], rsi1: h1.rsi, x1: (a.price - h1.e20) / A, f8: cf.fund8h == null ? null : cf.fund8h, lsr: cf.lsRank == null ? null : cf.lsRank };
    for (const sd of [a.long, a.short]) { const p = sd.plan, d = sd.dir; rows.push(Object.assign({ d, score: sd.score, v: sd.verdict, pts: sd.pts, cr: sd.crowdRisk, entry: p.entry, stop: p.stop, lvb: lv(d > 0 ? a.levels.sup : a.levels.res, false), lva: lv(d > 0 ? a.levels.res : a.levels.sup, true) }, base)); }
    if (++n % 150 === 0) await tick();
  }
  return rows;
};
BT.prep = () => { BT.by = {}; for (const r of BT.rows) (BT.by[r.s + r.d] = BT.by[r.s + r.d] || []).push(r); };
// r[key] = note ; r['u' + key] = nombre d'heures avant que cette note passe sous 45 (feu rouge)
BT.cand = (f, key) => { const H = 3600000; for (const r of BT.rows) r[key] = f(r); for (const k in BT.by) { const a = BT.by[k]; let next = null; for (let i = a.length - 1; i >= 0; i--) { if (a[i][key] < 45) next = a[i].t; a[i]['u' + key] = next == null ? 9999 : Math.max(1, Math.round((next - a[i].t) / H)); } } };
// Une position à la fois par crypto et par sens. planFn(r) -> { stop, target (ou null), maxH, trail }
BT.trades3 = (pick, planFn) => { const out = []; for (const k in BT.by) { let free = 0; for (const r of BT.by[k]) { if (r.t < free || !pick(r)) continue; const pl = planFn(r); const x = BT.run(r.s, r.t, r.d, r.entry, pl.stop, pl.target, pl.maxH, pl.trail); if (!x) continue; x.row = r; out.push(x); free = x.exitT; } } return out; };
BT.fmt = tr => { const n = tr.length; if (!n) return '0'; const sum = tr.reduce((a, x) => a + x.r, 0); return n + ' tr ' + Math.round(100 * tr.filter(x => x.r > 0).length / n) + '% ' + (sum / n >= 0 ? '+' : '') + (sum / n).toFixed(2) + 'R ' + Math.round(tr.reduce((a, x) => a + x.hours, 0) / n) + 'h tot ' + sum.toFixed(0) + 'R [' + [0, 1, 2, 3].map(q => { const g = tr.filter(x => BT.q(x.row) === q); return g.length ? (g.reduce((a, x) => a + x.r, 0) / g.length).toFixed(2) : '–'; }).join(' ') + ']'; };
BT.half = tr => { const mid = (BT.start + BT.now) / 2, g = h => { const x = tr.filter(t => (t.row.t < mid) === (h === 0)); return x.length ? x.length + ' tr ' + (x.reduce((a, t) => a + t.r, 0) / x.length).toFixed(2) + 'R' : '0'; }; return '1re moitié ' + g(0) + ' | 2e moitié ' + g(1); };
// Le contrôle de référence (résultat du 9 décembre 2026, moteur 4.5 : 1561 tr 24% +0.20R [0.21 0.21 0.32 0.09], moitiés 0.21 / 0.19) :
BT.reference = () => { const g = BT.trades3(r => r.v === 'vert', r => ({ stop: r.stop, target: null, maxH: Math.min(168, r.ureal) })); return BT.fmt(g) + ' || ' + BT.half(g); };
