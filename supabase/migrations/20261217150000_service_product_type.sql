-- Jasa (service) products: sold on quotations, SOs and invoices; no stock, no Work Order, no PO.
-- Kept apart from the next migration: a new enum value cannot be used in the transaction that adds it.
alter type public.product_type add value if not exists 'service';
