-- Busca de clientes sem acento e por dígitos do telefone. Rodar manualmente no SQL Editor.
-- searchCustomers (managementService.js) chama supabase.rpc('search_customers', ...) e
-- cai na busca ilike se a função não existir.
create extension if not exists unaccent with schema extensions;

create or replace function public.search_customers(p_term text, p_limit int default 20)
returns setof public.customers
language sql stable security invoker
set search_path = public, extensions
as $$
  with t as (
    select
      regexp_replace(
        replace(replace(replace(unaccent(btrim(p_term)), '\', '\\'), '%', '\%'), '_', '\_'),
        '\s+', '%', 'g') as pat,
      regexp_replace(
        regexp_replace(regexp_replace(p_term, '\D', '', 'g'), '^55(?=\d{10,})', ''),
        '^0+', '') as digits
  )
  select c.* from public.customers c, t
  where length(btrim(p_term)) >= 2 and (
       unaccent(c.name) ilike '%' || t.pat || '%'
    or unaccent(coalesce(c.code, '')) ilike '%' || t.pat || '%'
    or (length(t.digits) >= 4 and (
         regexp_replace(coalesce(c.whatsapp, ''), '\D', '', 'g') like '%' || t.digits || '%'
      or regexp_replace(coalesce(c.phone, ''), '\D', '', 'g') like '%' || t.digits || '%'))
  )
  order by c.name
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

grant execute on function public.search_customers(text, int) to authenticated;
