-- Copia phone -> whatsapp onde whatsapp está vazio. Rodar manualmente. Não sobrescreve whatsapp preenchido.
-- Prévia: select count(*) from public.customers where (whatsapp is null or btrim(whatsapp) = '') and phone is not null and btrim(phone) <> '';
begin;
update public.customers
set whatsapp = btrim(phone)
where (whatsapp is null or btrim(whatsapp) = '')
  and phone is not null and btrim(phone) <> '';
commit;
