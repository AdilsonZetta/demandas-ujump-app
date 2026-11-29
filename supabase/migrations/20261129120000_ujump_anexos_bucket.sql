insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ujump-anexos', 'ujump-anexos', true, 52428800, array['image/*','application/pdf','video/*'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
