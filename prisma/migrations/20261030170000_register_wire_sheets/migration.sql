-- Register the Tridium Niagara module (key `wire-sheets`).
--
-- A module row reaches production through a migration and nothing else; the
-- seed never runs there. Same values as the row in prisma/seed.ts, and
-- ON CONFLICT (key) DO NOTHING makes this a no-op on every database the seed
-- has already populated. docs/10-adding-a-module.md is the rule.
--
-- Status is 'active' explicitly, matching the seed's column default. A row
-- grants nobody anything: until an admin grants it, nobody sees the module.

INSERT INTO modules (key, display_name, description, icon, sort_order, status)
VALUES
  (
    'wire-sheets',
    'Tridium Niagara',
    'Check Niagara wire sheets against the sequence of operations, by project.',
    'workflow',
    600,
    'active'
  )
ON CONFLICT (key) DO NOTHING;
