# Vigie

Aide au trading de contrats perpétuels sur Binance, pour téléphone. Vigie lit le marché en direct et donne, pour chaque crypto, un feu vert, orange ou rouge, un stop, une taille et un objectif. Elle ne passe aucun ordre.

**Ouvrir l'appli : https://denissilvestre23.github.io/vigie/**

| Dossier | Contenu |
|---|---|
| `index.html` | L'appli entière, en un seul fichier |
| `garde/` | Le Garde : le programme qui veille jour et nuit et écrit sur Telegram (voir `garde/LISEZ-MOI.md`) |
| `outils/`, `donnees/` | La veille : toutes les deux heures, GitHub relève le calendrier des annonces américaines et les actualités, que l'appli lit ensuite |

Aucune donnée personnelle dans ce dépôt. Les clés Binance utilisées sont en lecture seule et restent sur le téléphone ou sur la machine du Garde.

Sources, toutes gratuites et sans compte : Binance, Bybit, OKX, Hyperliquid, Deribit, Coinbase, alternative.me, CoinGecko, DefiLlama, Forex Factory, Cryptoast, Journal du Coin.

Une aide à la décision, pas un conseil en investissement.
