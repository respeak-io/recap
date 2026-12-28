-- Content hash (lowercase hex sha256) of the stored file, so `recap push` and
-- `recap diff` can tell a replaced image from an unchanged one.
-- Null for images uploaded before this column existed: the v1 image list hashes
-- those from storage the first time it returns them.
alter table images add column sha256 text;
