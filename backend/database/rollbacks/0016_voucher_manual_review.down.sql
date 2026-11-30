-- Refuse rollback if any voucher data exists; voucher submissions and review
-- records are financial history and must not be deleted by a schema rollback.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM voucher_submission_events)
     OR EXISTS (SELECT 1 FROM voucher_submissions)
     OR EXISTS (SELECT 1 FROM voucher_catalog) THEN
    RAISE EXCEPTION 'Cannot roll back voucher migration while voucher data exists';
  END IF;
END $$;

DROP TABLE voucher_submission_events;
DROP TABLE voucher_submissions;
DROP TABLE voucher_catalog;

DELETE FROM role_permissions rp
USING permissions p
WHERE rp.permission_id = p.id
  AND p.name IN ('voucher.review','voucher.catalog.manage','voucher.code.view');

DELETE FROM permissions
WHERE name IN ('voucher.review','voucher.catalog.manage','voucher.code.view');
