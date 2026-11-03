-- Agregados do painel (getOverviewStats). Rodar manualmente no SQL Editor.
-- Sem estas funções, managementService.js usa consultas paginadas como fallback.

-- Produtos mais vendidos no histórico completo (vendas confirmed/delivered)
create or replace function public.top_products(p_limit int default 5)
returns table(name text, qty numeric, revenue numeric)
language sql stable security invoker
set search_path = public
as $$
  select bi.product_name, sum(bi.quantity), sum(bi.total_price)
  from public.budget_items bi
  join public.budgets b on b.id = bi.budget_id
  where b.status in ('confirmed', 'delivered')
  group by bi.product_name
  order by 2 desc
  limit least(greatest(coalesce(p_limit, 5), 1), 50);
$$;

grant execute on function public.top_products(int) to authenticated;

-- Faturamento total e base do ticket médio, histórico completo.
-- total_revenue: soma de total das vendas confirmed/delivered.
-- paid_total / paid_count: mesmas vendas com payment_status = 'pago' (ticket médio = paid_total / paid_count).
create or replace function public.sales_totals()
returns table(total_revenue numeric, paid_total numeric, paid_count bigint)
language sql stable security invoker
set search_path = public
as $$
  select
    coalesce(sum(coalesce(b.total, 0)), 0),
    coalesce(sum(coalesce(b.total, 0)) filter (where b.payment_status = 'pago'), 0),
    count(*) filter (where b.payment_status = 'pago')
  from public.budgets b
  where b.status in ('confirmed', 'delivered');
$$;

grant execute on function public.sales_totals() to authenticated;
