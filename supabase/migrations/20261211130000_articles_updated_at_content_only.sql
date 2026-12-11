-- articles.updated_at feeds the sitemap's lastmod and the structured data, so it
-- may only move when what readers see changes. Until now every update moved it,
-- including reordering and search-index rebuilds.
drop trigger articles_updated_at on articles;

create trigger articles_updated_at
  before update on articles
  for each row
  when (
    (old.title, old.description, old.content_json, old.video_id, old.status)
    is distinct from
    (new.title, new.description, new.content_json, new.video_id, new.status)
  )
  execute function update_updated_at();
