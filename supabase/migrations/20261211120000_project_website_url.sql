-- Optional link from a project's public docs to its product website.
-- The check also covers direct writes through the Data API. No explicit grant is
-- needed: anon and authenticated hold table-level privileges on projects.
alter table projects add column website_url text
  check (website_url ~* '^https?://');
