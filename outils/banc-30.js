// Banc d'essai sur 30 cryptos (20 décembre 2026). À charger dans la page de Vigie après banc.js, banc-3ans.js et banc-jour.js.
// Rien n'est modifié dans l'appli : le banc ne fait que lire des prix passés et rejouer le moteur dessus.
//
// POURQUOI. Vigie a été mise au point sur 15 cryptos (BT.SYMS). Rejouée telle quelle sur 15 cryptos qu'elle n'avait jamais vues (BT.EXTRA),
// la même règle rapporte beaucoup moins. Trois ans, feu vert, stop à 2 mouvements horaires, sortie quand la tendance du jour se retourne, résultats nets :
//   les 15 d'origine : 1 668 trades, 12 % gagnants, +0,70 R, total 1 172 R, pire creux 152 R
//   les 15 nouvelles : 1 798 trades, 10 % gagnants, +0,11 R, total   191 R, pire creux 356 R   (années : +0,56 / −0,39 / +0,18)
//   les 30 ensemble  : 3 466 trades, 1 gagnant sur 9, +0,39 R, total 1 363 R, pire creux 362 R (années : +0,70 / −0,14 / +0,69)
// Le 1 % de meilleurs trades (35) fait plus que tout le gain : sans eux, −0,18 R. Le résultat d'une crypto sur la première moitié ne dit rien
// de la seconde (rang contre rang : −0,07). Les 15 d'origine sont les grosses cryptos d'aujourd'hui : elles ont été choisies après coup.
//
// LA RÈGLE, DEPUIS LE 20 DÉCEMBRE 2026. Aucun réglage du moteur ou du plan n'est changé s'il ne tient pas les trois épreuves à la fois, sur les 30 cryptos :
//   1. il est meilleur sur la première moitié des trois ans (c'est là qu'on le choisit) ;
//   2. il reste meilleur sur la seconde moitié (c'est là qu'on le confirme) ;
//   3. il est meilleur aussi sur les 15 cryptos jamais vues, prises seules.
// Et il doit être essayé comme une VRAIE RÈGLE d'entrée (BT.T2 avec un autre choix d'entrée), pas seulement en triant après coup les trades déjà pris :
// « attendre que le mouvement des 24 heures soit petit » passait de +0,18 à +0,83 R en triant les trades, et ne donnait plus que +0,44 R une fois appliqué.
//
// LANCEMENT (environ 35 minutes de chargement, puis 80 secondes de calcul par crypto) :
//   await BT.load(BT.TOUTES, 1245); BT.from = BT.now - 1095 * 86400000
//   BT.rows = await BT.scan5(BT.TOUTES, BT.from, BT.now); BT.prep5()
//   BT.univers('plan actuel', BT.plan(2))                                   // la référence, par univers
//   BT.univers('candidat', BT.T2(r => r.v === 'vert' && r.c4 >= 0.5 && r.dj >= 0.5, 'udj', 99999, 2))
//
// ESSAIS DU 20 DÉCEMBRE 2026, sur les 30 (aucun n'a été retenu pour le moteur) :
//   stop à 1 / 1,5 / 3 (sur les 15 d'origine) : total et pire creux montent ou descendent ensemble (total sur creux : 6,1 / 7,4 / 7,4 ; 7,7 avec le stop à 2). Un levier, pas un progrès.
//   renfort sur une position gagnante (BT.renforts) : +0,26 à +0,53 R par renfort, creux 2,5 fois plus profond, année 2025 négative.
//   attendre un repli (m24), largeur du marché, tendance du jour du Bitcoin, rang de volume : rien qui tienne les trois épreuves.
//   une note plus haute n'est pas un meilleur trade : 65 à 67 → +0,49 R ; 68 et plus → +0,13 R.
//   CANDIDAT À REVOIR : feu vert seulement si la tendance du jour ET celle des 4 heures valent au moins 0,5 dans le sens du trade :
//     2 333 trades (un tiers de moins), +0,59 R, moitiés 0,57 / 0,61, total 1 367 R (le même), 15 nouvelles +0,35 R au lieu de +0,11,
//     mais 15 d'origine 941 R au lieu de 1 172, et les 7 cryptos suivies 318 R au lieu de 444. Même gain total : pas changé.
//   moitié de la position encaissée à 2 fois le risque (BT.partiel) : 35 % gagnants, +0,20 R, total 684 R, creux 195 R, plus longue série de pertes 27
//     (tout laisser courir : 11 %, +0,39 R, 1 363 R, 362 R, 149). Même rendement par unité de creux : proposé dans le plan comme un choix (version 4.12).
BT.EXTRA = ['LTCUSDT', 'DOTUSDT', 'TRXUSDT', 'UNIUSDT', 'AAVEUSDT', 'OPUSDT', 'APTUSDT', 'FILUSDT', 'BCHUSDT', '1000SHIBUSDT', 'WLDUSDT', 'FETUSDT', 'XLMUSDT', 'ETCUSDT', 'ATOMUSDT'];
BT.TOUTES = BT.SYMS.concat(BT.EXTRA);
// Résumé d'une liste de trades, puis le même résumé pour les 15 d'origine et pour les 15 nouvelles.
BT.univers = (nom, tr) => { const X = new Set(BT.EXTRA), a = tr.filter(x => !X.has(x.row.s)), b = tr.filter(x => X.has(x.row.s));
  return [nom + ' | les 30 : ' + BT.res(tr), "15 d'origine : " + (a.length ? BT.res(a) : 'aucun trade'), '15 nouvelles : ' + (b.length ? BT.res(b) : 'aucun trade')]; };
