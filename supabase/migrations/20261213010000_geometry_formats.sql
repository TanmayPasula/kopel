-- Accept mesh formats (STL, OBJ, PLY, 3MF) as well as CAD (STEP, IGES, BREP).
-- Mesh files carry no units, so the user's choice is stored with the run.
alter table public.runs
  add column geometry_unit text check (geometry_unit in ('mm', 'cm', 'm', 'in'));

-- Geometry uploads keep their original extension; raise the size limit for
-- finely tessellated STL files.
update storage.buckets set file_size_limit = 524288000 where id = 'geometry';
