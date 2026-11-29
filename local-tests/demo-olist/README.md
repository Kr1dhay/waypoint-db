# Olist demo database (MySQL)

A five-table MySQL database built from **real** e-commerce data: the
[Olist Brazilian E-Commerce dataset](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce)
(~100k anonymised orders, Sept 2016 – Oct 2018). It has genuine
patterns, so it works for demo videos and realistic feature testing.

Licence: **CC BY-NC-SA 4.0** (Olist). The CSVs are gitignored and fetched
on demand; don't commit them. Credit "Olist" if the data appears in a video.

## Run it

```bash
./local-tests/demo-olist/fetch.sh                                  # once: download CSVs into ./data
docker compose -f local-tests/demo-olist/docker-compose.yml up -d --wait   # first start builds in ~25s
docker compose -f local-tests/demo-olist/docker-compose.yml down -v        # wipe; next up rebuilds
```

Connect in Waypoint: **MySQL**, host `127.0.0.1`, port **3307**, user `root`,
password `demo`, database `olist`.

## Tables

| table | rows | notes |
|---|---|---|
| `customers` | 96,096 | one row per real person (Olist's `customer_unique_id`), city/state of first order |
| `sellers` | 3,095 | merchant city/state |
| `products` | 32,951 | English `category` (+ original `category_pt`), weight and dimensions |
| `orders` | 99,441 | status, purchase/approve/ship/deliver/estimated timestamps, plus folded-in `payment_type`, `installments`, `total_paid`, `review_score` |
| `order_items` | 112,650 | order → product + seller, `price`, `freight_value` (BRL) |

`orders → customers`, `order_items → orders / products / sellers` are real
foreign keys. Payments and reviews were merged into `orders` to keep it at
five tables: the main payment by value and the latest review per order.

## Patterns worth showing off

- **Late deliveries tank reviews:** on-time orders average 4.29★, late ones 2.57★.
- **Black Friday:** Nov 2017 jumps to ~7.5k orders from ~4.5k a month.
- **Growth:** volume roughly grows month-on-month through 2017 into 2018.
- **Geography:** São Paulo (SP) dominates both buyers and sellers; delivery
  times stretch for north/north-east states (e.g. RR, AP, AM).
- **Low retention:** only ~3% of customers ever order twice.
- **Categories:** health_beauty, watches_gifts and bed_bath_table lead revenue.
- **Payments:** credit cards with many installments vs. *boleto* (bank slip).

Sample prompts: "Do late deliveries get worse reviews?", "Which states have
the slowest delivery vs. the promised date?", "Monthly revenue trend, and what
happened in November 2017?", "Which sellers have the most 1-star reviews?",
"Does freight cost as a share of price differ by state?"