BT.creux = tr => { const ev = tr.slice().sort((a, b) => a.exitT - b.exitT); let cum = 0, pk = 0, dd = 0, run = 0, worst = 0; for (const x of ev) { cum += x.n; if (cum > pk) pk = cum; if (pk - cum > dd) dd = pk - cum; run = x.n < 0 ? run + 1 : 0; if (run > worst) worst = run; }
  return 'total ' + cum.toFixed(0) + ' R, creux ' + dd.toFixed(0) + ' R, série ' + worst; };
BT.plan = k => BT.T2(r => r.v === 'vert', 'udj', 99999, k);
BT.stops = ks => ks.map(k => { const tr = BT.plan(k); return 'stop ' + k + ' : ' + BT.res(tr) + ' ; ' + BT.creux(tr); });
BT.net = (x, r) => { const sp = x.risk / r.entry, D = BT.data[r.s]; let c = 0; for (let i = BT.ub(D.fundT, r.t); i < D.fund.length && D.fund[i].t <= x.exitT; i++) c += r.d * D.fund[i].r; return x.r - c / sp - (x.why === 'stop' ? 0.0005 / sp : 0); };
BT.renforts = (th, k, vert, kBase) => { const adds = [], base = []; kBase = kBase || 2;
  for (const kk in BT.by) { const a = BT.by[kk]; let i = 0;
    while (i < a.length) { const r = a[i]; if (r.v !== 'vert') { i++; continue; }
      const x = BT.run2(r.s, r.t, r.d, r.entry, r.entry - r.d * kBase * r.atr, Math.min(99999, r.udj)); if (!x) { i++; continue; }
      x.row = r; x.n = BT.net(x, r); x.adds = 0; base.push(x);
      let lvl = th, j = i + 1;
      for (; j < a.length && a[j].t < x.exitT; j++) { const q = a[j], g = r.d * (q.entry - r.entry) / x.risk;
        if (g >= lvl && (!vert || q.v === 'vert') && q.udj > 0) { const y = BT.run2(q.s, q.t, q.d, q.entry, q.entry - q.d * k * q.atr, Math.min(99999, q.udj)); if (y) { y.row = q; y.n = BT.net(y, q); y.lvl = g; adds.push(y); x.adds++; } lvl = g + th; } }
      i = Math.max(j, i + 1); } }
  return { adds, base }; };
