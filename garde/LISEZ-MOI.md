# Vigie : le Garde

Le Garde tourne jour et nuit sur une petite machine et écrit sur Telegram.

- **Sans clé Binance**, il veille sur le marché : point du matin, cryptos suivies, rappel une demi-heure avant les grandes annonces américaines (avec le chiffre attendu et le précédent), puis le chiffre publié dès que la source officielle le met en ligne, analyse d'une crypto à la demande.
- **Avec une clé Binance en lecture seule**, il surveille aussi le compte : position restée sans stop plus de 3 minutes, perte au-delà de la limite, trop d'argent engagé, liquidation proche, marché qui se retourne, point du soir, bilan du dimanche.

Il ne peut ni passer d'ordre ni déplacer d'argent : il n'appelle que des lectures. Il vérifie chaque jour que sa clé ne sait rien faire d'autre que lire ; si ce n'est plus le cas, il la retire de la machine et prévient sur Telegram.

## Installer ou mettre à jour

Sur une machine Ubuntu ou Debian située en Europe (Binance refuse les machines américaines) :

    curl -fsSL https://raw.githubusercontent.com/DenisSilvestre23/vigie/main/garde/installer.sh -o installer.sh
    sudo bash installer.sh

Le script vérifie la nouvelle version avant de l'installer et garde l'ancienne à côté. Les réglages ne sont jamais touchés par une mise à jour. Une fois installé, `sudo vigie-garde maj` refait la même chose.

## Régler

    sudo vigie-garde config

Il pose les questions une par une. Entrée sans rien taper garde le réglage en place.

1. **Telegram.** Dans Telegram, écrire à `@BotFather`, envoyer `/newbot`, suivre les questions : il donne un jeton du type `123456:ABC...`. Coller ce jeton, puis envoyer « bonjour » au nouveau bot depuis le téléphone qui doit recevoir les alertes. Le réglage affiche le nom de la personne qui a écrit et demande de confirmer que c'est la bonne.
2. **Binance.** Créer une clé rien que pour le Garde (pas celle du téléphone), avec la seule permission « Activer la lecture ». Jamais « Trading », jamais « Retraits ». Le mieux : dans Binance, choisir « Restreindre l'accès aux adresses IP de confiance » et coller l'adresse de la machine, que le réglage affiche ; une clé ainsi limitée ne sert à rien si elle est volée. Coller la clé API puis la clé secrète : le Garde lit le compte, demande à Binance la liste des droits de la clé et refuse de l'enregistrer si elle peut faire autre chose que lire.
3. **Cryptos suivies**, perte maximale par trade, taille habituelle.

4. **Lancement de la veille, facultatif.** Si la tâche programmée de GitHub ne part pas toute seule, le Garde peut la lancer toutes les deux heures. Il lui faut un jeton GitHub « fine-grained » limité au seul dépôt vigie, avec la permission « Actions : lecture et écriture ». Ce jeton ne peut rien faire d'autre. Après une annonce dont on attend le chiffre publié, il la relance plus souvent (2 minutes après, puis toutes les 6 minutes pendant une demi-heure, puis tous les quarts d'heure, 3 heures au plus) : sans ce jeton, le chiffre publié peut arriver avec plusieurs heures de retard.

Les secrets sont rangés dans `/var/lib/vigie-garde/config.json`, lisible par le seul compte `vigie`. Ils sont masqués dans le journal et dans les messages, et la saisie reste cachée à l'écran. Le service tourne sans aucun droit d'administration, avec pour seul dossier inscriptible celui de ses réglages.

## Au quotidien

