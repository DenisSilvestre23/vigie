// Suite « trade dans la journée » du banc d'essai (15 décembre 2026). À charger dans la page de Vigie après banc.js et banc-3ans.js.
// Question posée : quand une crypto passe au feu vert, est-il déjà trop tard pour un trade fermé dans la journée ? Que vaudrait une entrée plus précoce ?
// Lancement :
//   await BT.load(BT.SYMS, 1245); BT.from = BT.now - 1095 * 86400000
//   BT.rows = await BT.scan5(BT.SYMS, BT.from, BT.now); BT.prep5()
//   BT.essai(r => r.v === 'vert', null, 24, 2)          // entrée au feu vert, sortie au plus tard 24 h après, stop à 2 fois le mouvement horaire
// Rien n'est modifié dans l'appli : le banc ne fait que lire des prix passés et rejouer le moteur dessus.
BT.scan5 = async (syms, from, to) => {
  const V = window.Vigie, H = 3600000, rows = [], o = { maxLoss: 150, usualSize: 10000 }; let n = 0; BT.done4 = 0;
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  for (const s of syms) {
    for (let t = Math.ceil(from / H) * H; t <= to; t += H) {
      const inp = BT.inputAt2(s, t); if (!inp) continue; const a = V.analyze(inp, o); if (!a.ok) continue;
      const T = a.coin.tfs, j = T['1d'], jb = a.btc && a.btc.tfs['1d'], h1 = T['1h'], q = T['15m'], k15 = inp.k['15m'].c, p24 = k15[k15.length - 97], A = a.atr1h;
      for (const sd of [a.long, a.short]) { const p = sd.pts, d = sd.dir;
        rows.push({ s, t, d, score: sd.score, v: sd.verdict, ptr: p.trend, pti: p.timing, pc: p.crowd, entry: sd.plan.entry, stop: sd.plan.stop, atr: A,
          dj: j ? d * j.score : null, c4: T['4h'] ? d * T['4h'].score : null, c1: h1 ? d * h1.score : null, c15: q ? d * q.score : null, bj: jb ? d * jb.score : null,
          ex: h1 && A > 0 ? d * (a.price - h1.e20) / A : null,          // écart du prix à sa moyenne 1 h, en mouvements horaires, dans le sens du trade
          m24: p24 > 0 && A > 0 ? d * (a.price - p24) / A : null }); }  // chemin déjà parcouru en 24 h, en mouvements horaires, dans le sens du trade
      if (++n % 150 === 0) await tick();
    }
    BT.done4++;
  }
  return rows;
};
// Chaque ligne connaît la ligne de l'heure d'avant (même crypto, même sens) : r.pv. Signaux de sortie : tendance du jour contre (udj), tendance 1 h contre (u1), feu rouge (u45).
BT.prep5 = () => {
  BT.prep(); const H = 3600000;
  for (const k in BT.by) { const a = BT.by[k]; for (let i = 0; i < a.length; i++) a[i].pv = i && a[i].t - a[i - 1].t === H ? a[i - 1] : null; }
  BT.until(r => r.dj != null && r.dj <= -0.25, 'udj'); BT.until(r => r.c1 != null && r.c1 <= -0.25, 'u1'); BT.until(r => r.score < 45, 'u45');
  return BT.rows.length + ' lignes';
};
BT.moitie = r => (r.t - BT.from < (BT.now - BT.from) / 2 ? 0 : 1);
// Résumé d'une liste de trades : résultat NET moyen en R (frais, financement, glissement au stop), par moitié et par année.
BT.res = tr => {
  const n = tr.length; if (!n) return 'aucun trade';
  const m = a => (a.length ? a.reduce((s, x) => s + x.n, 0) / a.length : NaN), f = v => (isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) : '–');
  const mu = m(tr), sd = Math.sqrt(tr.reduce((s, x) => s + (x.n - mu) ** 2, 0) / Math.max(1, n - 1)), tt = sd ? mu / (sd / Math.sqrt(n)) : 0;
  return n + ' tr, ' + Math.round(100 * tr.filter(x => x.n > 0).length / n) + '% gagn., ' + f(mu) + ' R (t ' + tt.toFixed(1) + '), moitiés ' + f(m(tr.filter(x => BT.moitie(x.row) === 0))) + ' / ' + f(m(tr.filter(x => BT.moitie(x.row) === 1)))
    + ', années [' + [0, 1, 2].map(y => f(m(tr.filter(x => BT.yr(x.row) === y)))).join(' ') + '], total ' + tr.reduce((s, x) => s + x.n, 0).toFixed(0) + ' R, ' + (tr.reduce((s, x) => s + x.hours, 0) / n).toFixed(0) + ' h, stops ' + Math.round(100 * tr.filter(x => x.why === 'stop').length / n) + '%';
};
// pick : signal d'entrée ; key : signal de sortie (udj, u1, u45 ou null) ; cap : durée maximale en heures ; k : stop en mouvements horaires.
BT.essai = (pick, key, cap, k) => BT.res(BT.T2(pick, key || null, cap, k || 2));
// Où en est le prix quand le signal tombe : écart à sa moyenne 1 h et chemin déjà fait en 24 h (médiane et quart haut), puis ce qu'il reste à prendre en 24 h.
BT.retard = pick => {
  const a = BT.rows.filter(pick), q = (arr, p) => { const s = arr.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); return s.length ? s[Math.floor(p * (s.length - 1))] : NaN; };
  const tr = BT.T2(pick, null, 24, 2), mfe = tr.map(x => x.mfe * 2);
  return a.length + ' heures ; écart à la moyenne 1 h : médiane ' + q(a.map(r => r.ex), 0.5).toFixed(2) + ', quart haut ' + q(a.map(r => r.ex), 0.75).toFixed(2) + ' ; déjà parcouru en 24 h : médiane ' + q(a.map(r => r.m24), 0.5).toFixed(2)
    + ', quart haut ' + q(a.map(r => r.m24), 0.75).toFixed(2) + ' ; meilleur point atteint dans les 24 h suivantes : médiane ' + q(mfe, 0.5).toFixed(2) + ' mouvement(s) horaire(s), quart haut ' + q(mfe, 0.75).toFixed(2);
};
// Avance d'un signal précoce sur le feu vert : pour chaque passage au vert, depuis combien d'heures le signal précoce avait-il sonné (dans les maxH heures d'avant), et combien de chemin a été fait entre-temps.
BT.avance = (early, maxH) => {
  const out = []; let passages = 0;
  for (const k in BT.by) { const a = BT.by[k];
    for (let i = 1; i < a.length; i++) { const r = a[i]; if (!(r.v === 'vert' && a[i - 1].v !== 'vert')) continue; passages++;
      for (let j = i - 1; j >= Math.max(0, i - (maxH || 48)); j--) if (early(a[j])) { out.push({ h: (r.t - a[j].t) / 3600000, g: r.d * (r.entry - a[j].entry) / a[j].atr }); break; } } }
  const q = (arr, p) => { const s = arr.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(p * (s.length - 1))] : NaN; };
  return passages + ' passages au vert, dont ' + out.length + ' précédés du signal ; avance : médiane ' + q(out.map(x => x.h), 0.5) + ' h ; chemin fait entre les deux : médiane ' + q(out.map(x => x.g), 0.5).toFixed(2) + ' mouvement(s) horaire(s), moyenne ' + (out.reduce((s, x) => s + x.g, 0) / Math.max(1, out.length)).toFixed(2);
};
'suite « trade dans la journée » prête'
