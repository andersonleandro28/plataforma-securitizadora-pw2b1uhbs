-- Data do EVENTO para movimentações manuais de caixa.
-- Problema: a tabela movimentacoes_caixa não tem coluna de data do evento —
-- o extrato e os saldos mensais posicionavam o lançamento por created_at.
-- Um pagamento de 01/06/2025 registrado em 10/12/2026 aparecia como saída de
-- dez/2026, bagunçando a conciliação de caixa.
--
-- Solução: coluna event_date (date, anulável). NULL = lançamento sem data do
-- evento informada (processos automáticos e registros antigos) — o motor
-- contábil continua usando created_at como fallback, comportamento inalterado.
-- Apenas o registro MANUAL passa a gravar e respeitar a data do evento.

alter table public.movimentacoes_caixa
  add column if not exists event_date date;

comment on column public.movimentacoes_caixa.event_date is
  'Data real do evento (pagamento/recebimento) para lançamentos MANUAIS de caixa; NULL = usar created_at como fallback (processos automáticos e registros antigos).';
