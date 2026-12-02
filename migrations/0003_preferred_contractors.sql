-- A business's own "preferred" marker on a contractor. Used for filtering and for preferred-first dispatch.
ALTER TABLE contractors ADD COLUMN is_preferred INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_contractors_preferred ON contractors(org_id, is_preferred);
