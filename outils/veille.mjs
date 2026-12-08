// Vigie — la veille.
// Lancée toutes les deux heures par GitHub (voir .github/workflows/veille.yml).
// Elle lit le calendrier économique et les flux d'actualités, que l'appli ne peut pas lire elle-même
// depuis un téléphone, et les range dans donnees/veille.json. Aucune clé, aucune donnée personnelle.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OUT = fileURLToPath(new URL('../donnees/veille.json', import.meta.url));
const AGENT = { 'user-agent': 'VigieVeille/1.0 (+https://github.com/DenisSilvestre23/vigie)', accept: '*/*' };
const CALENDRIER = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const STABLES = 'https://stablecoins.llama.fi/stablecoincharts/all';
const FLUX = [['Cryptoast', 'https://cryptoast.fr/feed/'], ['Journal du Coin', 'https://journalducoin.com/feed/']];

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

// Calendrier : seulement les annonces américaines à fort impact, regroupées quand elles tombent à la même minute.
export function lireCalendrier(liste) {
  const vus = new Map();
  for (const e of Array.isArray(liste) ? liste : []) {
    if (!e || e.country !== 'USD' || e.impact !== 'High') continue;
    const t = Date.parse(e.date); if (!isFinite(t)) continue;
    const titre = nomFr(e.title || ''); if (!titre) continue;
    const cle = t + '|' + titre;
    if (!vus.has(cle)) vus.set(cle, { t, titre });
  }
  return [...vus.values()].sort((a, b) => a.t - b.t || a.titre.localeCompare(b.titre));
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
  let actus = [];
  FLUX.forEach(([source], i) => {
    const neuf = flux[i];
    actus = actus.concat(neuf && neuf.length ? neuf : (avant.actus || []).filter(a => a.source === source && a.date > maintenant - 3 * 86400000));
  });
  const vus = new Set();
  actus = actus.filter(a => (vus.has(a.link) ? false : vus.add(a.link))).sort((a, b) => b.date - a.date).slice(0, 30);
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
  const { change, veille } = assembler(avant, cal, flux, maintenant, stables);
  console.log(`calendrier : ${veille.calendrier.length} rendez-vous, actualités : ${veille.actus.length}, stablecoins : ${veille.marche.stables ? Math.round(veille.marche.stables.total / 1e9) + ' Md$' : 'indisponible'}, ${change ? 'du nouveau' : 'rien de nouveau'}`);
  if (!cal && flux.every(f => !f)) { console.log('aucune source n\'a répondu : fichier laissé tel quel'); process.exitCode = 1; return; }
  if (!change) return;
  await mkdir(fileURLToPath(new URL('../donnees/', import.meta.url)), { recursive: true });
  await writeFile(OUT, JSON.stringify(veille, null, 1) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e); process.exit(1); });