| Commande sur la machine | Effet |
|---|---|
| `sudo vigie-garde` | Dit s'il tourne et montre ses dernières lignes de journal |
| `sudo vigie-garde test` | Vérifie le marché, le compte et Telegram, envoie un message d'essai |
| `sudo vigie-garde diag` | Relit plusieurs fois le réseau, le compte, les ordres stop et le bilan, et dit ce qui répond ou non. N'envoie rien sur Telegram |
| `sudo vigie-garde journal 200` | Montre les 200 dernières lignes du journal |
| `sudo vigie-garde bitaxe <adresse>` | Prévient sur Telegram si un mineur trouve un bloc Bitcoin pour cette adresse publique (`non` pour arrêter). L'annonce est répétée jusqu'à ce que la personne réponde « OK » ou « J'ai vu ». L'adresse reste sur la machine |
| `sudo vigie-garde maj` | Installe la dernière version publiée |

| Message dans Telegram | Réponse |
|---|---|
| `SOL` (le nom d'une crypto) | Son analyse : note à l'achat et à la vente, raisons, plan |
| `/marche` | Humeur du marché et cryptos suivies |
| `/agenda` | Grandes annonces américaines de la semaine, avec le chiffre attendu quand il existe |
| `/etat` | Positions ouvertes et alertes |
| `/bilan` | Résultat net sur 7 et 30 jours |
| `/bitaxe` | Dit si un bloc Bitcoin a été trouvé (si l'adresse est réglée) |
| `/carnet` | Trades fermés des 30 derniers jours, feu par feu, et les cinq derniers |

Tant que Telegram n'est pas réglé, le Garde écrit dans son journal ce qu'il aurait envoyé.

## Le carnet de bord (version 4.12)

Le Garde note le feu de Vigie au moment où chaque position s'ouvre, puis :

- **à la fermeture**, il envoie le bilan du trade : résultat net (frais et financement compris), durée, feu à l'entrée, et le meilleur gain atteint quand l'écart avec le résultat dépasse la limite par trade ;
- **quand une position a gagné deux fois le risque du plan** (4 fois le mouvement horaire mesuré à l'entrée), il envoie une alerte de palier, une seule fois par position ;
- **le dimanche**, le bilan de la semaine donne le total feu par feu : ce qu'ont rapporté les trades pris au vert, à l'orange, au rouge.

Le bilan d'un trade n'est écrit que si les exécutions de Binance montrent un trade fermé : une lecture incomplète du compte ne peut pas produire un faux « fermé ». Une position déjà ouverte au moment de la mise à jour est suivie sans message ; son bilan dira « feu non noté ». Le carnet garde les 400 derniers trades dans le fichier d'état.

## Réglages avancés (config.json)

| Réglage | Rôle | Valeur de départ |
|---|---|---|
| `briefAt`, `eveningAt`, `weeklyAt` | Heures du point du matin, du point du soir, du bilan du dimanche | 07:30, 22:30, 18:00 |
| `timezone` | Fuseau horaire | Europe/Zurich |
| `signaux`, `maxSignaux` | Prévenir quand une crypto suivie passe au vert, et combien de fois par jour au plus | oui, 4 |
| `quiet` | Heures sans signal | 23:00 à 07:00 |
| `remindHours` | Délai avant de rappeler une alerte rouge toujours active | 2 |
| `stopGraceMinutes` | Minutes sans stop avant l'alerte « pas de stop » | 3 |
| `carnet` | Bilan à chaque fermeture et total feu par feu | oui |
| `palier` | Alerte quand une position a gagné deux fois le risque du plan | oui |
| `lien`, `appUrl` | Ajouter à la fin des messages sur une crypto (signal, nouvelle position, palier, analyse) un lien qui ouvre Vigie sur cette crypto et dans le bon sens ; adresse de l'appli | oui, https://denissilvestre23.github.io/vigie/ |

Les alertes sur les positions passent toujours, même la nuit.

## Lecture du compte et stops

La lecture d'un vrai compte est en service depuis le 10 décembre 2026.

**Stops.** Le Garde ne dit « pas de stop » que si la position est restée sans stop pendant 3 minutes de lectures complètes : cela laisse le temps de poser le stop après l'entrée, ou de le déplacer. Si Binance ne renvoie pas la liste des ordres, il ne conclut rien (le stop est « non vérifié ») et il prévient au bout de 10 minutes. Chaque lecture est retentée deux fois en cas de coupure de réseau.
