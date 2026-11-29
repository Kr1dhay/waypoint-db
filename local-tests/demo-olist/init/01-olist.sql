-- Builds the `olist` demo database from the real Olist Brazilian E-Commerce
-- dataset (Kaggle: olistbr/brazilian-ecommerce, CC BY-NC-SA 4.0).
-- Runs once, from /docker-entrypoint-initdb.d, on a fresh MySQL volume.
-- The CSVs are mounted at /olist-data (set as secure_file_priv)
-- by docker-compose.yml; fetch them with fetch.sh.
--
-- Five tables. Payments and reviews are folded into `orders` so the demo
-- stays at five tables but can still answer "does late delivery hurt reviews?"

CREATE DATABASE IF NOT EXISTS olist CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE olist;

-- ── Staging: raw CSVs, everything as text ───────────────────────────────
-- The reviews and category-translation CSVs use CRLF line endings; the rest LF.
-- ESCAPED BY '': a few review comments contain literal backslashes.

CREATE TABLE stg_customers (customer_id CHAR(32), customer_unique_id CHAR(32), zip VARCHAR(10), city VARCHAR(80), state CHAR(2));
CREATE TABLE stg_sellers   (seller_id CHAR(32), zip VARCHAR(10), city VARCHAR(80), state CHAR(2));
CREATE TABLE stg_products  (product_id CHAR(32), category VARCHAR(80), name_len VARCHAR(10), desc_len VARCHAR(10),
                            photos VARCHAR(10), weight_g VARCHAR(10), length_cm VARCHAR(10), height_cm VARCHAR(10), width_cm VARCHAR(10));
CREATE TABLE stg_category  (category VARCHAR(80), category_en VARCHAR(80));
CREATE TABLE stg_orders    (order_id CHAR(32), customer_id CHAR(32), status VARCHAR(20), purchased VARCHAR(20), approved VARCHAR(20),
                            carrier VARCHAR(20), delivered VARCHAR(20), estimated VARCHAR(20));
CREATE TABLE stg_items     (order_id CHAR(32), item_no INT, product_id CHAR(32), seller_id CHAR(32), ship_limit VARCHAR(20),
                            price DECIMAL(10,2), freight DECIMAL(10,2));
CREATE TABLE stg_payments  (order_id CHAR(32), seq INT, type VARCHAR(20), installments INT, value DECIMAL(10,2));
CREATE TABLE stg_reviews   (review_id CHAR(32), order_id CHAR(32), score INT, title TEXT, message TEXT, created VARCHAR(20), answered VARCHAR(20));

LOAD DATA INFILE '/olist-data/olist_customers_dataset.csv' INTO TABLE stg_customers
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/olist_sellers_dataset.csv' INTO TABLE stg_sellers
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/olist_products_dataset.csv' INTO TABLE stg_products
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/product_category_name_translation.csv' INTO TABLE stg_category
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\r\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/olist_orders_dataset.csv' INTO TABLE stg_orders
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/olist_order_items_dataset.csv' INTO TABLE stg_items
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/olist_order_payments_dataset.csv' INTO TABLE stg_payments
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\n' IGNORE 1 LINES;
LOAD DATA INFILE '/olist-data/olist_order_reviews_dataset.csv' INTO TABLE stg_reviews
  FIELDS TERMINATED BY ',' OPTIONALLY ENCLOSED BY '"' ESCAPED BY '' LINES TERMINATED BY '\r\n' IGNORE 1 LINES;

CREATE INDEX ix_stg_customers ON stg_customers (customer_id);
CREATE INDEX ix_stg_payments  ON stg_payments (order_id);
CREATE INDEX ix_stg_reviews   ON stg_reviews (order_id);

-- ── Final tables ────────────────────────────────────────────────────────

