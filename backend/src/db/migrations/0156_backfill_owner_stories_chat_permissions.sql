-- =============================================================================
-- 0156: Дозаполнение недостающих прав stories/chat/billing:view для ранних
--       пользователей (owner/admin/partner/manager) без затирания существующих.
-- =============================================================================

SET LOCAL app.platform_scope = 'true';

UPDATE users
SET permissions = (
      SELECT ARRAY(
        SELECT DISTINCT p
        FROM unnest(
          COALESCE(users.permissions, ARRAY[]::text[]) ||
          ARRAY[
            'billing:view',
            'stories:read',
            'stories:write',
            'stories:publish',
            'chat:read',
            'chat:write'
          ]::text[]
        ) AS p
        ORDER BY p
      )
    ),
    updated_at = now()
WHERE deleted_at IS NULL
  AND role IN ('owner', 'admin', 'partner')
  AND NOT (
    COALESCE(users.permissions, ARRAY[]::text[]) @>
    ARRAY[
      'billing:view',
      'stories:read',
      'stories:write',
      'stories:publish',
      'chat:read',
      'chat:write'
    ]::text[]
  );

UPDATE users
SET permissions = (
      SELECT ARRAY(
        SELECT DISTINCT p
        FROM unnest(
          COALESCE(users.permissions, ARRAY[]::text[]) ||
          ARRAY['stories:read', 'chat:read', 'chat:write']::text[]
        ) AS p
        ORDER BY p
      )
    ),
    updated_at = now()
WHERE deleted_at IS NULL
  AND role = 'manager'
  AND NOT (
    COALESCE(users.permissions, ARRAY[]::text[]) @>
    ARRAY['stories:read', 'chat:read', 'chat:write']::text[]
  );
