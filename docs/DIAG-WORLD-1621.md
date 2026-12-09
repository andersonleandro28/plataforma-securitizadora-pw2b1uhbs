# Diagnóstico WORLD R$ 1.621 — BNK Digital (/admin/bank-accounts)

## Situação

- Saldo exibido da BNK Digital: **R$ 88.752,42**
- Caixa real (confirmado pelo usuário): **R$ 87.131,42**
- Diferença: **R$ 1.621,00** = pagamento da WORLD contado **0×** no saldo.

## Registros envolvidos (provados por SQL)

| registro                                            | id                                     | data       | valor    | conta            | status                                                                         |
| --------------------------------------------------- | -------------------------------------- | ---------- | -------- | ---------------- | ------------------------------------------------------------------------------ |
| Despesa "Serviços de Social Media" (expenses)       | `f26fc4f6-7004-4913-8994-dec13c043917` | 09/10/2026 | 1.621,00 | BNK (`97c394bd`) | paid                                                                           |
| Espelho de tesouraria (treasury_transactions)       | `412ee63a-0a54-4440-a907-50cb2e8a6cfc` | 09/10/2026 | 1.621,00 | BNK              | Confirmado, `deleted_at` nulo, **sem external_ref**, `expense_id` = despesa    |
| Movimentação manual duplicada (movimentacoes_caixa) | `fd0c9ddc-5cc7-43b2-8cd1-699d11049774` | 03/11/2026 | 1.621,00 | BNK              | `referencia_tipo='fornecedor'`, `referencia_id=96d47c63` (WORLD), tipo 'saída' |

## Causa (motor contábil, src/lib/accounting-ledger.ts)

1. Passo 3 (tesouraria): o espelho 412ee63a tinha `external_ref` nulo → **não era deduplicado**...
2. Passo 5 (despesas): `countedExpenseMirrorIds` (v0.0.1244) já cobre isso
3. Passo 8 (movimentações): regra fornecedor+valor suprimia a mov 03/11 quando `mirrored`
   — mas `mirrored` era false pois o set "counted" só marca o espelho se ele PASSAR pelo
   passo 3 sem ser descartado.

**Resultado pré-correção:** espelho suprimido por OUTRA etapa + movimentação suprimida = evento contado **0×**.

## Correção aplicada

A lógica `counted` da v0.0.1244 (marcar em `countedExpenseMirrorIds` somente o espelho que
de fato passa pelo passo 3 e é lançado no livro) **já estava no working tree** quando esta
rodada começou — a versão que apresentava o bug era a publicada anteriormente, sem essa
lógica. Com ela:

- Espelho 412ee63a → contado 1× em **09/10** (data real do pagamento) ✔
- Despesa f26fc4f6 → suprimida (passo 5, espelhada) ✔
- Movimentação fd0c9ddc → suprimida (passo 8, `mirrored=true`) ✔
- "Pagamento Valdir" 1.621 (01/12) e Valdir 3.000 → **intactos** (espelhos com
  `external_ref` que casam com a movimentação, ou despesas sem espelho ativo) ✔
- Celcoin e caixa consolidado → **inalterados** ✔

## Prova numérica (réplica SQL do motor)

- Estado antigo (sem a lógica `counted`): a regra fornecedor+valor suprimia a mov
  da WORLD incondicionalmente (5 movimentos, R$ 5.411,00, incl. Valdir 3.000) e o
  espelho sem external_ref não entrava no livro → WORLD fora **0×** → 88.752,42.
- Estado atual (com `counted`): espelho entra em 09/10 (+1.621 de saída), mov 03/11
  suprimida → **87.131,42**.