BT.parCrypto = tr => { const by = {}; for (const x of tr) (by[x.row.s] = by[x.row.s] || []).push(x.n); return Object.keys(by).map(s => s.replace('USDT', '') + ' ' + by[s].length + 'tr ' + (by[s].reduce((a, b) => a + b, 0) / by[s].length).toFixed(2)).join(' ; '); };
// 5. BT.sansTop(tr, p) : moyenne en R une fois retirés les p (0.01 = 1 %) meilleurs trades (la règle tient-elle sans ses quelques très gros gagnants ?).
BT.sansTop = (tr, p) => { const s = tr.map(x => x.n).sort((a, b) => b - a), k = Math.ceil(s.length * (p || 0.01)); const rest = s.slice(k); return (rest.reduce((a, b) => a + b, 0) / Math.max(1, rest.length)).toFixed(2) + ' R sans les ' + k + ' meilleurs (qui pèsent ' + Math.round(100 * s.slice(0, k).reduce((a, b) => a + b, 0) / s.reduce((a, b) => a + b, 0)) + ' % du total)'; };
// 6. BT.positifs(tr) : nombre de cryptos dont la moyenne est positive.
BT.positifs = tr => { const by = {}; for (const x of tr) (by[x.row.s] = by[x.row.s] || []).push(x.n); const ks = Object.keys(by); return ks.filter(s => by[s].reduce((a, b) => a + b, 0) > 0).length + ' cryptos positives sur ' + ks.length; };
// 7. BT.lui(trades, k) : les entrées réelles d'un trader ([crypto, sens, heure en secondes, prix, net, taille, durée]) rejouées avec la sortie du plan.
//    Pour chaque entrée : le feu de Vigie à ce moment-là, et ce que donne « stop à k mouvements horaires, sortie quand la tendance du jour se retourne ».
BT.lui = (trades, k) => { const H = 3600000, out = [];
  for (const [c, d, ts, px, net, notional, dur] of trades) { const s = c + 'USDT', t = ts * 1000, a = BT.by[s + d]; if (!a) continue;
    let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t <= t) lo = m + 1; else hi = m; }
    const r = a[lo - 1]; if (!r || t - r.t > 2 * H) continue;
    const maxH = Math.floor(4 * Math.max(0, (r.t + r.udj * H - t) / H)) / 4, x = maxH >= 0.25 ? BT.run2(s, t, d, px, px - d * k * r.atr, Math.min(99999, maxH)) : null;      // durée en quarts d'heure entiers (sinon la sortie « au signal » tombe entre deux bougies)
    out.push({ s, d, t, px, net, notional, dur, v: r.v, score: r.score, dj: r.dj, udj: r.udj, risk: notional * k * r.atr / px, x }); }
  return out; };
// 8. BT.partiel(tr, N, part) : même liste de trades, mais une part de la position est encaissée dès que le gain atteint N fois le risque ; le reste suit le plan.
BT.partiel = (tr, N, part) => tr.map(x => { const fee = 0.001 * x.row.entry / x.risk; return Object.assign({}, x, { n: x.mfe >= N ? part * (N - fee) + (1 - part) * x.n : x.n }); });
// 9. BT.court(tr) : résumé court (gagnants, moyenne, moitiés, années, total, creux, série de pertes).
BT.court = tr => { const n = tr.length, m = a => (a.length ? a.reduce((s, x) => s + x.n, 0) / a.length : NaN), f = v => (v >= 0 ? '+' : '') + v.toFixed(2);
  return Math.round(100 * tr.filter(x => x.n > 0).length / n) + ' % gagn., ' + f(m(tr)) + ' R, moitiés ' + f(m(tr.filter(x => BT.moitie(x.row) === 0))) + ' / ' + f(m(tr.filter(x => BT.moitie(x.row) === 1))) + ', années [' + [0, 1, 2].map(y => f(m(tr.filter(x => BT.yr(x.row) === y)))).join(' ') + '], ' + BT.creux(tr); };
// 10. BT.delai(tr, N) : pour les trades qui atteignent N fois le risque, en combien d'heures.
BT.delai = (tr, N) => { const H = 3600000, out = []; for (const x of tr) { if (x.mfe < N) continue; const r = x.row, K = BT.data[r.s].k15, tgt = r.entry + r.d * N * x.risk; for (let i = BT.ub(K.ct, r.t); i < K.t.length; i++) { const fav = r.d > 0 ? K.h[i] : K.l[i]; if (r.d * (fav - tgt) >= 0) { out.push((K.ct[i] - r.t) / H); break; } } } return out; };
'banc sur 30 cryptos prêt'
