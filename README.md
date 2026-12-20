# Vigie

Aide au trading de contrats perpétuels sur Binance, pour téléphone. Vigie lit le marché en direct et donne, pour chaque crypto, un feu vert, orange ou rouge, un stop, une taille et le moment de sortir. Elle relit aussi les trades fermés et dit ce qui a coûté. Elle ne passe aucun ordre.

**Ouvrir l'appli : https://denissilvestre23.github.io/vigie/**

| Dossier | Contenu |
|---|---|
| `index.html` | L'appli entière, en un seul fichier (plus `bricolage-grotesque.woff2`, la police des titres, sous licence OFL) |
| `garde/` | Le Garde : le programme qui veille jour et nuit et écrit sur Telegram (voir `garde/LISEZ-MOI.md`) |
| `outils/`, `donnees/` | La veille : toutes les deux heures, GitHub relève le calendrier des annonces américaines et les actualités, que l'appli lit ensuite. `outils/banc.js` et les fichiers `outils/banc-….js` servent à rejouer la stratégie sur trois ans de vraies données ; `outils/banc-30.js` l'essaie sur 30 cryptos, dont 15 que Vigie n'a jamais vues, et donne la règle à suivre avant tout réglage |

Aucune donnée personnelle dans ce dépôt. Les clés Binance utilisées sont en lecture seule et restent sur le téléphone ou sur la machine du Garde.

## Sécurité

- **Lecture seule, vérifiée.** Avant de garder une clé, l'appli et le Garde vérifient qu'elle ne peut pas passer d'ordre. Une clé qui peut trader, retirer ou transférer est refusée, et effacée si elle reçoit ces droits plus tard. Le Garde relit chaque jour auprès de Binance la liste exacte des droits de sa clé.
- **Clé secrète illisible.** Dans le téléphone, elle est confiée au navigateur sous une forme non extractible : l'appli peut signer une demande, personne ne peut relire la clé. Elle n'est envoyée qu'à Binance, jamais ailleurs.
- **Page verrouillée.** Seuls les scripts de Vigie, reconnus à leur empreinte, peuvent s'exécuter ; la page ne peut parler qu'aux sources listées plus bas ; aucune ressource ne vient d'un autre site ; l'appli refuse de s'afficher dans une autre page.
- **Aucun ordre possible.** Ni l'appli ni le Garde ne contiennent d'appel capable de passer un ordre ou de déplacer de l'argent. La vérification des droits passe par l'adresse de test de Binance, où rien n'est jamais exécuté.
- **Ce qui reste entre tes mains** : ne cocher que « Activer la lecture » en créant la clé, protéger les comptes Binance, GitHub et Telegram par une double authentification, et n'ouvrir Vigie que depuis son adresse officielle.

Sources, toutes gratuites et sans compte : Binance, Bybit, OKX, Hyperliquid, Deribit, Coinbase, alternative.me, CoinGecko, DefiLlama, Forex Factory, FRED, Cryptoast, Journal du Coin, Cointelegraph.

Une aide à la décision, pas un conseil en investissement.
