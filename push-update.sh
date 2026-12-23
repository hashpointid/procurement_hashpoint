#!/bin/zsh
set -e

cd "/Volumes/Extreme SSD/Apps/procurement" || exit 1

git add -A

if git diff --cached --quiet; then
  echo "Tidak ada perubahan untuk di-commit."
  exit 0
fi

git commit -m "update: $(date '+%Y-%m-%d %H:%M')"
git push
echo "Selesai: perubahan sudah di-push."
