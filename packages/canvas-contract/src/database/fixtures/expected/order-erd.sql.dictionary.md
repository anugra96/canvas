# Imported database

_Target: PostgreSQL · 3 tables · 14 columns · 2 relations_

## Diagram

```mermaid
erDiagram
    %% Attribute types allow letters, digits, -, _, (, ), [, ]: spaces become _, commas become -.
    customer["customer"] {
        text customer_id PK
        text email UK
        text display_name
        timestamp_with_time_zone created_at
    }
    order["order"] {
        text order_id PK
        text customer_id FK
        order_status status
        integer total_cents
        timestamp_with_time_zone created_at
    }
    order_item["order_item"] {
        text order_item_id PK
        text order_id FK
        text sku
        integer quantity
        integer unit_price_cents
    }
    customer ||--o{ order : "order_customer_id_fkey"
    order ||--o{ order_item : "order_item_order_id_fkey"
```

## Enums

### order_status

pending, paid, shipped, cancelled

## Tables

### customer

| Column | Type | Required | Default | Key | Description |
| --- | --- | --- | --- | --- | --- |
| customer_id | text | Yes |  | PK |  |
| email | text | Yes |  | UK |  |
| display_name | text | No |  |  |  |
| created_at | timestamp with time zone | Yes | now() |  |  |

**Primary key:** `customer_pkey` (`customer_id`)

**Unique:** `customer_email_unique` (`email`)

### order

| Column | Type | Required | Default | Key | Description |
| --- | --- | --- | --- | --- | --- |
| order_id | text | Yes |  | PK |  |
| customer_id | text | Yes |  | FK |  |
| status | order_status | Yes | 'pending' |  |  |
| total_cents | integer | Yes | 0 |  |  |
| created_at | timestamp with time zone | Yes | now() |  |  |

**Primary key:** `order_pkey` (`order_id`)

**Foreign keys:**
- `order_customer_id_fkey`: (`customer_id`) -> `customer` (`customer_id`); on delete restrict; on update no action

**Checks:**
- `order_total_cents_check`: `total_cents >= 0`

**Indexes:**
- `order_customer_id_idx`: (`customer_id`) using btree

### order_item

| Column | Type | Required | Default | Key | Description |
| --- | --- | --- | --- | --- | --- |
| order_item_id | text | Yes |  | PK |  |
| order_id | text | Yes |  | FK |  |
| sku | text | Yes |  |  |  |
| quantity | integer | Yes |  |  |  |
| unit_price_cents | integer | Yes |  |  |  |

**Primary key:** `order_item_pkey` (`order_item_id`)

**Foreign keys:**
- `order_item_order_id_fkey`: (`order_id`) -> `order` (`order_id`); on delete cascade; on update no action

**Checks:**
- `order_item_quantity_check`: `quantity >= 1`
- `order_item_unit_price_cents_check`: `unit_price_cents >= 0`

**Indexes:**
- `order_item_order_id_idx`: (`order_id`) using btree
