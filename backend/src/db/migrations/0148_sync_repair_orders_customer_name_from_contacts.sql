-- Синхронизация устаревших денормализованных имён клиентов в нарядах с актуальными карточками контактов (ФИО).
UPDATE repair_orders ro
SET customer_name = live.full_name,
    updated_at = now()
FROM (
  SELECT
    c.id,
    c.tenant_id,
    NULLIF(
      TRIM(
        CONCAT_WS(
          ' ',
          NULLIF(TRIM(COALESCE(c.last_name, '')), ''),
          NULLIF(TRIM(COALESCE(c.first_name, '')), ''),
          NULLIF(TRIM(COALESCE(c.middle_name, '')), '')
        )
      ),
      ''
    ) AS full_name
  FROM contacts c
  WHERE c.deleted_at IS NULL
) AS live
WHERE ro.customer_id = live.id
  AND ro.tenant_id = live.tenant_id
  AND ro.deleted_at IS NULL
  AND live.full_name IS NOT NULL
  AND ro.customer_name IS DISTINCT FROM live.full_name;