-- One row per real person (Olist's customer_unique_id). Olist's raw
-- customer_id is per-order, which would make every customer a one-timer.
CREATE TABLE customers (
  customer_id   CHAR(32)    NOT NULL PRIMARY KEY,
  zip_prefix    CHAR(5)     NOT NULL,
  city          VARCHAR(80) NOT NULL,
  state         CHAR(2)     NOT NULL,
  first_order_at DATETIME   NULL,
  INDEX ix_customers_state (state)
) COMMENT = 'Shoppers on the Olist marketplace (Brazil, 2016-2018), one row per person';

CREATE TABLE sellers (
  seller_id   CHAR(32)    NOT NULL PRIMARY KEY,
  zip_prefix  CHAR(5)     NOT NULL,
  city        VARCHAR(80) NOT NULL,
  state       CHAR(2)     NOT NULL,
  INDEX ix_sellers_state (state)
) COMMENT = 'Merchants selling through the Olist marketplace';

CREATE TABLE products (
  product_id          CHAR(32)    NOT NULL PRIMARY KEY,
  category            VARCHAR(80) NULL COMMENT 'English category name',
  category_pt         VARCHAR(80) NULL COMMENT 'Original Portuguese category name',
  photos_qty          INT NULL,
  description_length  INT NULL,
  weight_g            INT NULL,
  length_cm           INT NULL,
  height_cm           INT NULL,
  width_cm            INT NULL,
  INDEX ix_products_category (category)
) COMMENT = 'Product catalogue; prices live on order_items';

CREATE TABLE orders (
  order_id              CHAR(32)    NOT NULL PRIMARY KEY,
  customer_id           CHAR(32)    NOT NULL,
  status                VARCHAR(20) NOT NULL COMMENT 'delivered, shipped, canceled, unavailable, invoiced, processing, created, approved',
  purchased_at          DATETIME    NOT NULL,
  approved_at           DATETIME    NULL,
  shipped_at            DATETIME    NULL COMMENT 'Handed to the carrier',
  delivered_at          DATETIME    NULL COMMENT 'Delivered to the customer',
  estimated_delivery_at DATETIME    NOT NULL COMMENT 'Delivery date promised at purchase',
  payment_type          VARCHAR(20) NULL COMMENT 'Main payment method: credit_card, boleto, voucher, debit_card',
  installments          INT         NULL COMMENT 'Credit card installments for the main payment',
  total_paid            DECIMAL(10,2) NULL COMMENT 'Sum of all payments for the order (BRL)',
  review_score          TINYINT     NULL COMMENT '1-5 stars, the customer''s latest review of the order',
  INDEX ix_orders_customer (customer_id),
  INDEX ix_orders_purchased (purchased_at),
  INDEX ix_orders_status (status),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
) COMMENT = 'One row per order, with its payment and review summarised';

CREATE TABLE order_items (
  order_id       CHAR(32)      NOT NULL,
  item_number    INT           NOT NULL COMMENT '1..n within the order; quantity = number of rows',
  product_id     CHAR(32)      NOT NULL,
  seller_id      CHAR(32)      NOT NULL,
  ship_by        DATETIME      NOT NULL COMMENT 'Deadline for the seller to hand to the carrier',
  price          DECIMAL(10,2) NOT NULL COMMENT 'Item price (BRL)',
  freight_value  DECIMAL(10,2) NOT NULL COMMENT 'Shipping cost charged for this item (BRL)',
  PRIMARY KEY (order_id, item_number),
  INDEX ix_items_product (product_id),
  INDEX ix_items_seller (seller_id),
  CONSTRAINT fk_items_order   FOREIGN KEY (order_id)   REFERENCES orders (order_id),
  CONSTRAINT fk_items_product FOREIGN KEY (product_id) REFERENCES products (product_id),
  CONSTRAINT fk_items_seller  FOREIGN KEY (seller_id)  REFERENCES sellers (seller_id)
) COMMENT = 'Line items: which product, from which seller, at what price';

-- ── Transform ───────────────────────────────────────────────────────────

-- A person can appear under several zips; keep the address of their first order.
INSERT INTO customers (customer_id, zip_prefix, city, state, first_order_at)
SELECT customer_unique_id, zip, city, state, purchased
FROM (
  SELECT c.customer_unique_id, c.zip, c.city, c.state, CAST(o.purchased AS DATETIME) AS purchased,
         ROW_NUMBER() OVER (PARTITION BY c.customer_unique_id ORDER BY o.purchased) AS rn
  FROM stg_customers c JOIN stg_orders o ON o.customer_id = c.customer_id
) t WHERE rn = 1;

INSERT INTO sellers SELECT seller_id, zip, city, state FROM stg_sellers;

INSERT INTO products
SELECT p.product_id,
       COALESCE(t.category_en, NULLIF(p.category, '')),
       NULLIF(p.category, ''),
       NULLIF(p.photos, ''), NULLIF(p.desc_len, ''), NULLIF(p.weight_g, ''),
       NULLIF(p.length_cm, ''), NULLIF(p.height_cm, ''), NULLIF(p.width_cm, '')
FROM stg_products p LEFT JOIN stg_category t ON t.category = p.category;

-- CASE, not CAST(NULLIF(...)): MySQL 9.7 coerces NULLIF's result through INTEGER there.
INSERT INTO orders
SELECT o.order_id, c.customer_unique_id, o.status,
       CAST(o.purchased AS DATETIME),
       CASE WHEN o.approved = '' THEN NULL ELSE CAST(o.approved AS DATETIME) END,
       CASE WHEN o.carrier = '' THEN NULL ELSE CAST(o.carrier AS DATETIME) END,
       CASE WHEN o.delivered = '' THEN NULL ELSE CAST(o.delivered AS DATETIME) END,
       CAST(o.estimated AS DATETIME),
       pm.type, pm.installments, pt.total,
       rv.score
FROM stg_orders o
JOIN stg_customers c ON c.customer_id = o.customer_id
LEFT JOIN (SELECT order_id, SUM(value) AS total FROM stg_payments GROUP BY order_id) pt ON pt.order_id = o.order_id
LEFT JOIN (SELECT order_id, type, installments,
                  ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY value DESC, seq) AS rn
           FROM stg_payments) pm ON pm.order_id = o.order_id AND pm.rn = 1
LEFT JOIN (SELECT order_id, score,
                  ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY answered DESC, created DESC) AS rn
           FROM stg_reviews) rv ON rv.order_id = o.order_id AND rv.rn = 1;

INSERT INTO order_items
SELECT order_id, item_no, product_id, seller_id, CAST(ship_limit AS DATETIME), price, freight FROM stg_items;

DROP TABLE stg_customers, stg_sellers, stg_products, stg_category, stg_orders, stg_items, stg_payments, stg_reviews;

ANALYZE TABLE customers, sellers, products, orders, order_items;
