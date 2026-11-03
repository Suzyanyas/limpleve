begin;
alter table public.budgets drop constraint budgets_customer_id_fkey;
alter table public.budgets add constraint budgets_customer_id_fkey foreign key (customer_id) references public.customers(id) on delete restrict;
commit;
