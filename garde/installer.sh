#!/usr/bin/env bash
# Vigie — installe ou met à jour le Garde sur une machine Ubuntu ou Debian.
#   sudo bash installer.sh
# Le script prend le programme dans le dépôt public de Vigie, le vérifie avant de toucher à quoi que ce soit,
# puis l'installe comme service. Les réglages (Telegram, clé Binance) ne sont jamais modifiés par une mise à jour.
set -euo pipefail
DEPOT="${VIGIE_DEPOT:-https://codeload.github.com/DenisSilvestre23/vigie/tar.gz/refs/heads/main}"
APP=/opt/vigie-garde
DATA=/var/lib/vigie-garde
USR=vigie
dire() { echo "[vigie] $*"; }
[ "$(id -u)" = 0 ] || { echo "Lance ce script en administrateur : sudo bash installer.sh"; exit 1; }
majeure() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

# 1. Node.js 18 ou plus récent
if [ "$(majeure)" -lt 18 ]; then
  dire "Installation de Node.js…"
  apt-get update -q >/dev/null
  DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y -q nodejs >/dev/null
fi
[ "$(majeure)" -ge 18 ] || { dire "Il faut Node.js 18 ou plus récent, et cette machine ne le propose pas."; exit 1; }
NODE="$(command -v node)"

# 2. Télécharger et vérifier la nouvelle version, sans rien modifier encore
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
if [ -n "${VIGIE_SOURCE:-}" ]; then cp -r "$VIGIE_SOURCE" "$TMP/garde"               # depuis un dossier local (essais)
else curl -fsSL --retry 3 "$DEPOT" | tar -xz -C "$TMP" --strip-components=1 --wildcards '*/garde/*'; fi
[ -f "$TMP/garde/garde.js" ] || { dire "Programme introuvable dans le dépôt : rien n'a été modifié."; exit 1; }
rm -rf "$TMP/garde/test" "$TMP/garde/config.json" "$TMP/garde/etat.json"
"$NODE" --no-warnings "$TMP/garde/garde.js" --autotest >/dev/null || { dire "La nouvelle version ne passe pas sa propre vérification : rien n'a été modifié."; exit 1; }

# 3. Compte dédié sans mot de passe ni connexion, et dossier des réglages lisible par lui seul
id "$USR" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$USR"
install -d -o "$USR" -g "$USR" -m 700 "$DATA"

# 4. Mettre le programme en place (l'ancienne version est gardée à côté)
rm -rf "$APP.new"; cp -r "$TMP/garde" "$APP.new"; chown -R root:root "$APP.new"; chmod -R u=rwX,go=rX "$APP.new"
AVANT=non; if [ -d "$APP" ]; then AVANT=oui; rm -rf "$APP.old"; mv "$APP" "$APP.old"; fi
mv "$APP.new" "$APP"
install -m 755 "$APP/vigie-garde" /usr/local/bin/vigie-garde

# 5. Service : démarre avec la machine, redémarre seul, droits réduits au strict nécessaire.
#    Le Garde n'a besoin que du réseau et de son dossier de réglages : tout le reste de la machine lui est fermé.
#    (Pas de filtre d'appels système : essayé le 8 décembre 2026, il arrête Node.js sur Ubuntu 24.04.)
UNITE=/etc/systemd/system/vigie-garde.service
[ -f "$UNITE" ] && cp -p "$UNITE" "$UNITE.old"
cat > "$UNITE" <<UNIT
[Unit]
Description=Vigie - le Garde (veille du marche et du compte Binance en lecture seule, alertes Telegram)
After=network-online.target
Wants=network-online.target

[Service]
User=$USR
WorkingDirectory=$APP
Environment=VIGIE_CONFIG=$DATA/config.json
Environment=VIGIE_STATE=$DATA/etat.json
ExecStart=$NODE --no-warnings $APP/garde.js
Restart=always
RestartSec=20
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA
MemoryMax=300M
UMask=0077
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
ProtectProc=invisible
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q vigie-garde
systemctl restart vigie-garde
# Le Garde doit tenir 25 secondes sans tomber ni redémarrer : sinon cette version est refusée.
N0="$(systemctl show -p NRestarts --value vigie-garde)"
sleep 25
if systemctl is-active -q vigie-garde && [ "$(systemctl show -p NRestarts --value vigie-garde)" = "$N0" ]; then
  dire "Le Garde est installé et il tourne."
  dire "Réglages (Telegram, clé Binance, cryptos suivies) : sudo vigie-garde config"
  dire "Voir ce qu'il fait : sudo vigie-garde"
else
  dire "Le Garde n'a pas démarré avec cette version."
  if [ "$AVANT" = oui ]; then
    rm -rf "$APP"; mv "$APP.old" "$APP"
    [ -f "$UNITE.old" ] && cp -p "$UNITE.old" "$UNITE" && systemctl daemon-reload
    systemctl restart vigie-garde || true; dire "L'ancienne version a été remise en place."
  fi
  dire "Détail : sudo journalctl -u vigie-garde -n 30"
  exit 1
fi
