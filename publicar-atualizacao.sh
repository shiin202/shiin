#!/bin/bash
# Publica uma versão do Shiin na branch "updates" do GitHub (shiin202/shiin).
# Uso: ./publicar-atualizacao.sh 1.2.0 "O que mudou nesta versão"
set -e
VER="$1"; NOTES="$2"
EXE="dist/Shiin-Instalador-$VER.exe"
[ -f "$EXE" ] || { echo "Não achei $EXE"; exit 1; }
TMP=$(mktemp -d)
cp "$EXE" "$TMP/Shiin-Instalador.exe"
[ -f turn.json ] && cp turn.json "$TMP/turn.json"   # lista de pontes (TURN) lida pelo programa e pelo app
SHA=$(sha256sum "$EXE" | cut -d' ' -f1); SIZE=$(stat -c%s "$EXE")
python3 - "$TMP/latest.json" "$VER" "$NOTES" "$SHA" "$SIZE" <<'EOF'
import json,sys
p,v,n,s,z=sys.argv[1:]
json.dump({"version":v,"notes":n,"file":"Shiin-Instalador.exe","sha256":s,"size":int(z)},open(p,"w"),ensure_ascii=False,indent=2)
EOF
cd "$TMP"
git init -q -b updates
git add -A
git -c user.name=shiin202 -c user.email=shiin202@users.noreply.github.com commit -qm "Shiin $VER"
git remote add origin https://github.com/shiin202/shiin
git push -f origin updates
echo "Publicado: Shiin $VER"
