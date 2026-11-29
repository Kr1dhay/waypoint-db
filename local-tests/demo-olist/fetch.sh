#!/usr/bin/env bash
# Downloads the Olist Brazilian E-Commerce dataset (Kaggle, CC BY-NC-SA 4.0)
# into ./data. The CSVs are gitignored: the licence doesn't fit an AGPL repo.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
curl -fSL -o data/olist.zip https://www.kaggle.com/api/v1/datasets/download/olistbr/brazilian-ecommerce
unzip -o -q data/olist.zip -d data
rm data/olist.zip data/olist_geolocation_dataset.csv
ls -1 data
