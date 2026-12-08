# Vigie : le Garde

Le Garde tourne jour et nuit sur une petite machine et écrit sur Telegram.

- **Sans clé Binance**, il veille sur le marché : point du matin, cryptos suivies, rappel une demi-heure avant les grandes annonces américaines, analyse d'une crypto à la demande.
- **Avec une clé Binance en lecture seule**, il surveille aussi le compte : position sans stop, perte au-delà de la limite, trop d'argent engagé, liquidation proche, marché qui se retourne, point du soir, bilan du dimanche.

Il ne peut ni passer d'ordre ni déplacer d'argent : il n'appelle que des lectures.

## Installer ou mettre à jour

Sur une machine Ubuntu ou Debian située en Europe (Binance refuse les machines américaines) :

    curl -fsSL https://raw.githubusercontent.com/DenisSilvestre23/vigie/main/garde/installer.sh -o installer.sh
    sudo bash installer.sh

Le script vérifie la nouvelle version avant de l'installer et garde l'ancienne à côté. Les réglages ne sont jamais touchés par une mise à jour. Une fois installé, `sudo vigie-garde maj` refait la même chose.

## Régler

    sudo vigie-garde config

Il pose les questions une par une. Entrée sans rien taper garde le réglage en place.

1. **Telegram.** Dans Telegram, écrire à `@BotFather`, envoyer `/newbot`, suivre les questions : il donne un jeton du type `123456:ABC...`. Coller ce jeton, puis envoyer « bonjour » au nouveau bot depuis le téléphone qui doit recevoir les alertes.
2. **Binance.** Créer une clé avec la seule permission « Activer la lecture ». Jamais « Trading », jamais « Retraits ». Coller la clé API puis la clé secrète.
3. **Cryptos suivies**, perte maximale par trade, taille habituelle.

4. **Lancement de la veille, facultatif.** Si la tâche programmée de GitHub ne part pas toute seule, le Garde peut la lancer toutes les deux heures. Il lui faut un jeton GitHub « fine-grained » limité au seul dépôt vigie, avec la permission « Actions : lecture et écriture ». Ce jeton ne peut rien faire d'autre.

Les secrets sont rangés dans `/var/lib/vigie-garde/config.json`, lisible par le seul compte `vigie`.

## Au quotidien

| Commande sur la machine | Effet |
|---|---|
| `sudo vigie-garde` | Dit s'il tourne et montre ses dernières lignes de journal |
| `sudo vigie-garde test` | Vérifie le marché, le compte et Telegram, envoie un message d'essai |
| `sudo vigie-garde journal 200` | Montre les 200 dernières lignes du journal |
| `sudo vigie-garde maj` | Installe la dernière version publiée |

| Message dans Telegram | Réponse |
|---|---|
| `SOL` (le nom d'une crypto) | Son analyse : note à l'achat et à la vente, raisons, plan |
| `/marche` | Humeur du marché et cryptos suivies |
| `/agenda` | Grandes annonces américaines de la semaine |
| `/etat` | Positions ouvertes et alertes |
| `/bilan` | Résultat net sur 7 et 30 jours |

Tant que Telegram n'est pas réglé, le Garde écrit dans son journal ce qu'il aurait envoyé.

## Réglages avancés (config.json)

| Réglage | Rôle | Valeur de départ |
|---|---|---|
| `briefAt`, `eveningAt`, `weeklyAt` | Heures du point du matin, du point du soir, du bilan du dimanche | 07:30, 22:30, 18:00 |
| `timezone` | Fuseau horaire | Europe/Zurich |
| `signaux`, `maxSignaux` | Prévenir quand une crypto suivie passe au vert, et combien de fois par jour au plus | oui, 4 |
| `quiet` | Heures sans signal | 23:00 à 07:00 |
| `remindHours` | Délai avant de rappeler une alerte rouge toujours active | 2 |

Les alertes sur les positions passent toujours, même la nuit.

## Limite connue

La lecture d'un vrai compte n'a pas encore été essayée : elle est écrite d'après la documentation de Binance et testée sur un faux compte. Le premier `sudo vigie-garde test` avec la vraie clé sert à le confirmer.
