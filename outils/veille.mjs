// Vigie — la veille.
// Lancée toutes les deux heures par GitHub (voir .github/workflows/veille.yml).
// Elle lit le calendrier économique (avec le chiffre précédent, le chiffre attendu et, après l'annonce, le chiffre publié)
// et les flux d'actualités, que l'appli ne peut pas lire elle-même depuis un téléphone, et les range dans donnees/veille.json. Aucune clé, aucune donnée personnelle.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OUT = fileURLToPath(new URL('../donnees/veille.json', import.meta.url));
const AGENT = { 'user-agent': 'VigieVeille/1.0 (+https://github.com/DenisSilvestre23/vigie)', accept: '*/*' };
const CALENDRIER = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const STABLES = 'https://stablecoins.llama.fi/stablecoincharts/all';
const FLUX = [['Cryptoast', 'https://cryptoast.fr/feed/'], ['Journal du Coin', 'https://journalducoin.com/feed/'], ['Cointelegraph', 'https://cointelegraph.fr/rss']];
// Cointelegraph : édition française, à l'adresse cointelegraph.fr (l'ancienne, fr.cointelegraph.com, répond « 410 Gone » depuis le déménagement ; constaté le 17/12/2026).
const PAR_SOURCE = 12;                      // articles gardés par source : une source qui publie beaucoup ne chasse pas les autres

// Nom français des grandes annonces américaines. Le premier motif qui correspond gagne.
const NOMS = [
  [/FOMC Press Conference/i, 'Conférence de presse de la Fed'],
  [/FOMC Meeting Minutes/i, 'Compte rendu de la dernière réunion de la Fed'],
  [/Federal Funds Rate|FOMC Statement|FOMC Economic Projections/i, 'Décision de taux de la Fed'],
  [/Fed Chair .*(Speaks|Testifies)/i, 'Discours du président de la Fed'],
  [/Core PCE|PCE Price/i, 'Inflation américaine (PCE)'],
  [/CPI/i, 'Inflation américaine (CPI)'],
  [/PPI/i, 'Prix à la production américains (PPI)'],
  [/ADP Non-Farm/i, 'Emploi privé américain (ADP)'],
  [/Non-Farm Employment|Unemployment Rate|Average Hourly Earnings/i, 'Emploi américain (NFP)'],
  [/Unemployment Claims/i, 'Inscriptions au chômage américaines'],
  [/JOLTS/i, 'Offres d\'emploi américaines (JOLTS)'],
  [/GDP/i, 'Croissance américaine (PIB)'],
  [/Retail Sales/i, 'Ventes au détail américaines'],
  [/ISM Manufacturing/i, 'Activité industrielle américaine (ISM)'],
  [/ISM Services/i, 'Activité des services américains (ISM)'],
  [/Flash .*PMI/i, 'Indices d\'activité américains (PMI)'],
  [/Consumer (Sentiment|Confidence)/i, 'Confiance des consommateurs américains'],
  [/President .* Speaks/i, 'Discours du président américain']
];
const nomFr = titre => { for (const [re, nom] of NOMS) if (re.test(titre)) return nom; return String(titre).trim(); };

// Chiffres d'une annonce. Chaque annonce peut en porter plusieurs (« sur un mois », « hors alimentation et énergie »…).
const LIGNES = [
  [/Non-Farm Employment Change/i, 'Emplois créés'], [/Unemployment Rate/i, 'Taux de chômage'], [/Average Hourly Earnings/i, 'Salaire horaire, sur un mois'],
  [/Federal Funds Rate/i, 'Taux directeur'], [/Unemployment Claims/i, 'Nouvelles inscriptions'], [/JOLTS/i, 'Offres d\'emploi'],
  [/Flash Manufacturing/i, 'Industrie'], [/Flash Services/i, 'Services'], [/PMI|Sentiment|Confidence/i, 'Indice']
];
const HORS = [[/Retail Sales/i, 'hors automobile'], [/CPI|PPI|PCE/i, 'hors alimentation et énergie']];
export function nomLigne(titre) {
  for (const [re, nom] of LIGNES) if (re.test(titre)) return nom;
  const per = /m\/m/i.test(titre) ? 'sur un mois' : /y\/y/i.test(titre) ? 'sur un an' : /q\/q/i.test(titre) ? 'sur un trimestre, en rythme annuel' : '';
  let hors = ''; if (/\bCore\b/i.test(titre)) for (const [re, h] of HORS) if (re.test(titre)) { hors = h; break; }
  const s = [hors, per].filter(Boolean).join(', ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Chiffre';
}
// Un chiffre tel que la source l'écrit : « 0.3% », « -0.1% », « 195K », « 7.44M ». Tout le reste est écarté.
const chiffre = s => { s = String(s == null ? '' : s).trim(); return /^[<>]?-?\d[\d.,]{0,9}[%KMBT]?$/.test(s) ? s : ''; };
export const nombre = s => { const m = /-?\d[\d.,]*/.exec(String(s == null ? '' : s)); if (!m) return null; const v = parseFloat(m[0].replace(/,/g, '')); return isFinite(v) ? v : null; };

// Chiffre publié : séries officielles américaines relayées par la Réserve fédérale de Saint-Louis (FRED), sans clé.
// [titre de l'annonce, série, mode] — mm : variation sur un mois en %, yy : sur un an en %, dk : écart en milliers, n1 : niveau à une décimale, M2 : niveau en millions.
const FRED = [
  [/^PPI m\/m/i, 'PPIFIS', 'mm'], [/^Core PPI m\/m/i, 'PPIFES', 'mm'], [/^CPI m\/m/i, 'CPIAUCSL', 'mm'], [/^Core CPI m\/m/i, 'CPILFESL', 'mm'], [/^CPI y\/y/i, 'CPIAUCNS', 'yy'],
  [/^Retail Sales m\/m/i, 'RSAFS', 'mm'], [/^Core Retail Sales m\/m/i, 'RSFSXMV', 'mm'], [/^Non-Farm Employment Change/i, 'PAYEMS', 'dk'], [/^Unemployment Rate/i, 'UNRATE', 'n1'],
  [/^Average Hourly Earnings m\/m/i, 'CES0500000003', 'mm'], [/^Core PCE Price Index m\/m/i, 'PCEPILFE', 'mm'], [/^Advance GDP q\/q/i, 'A191RL1Q225SBEA', 'n1'], [/^JOLTS Job Openings/i, 'JTSJOL', 'M2']
];
const EXACT = { mm: 0.051, yy: 0.051, dk: 2, n1: 0.051, M2: 0.011 };  // avant l'annonce, la série doit redonner le « précédent » annoncé, à l'arrondi près
const serieUrl = id => 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + id + '&cosd=' + new Date(Date.now() - 900 * 86400000).toISOString().slice(0, 10);

// Calendrier : seulement les annonces américaines à fort impact, regroupées quand elles tombent à la même minute.
export function lireCalendrier(liste) {
  const vus = new Map();
  for (const e of Array.isArray(liste) ? liste : []) {
    if (!e || e.country !== 'USD' || e.impact !== 'High') continue;
    const t = Date.parse(e.date); if (!isFinite(t)) continue;
    const brut = String(e.title || '').trim(), titre = nomFr(brut); if (!titre) continue;
    const cle = t + '|' + titre;
    if (!vus.has(cle)) vus.set(cle, { t, titre });
    const prec = chiffre(e.previous), att = chiffre(e.forecast), f = FRED.find(x => x[0].test(brut));
    if (!prec && !att) continue;
    const g = vus.get(cle), l = { nom: nomLigne(brut) }; if (prec) l.prec = prec; if (att) l.att = att; if (f && prec) { l.s = f[1]; l.m = f[2]; }
    g.lignes = g.lignes || []; if (!g.lignes.some(x => x.nom === l.nom)) g.lignes.push(l);
  }
  const rang = l => (/^Hors/.test(l.nom) ? 2 : 0) + (/un an/.test(l.nom) ? 1 : 0);
  for (const g of vus.values()) if (g.lignes) g.lignes.sort((a, b) => rang(a) - rang(b));
  return [...vus.values()].sort((a, b) => a.t - b.t || a.titre.localeCompare(b.titre));
}
// Ce qui a déjà été noté aux passages précédents (repère pris avant l'annonce, chiffre publié) est repris tel quel.
export function reprendre(cal, avant) {
  const vieux = new Map();
  for (const e of (avant && avant.calendrier) || []) for (const l of e.lignes || []) vieux.set(e.t + '|' + e.titre + '|' + l.nom, l);
  return (cal || []).map(e => (e.lignes ? Object.assign({}, e, { lignes: e.lignes.map(l => { const v = vieux.get(e.t + '|' + e.titre + '|' + l.nom);
    return v && v.s === l.s ? Object.assign({}, l, v.ref ? { ref: v.ref } : null, v.ok != null ? { ok: v.ok } : null, v.reel ? { reel: v.reel, vu: v.vu } : null) : l; }) }) : e));
}
// Série FRED (texte CSV : une date et une valeur par ligne) -> les chiffres « titre » de chaque période, dans le format de l'annonce.
export function lireSerie(csv, mode) {
  const rows = String(csv || '').split(/\r?\n/).map(x => x.split(',')).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x[0])).map(x => ({ d: x[0], v: x[1] === '' || x[1] === '.' ? NaN : +x[1] }));
  const out = [], un = v => { const s = v.toFixed(1); return s === '-0.0' ? '0.0' : s; };
  const mois = d => +d.slice(0, 4) * 12 + +d.slice(5, 7);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (!isFinite(r.v)) continue;
    const p = rows[i - 1], a = rows[i - 12]; let v = null, txt = '';
    if (mode === 'mm') { if (p && isFinite(p.v) && p.v > 0 && mois(r.d) - mois(p.d) === 1) { v = +un((r.v / p.v - 1) * 100); txt = un(v) + '%'; } }
    else if (mode === 'yy') { if (a && isFinite(a.v) && a.v > 0 && mois(r.d) - mois(a.d) === 12) { v = +un((r.v / a.v - 1) * 100); txt = un(v) + '%'; } }
    else if (mode === 'dk') { if (p && isFinite(p.v) && mois(r.d) - mois(p.d) === 1) { v = Math.round(r.v - p.v); txt = v + 'K'; } }
    else if (mode === 'n1') { v = +un(r.v); txt = un(v) + '%'; }
    else if (mode === 'M2') { v = Math.round(r.v / 10) / 100; txt = v.toFixed(2) + 'M'; }
    if (v != null) out.push({ d: r.d, v, txt });
  }
  return out;
}
// Décide, pour une ligne, si le chiffre publié est connu.
// Avant l'heure de l'annonce : on note la dernière période présente dans la série (le repère), et on vérifie qu'elle redonne bien le « précédent » annoncé.
// Si ce n'est pas le cas, la série ne mesure pas la même chose que l'annonce : la ligne n'aura pas de chiffre publié (ok = 0), plutôt qu'un chiffre douteux.
// Après l'annonce : une période plus récente que le repère est le chiffre publié. Le mois d'avant peut avoir été révisé entre-temps, c'est pourquoi le contrôle se fait avant.
export function publie(ligne, obs, t, maintenant) {
  if (!ligne.s || !obs || !obs.length || ligne.reel) return ligne;
  const last = obs[obs.length - 1], out = Object.assign({}, ligne);
  if (maintenant < t) { const p = nombre(ligne.prec); out.ref = last.d; out.ok = p != null && Math.abs(last.v - p) <= EXACT[ligne.m] ? 1 : 0; return out; }
  if (out.ref && out.ok && last.d > out.ref) { out.reel = last.txt; out.vu = maintenant; }
  return out;
}
// Pour chaque ligne qui a une série : note le repère avant l'annonce, cherche le chiffre publié après (pendant 4 jours).
export async function chiffresPublies(cal, maintenant, lireTexte, dire) {
  const besoin = (e, l) => l.s && !l.reel && (maintenant < e.t ? !l.ref || l.ok == null : !!l.ref && !!l.ok && maintenant - e.t < 4 * 86400000);
  const ids = [...new Set(cal.flatMap(e => (e.lignes || []).filter(l => besoin(e, l)).map(l => l.s)))], series = {};
  await Promise.all(ids.map(id => lireTexte(serieUrl(id)).then(x => { series[id] = x; }, err => { if (dire) dire('série ' + id + ' indisponible (' + err.message + ')'); })));
  return cal.map(e => (e.lignes ? Object.assign({}, e, { lignes: e.lignes.map(l => {
    if (!besoin(e, l) || series[l.s] == null) return l;
    const obs = lireSerie(series[l.s], l.m), n = publie(l, obs, e.t, maintenant);
    if (dire) { const d = obs[obs.length - 1], a = obs[obs.length - 2];
      dire(`${e.titre}, ${l.nom} (${l.s}) : série ${a ? a.d + ' ' + a.txt + ', ' : ''}${d ? d.d + ' ' + d.txt : 'vide'} ; annoncé précédent ${l.prec}${l.att ? ', attendu ' + l.att : ''} ; ${n.reel ? 'publié ' + n.reel : maintenant < e.t ? 'repère ' + (n.ref || 'aucun') + (n.ok ? ', série conforme au précédent annoncé' : ', série NON conforme : pas de chiffre publié pour cette ligne') : 'pas encore publié dans la série'}`); }
    return n; }) }) : e));
}

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', euro: '€' };
export function texte(s) {
  return String(s == null ? '' : s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => (ENTITES[n.toLowerCase()] != null ? ENTITES[n.toLowerCase()] : m)).replace(/\s+/g, ' ').trim();
}
// Flux RSS : titre, lien et date de chaque article. Seuls les liens https sont gardés.
export function lireFlux(xml, source) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item\b[\s\S]*?<\/item>/g)) {
    const pick = tag => { const r = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>').exec(m[0]); return r ? texte(r[1]) : ''; };
    const title = pick('title'), link = pick('link'), date = Date.parse(pick('pubDate'));
    if (title && /^https:\/\/[^\s"'<>]+$/.test(link) && isFinite(date)) out.push({ title: title.slice(0, 220), link, date, source });
  }
  return out;
}

// Stablecoins : l'argent prêt à acheter dans le marché crypto. Total en dollars, variation sur 7 et 30 jours.
export function lireStables(serie, maintenant) {
  const v = (Array.isArray(serie) ? serie : []).map(x => x && x.totalCirculatingUSD && +x.totalCirculatingUSD.peggedUSD).filter(x => x > 0);
  if (v.length < 32) return null;
  const n = v.length - 1, pct = k => Math.round((v[n] / v[n - k] - 1) * 10000) / 10000;
  return { t: maintenant, total: Math.round(v[n] / 1e8) * 1e8, chg7: pct(7), chg30: pct(30) };
}

// Assemble le résultat. Une source en panne garde ce qu'elle avait donné la fois précédente.
export function assembler(avant, cal, flux, maintenant, stables) {
  avant = avant || {};
  const calendrier = cal || (avant.calendrier || []).filter(e => e.t > maintenant - 2 * 86400000);
  let actus = []; const vus = new Set();
  FLUX.forEach(([source], i) => {
    // Rien de plus vieux que trois jours, même si la source le redonne encore (un fil peu alimenté renvoie des articles de plusieurs semaines).
    const neuf = flux[i], liste = (neuf && neuf.length ? neuf : (avant.actus || []).filter(a => a.source === source)).filter(a => a.date > maintenant - 3 * 86400000);
    actus = actus.concat(liste.filter(a => (vus.has(a.link) ? false : vus.add(a.link))).sort((a, b) => b.date - a.date).slice(0, PAR_SOURCE));
  });
  actus.sort((a, b) => b.date - a.date);
  const vieux = avant.marche && avant.marche.stables && avant.marche.stables.t > maintenant - 4 * 86400000 ? avant.marche.stables : null;
  const st = stables || vieux, marche = st ? { stables: st } : {};
  const sansHeure = m => JSON.stringify(m && m.stables ? [m.stables.total, m.stables.chg7, m.stables.chg30] : []);
  const change = JSON.stringify([calendrier, actus]) !== JSON.stringify([avant.calendrier || [], avant.actus || []]) || sansHeure(marche) !== sansHeure(avant.marche) || (!!cal && !avant.calMaj);
  // Heure de la dernière lecture réussie du calendrier : l'appli s'en sert pour prévenir quand il n'est plus à jour.
  const calMaj = cal ? maintenant : avant.calMaj || 0, rafraichir = !!cal && maintenant - (avant.calMaj || 0) > 12 * 3600000;
  return { change: change || rafraichir, veille: { maj: change ? maintenant : avant.maj || maintenant, calMaj: change || rafraichir ? calMaj : avant.calMaj || calMaj, calendrier, actus, marche } };
}

async function lire(url, enJson) {
  const r = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return enJson ? r.json() : r.text();
}
const doux = (p, nom) => p.catch(e => { console.log('source indisponible :', nom, '(' + e.message + ')'); return null; });

async function main() {
  let avant = null;
  try { avant = JSON.parse(await readFile(OUT, 'utf8')); } catch (e) { /* premier passage */ }
  const maintenant = Date.now();
  const [cal, stables, ...flux] = await Promise.all([
    doux(lire(CALENDRIER, true).then(lireCalendrier), 'calendrier'),
    doux(lire(STABLES, true).then(x => lireStables(x, maintenant)), 'stablecoins'),
    ...FLUX.map(([source, url]) => doux(lire(url, false).then(x => lireFlux(x, source)), source))
  ]);
  const r = assembler(avant, cal && reprendre(cal, avant), flux, maintenant, stables), veille = r.veille; let change = r.change;
  const cal2 = await chiffresPublies(veille.calendrier, maintenant, url => lire(url, false), m => console.log('chiffres :', m));
  if (JSON.stringify(cal2) !== JSON.stringify(veille.calendrier)) { veille.calendrier = cal2; veille.maj = maintenant; change = true; }
  console.log(`calendrier : ${veille.calendrier.length} rendez-vous, actualités : ${veille.actus.length}, stablecoins : ${veille.marche.stables ? Math.round(veille.marche.stables.total / 1e9) + ' Md$' : 'indisponible'}, ${change ? 'du nouveau' : 'rien de nouveau'}`);
  if (!cal && flux.every(f => !f)) { console.log('aucune source n\'a répondu : fichier laissé tel quel'); process.exitCode = 1; return; }
  if (!change) return;
  await mkdir(fileURLToPath(new URL('../donnees/', import.meta.url)), { recursive: true });
  await writeFile(OUT, JSON.stringify(veille, null, 1) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e); process.exit(1); });
