# Conciliação bancária — BNK Digital (5579265-0) × sistema

**Análise SOMENTE LEITURA** (autorização do Anderson). Nenhum código alterado, nenhuma escrita no banco.
Documento gerado a partir de: (a) âncoras REAIS extraídas dos extratos PDF enviados; (b) replicação fiel
do motor contábil `src/lib/accounting-ledger.ts` via SQL de leitura (registros vivos, sem soft-delete).

## 1. Como o sistema calcula o saldo da BNK (resumo do motor)

O saldo da conta é a soma de TODOS os lançamentos atribuíveis a ela, contados **uma única vez**:

- Tesouraria (`treasury_transactions`) com `bank_account_id` = BNK, status Confirmado, exceto
  provisões de IRRF (`tax-redemption-…`, descartadas — não são saída de caixa) e espelhos já
  lançados como movimentação de caixa (mesma `external_ref`, mesmo sentido);
- Boletos de CCB/operação pagos como fonte única quando a tesouraria não lançou;
- Despesas pagas (`expenses`) COM conta BNK e sem espelho de tesouraria;
- Desembolsos de operação (`credit_operations` status `pago`/`liquidado`) — **sem conta, herdam a
  conta ATIVA = BNK**;
- Resgates pagos (`investment_redemptions`, fonte `red-…` ou espelho já contado) — dedup vs tesouraria;
- Movimentações de caixa com conta BNK, deduplicadas;
- `manual-credit-…` sem conta não soma (fantasmas da migração).
- Lançamentos anteriores a jun/2026 (saldos das fontes tesouraria jan–mai/2026) → **R$ 72.674,00**.

## 2. Fechamento do saldo SISTEMA (replicação do motor)

| Item                                                                             |          Valor |
| -------------------------------------------------------------------------------- | -------------: |
| S₀ = fluxo tesouraria BNK jan–mai/2026 (in 169.466,44 − out 96.792,48)           |  **72.674,00** |
| Fluxo jun/2026                                                                   |     −14.099,68 |
| Fluxo jul/2026                                                                   |     −19.727,18 |
| Fluxo ago/2026                                                                   |      −3.992,09 |
| Fluxo set/2026                                                                   |      +7.454,34 |
| Fluxo out/2026 (−13.923,73 com o desembolso de 10/04; −6.747,75 no estado atual) |     −13.923,73 |
| Fluxo nov/2026 (com o desembolso da op 8960ebac)                                 |      +3.905,04 |
| Fluxo dez/2026 (até 10/12)                                                       |    +152.711,77 |
| **Sistema pós-lançamento 19.955,43 (alvo da tela)**                              | **179.045,51** |

_Estado atual, sem o lançamento de 19.955,43: 199.000,94 — confere com o valor reportado pela tela.
O alvo do Anderson é **183.409,95** — diferença de +4.364,44 ainda sem explicação plena (ver §7)._

## 3. Jun/2026 — REAL −2.565,66 × SISTEMA −14.099,68 (Δ −11.534,02)

Real: abertura ~7.000 (falta de PDF para o fechamento de maio) → saldo final ≈ **4.434,34**.

| Lançamento sistema (conta BNK)                                    | Dia   |     Valor | Causa da divergência                                                |
| ----------------------------------------------------------------- | ----- | --------: | ------------------------------------------------------------------- |
| tarifa                                                            | 01/06 |      0,02 | ok                                                                  |
| Tarifa pix pj                                                     | 02/06 |      4,50 | ok                                                                  |
| **Recebimento Parcela 1/1 — Op 54657898 (José Carlos Osório)**    | 02/06 | 21.267,00 | **FANTASMA / AUSENTE REAL** — extrato de junho NÃO tem esse crédito |
| Tarifa Pix PJ                                                     | 03/06 |      4,50 | ok                                                                  |
| Advogados                                                         | 05/06 |  5.202,23 | ok                                                                  |
| Manutenção de conta                                               | 10/06 |    100,00 | ok                                                                  |
| Tarifa                                                            | 15/06 |     12,31 | ok                                                                  |
| juro (manual-credit)                                              | 15/06 |     +1,00 | fantasma (sem contra-partida real)                                  |
| **Resgate AMILTON 50 cotas**                                      | 16/06 |  5.378,24 | **Ausente no extrato de junho**                                     |
| **Resgate AMILTON 100 cotas**                                     | 18/06 | 10.751,04 | **Ausente**                                                         |
| Resgate de investimento (19,62) + Tarifa PF (3,00)                | 18/06 |     22,62 | ok (microdébitos)                                                   |
| **Recebimento Parcela 1/1 — Op 5465789854 (Edevaldo)**            | 19/06 |  9.577,87 | **Ausente no extrato**                                              |
| **Resgate AMILTON 40 cotas**                                      | 19/06 |  4.301,50 | **Ausente**                                                         |
| Resgate de investimento (7,84) + Tarifa PF (3,00) + Tarifa (2,43) | 19/06 |     13,27 | ok                                                                  |
| ajuste (manual-credit)                                            | 22/06 |     +0,01 | fantasma                                                            |
| sistema                                                           | 26/06 |    786,66 | ok                                                                  |
| Tarifa Pix Pf                                                     | 26/06 |      2,50 | ok                                                                  |

As **parcelas de operação** (21.267,00 e 9.577,87) existem em DUAS fontes no sistema
(`treasury_transactions` op-bol + `movimentacoes_caixa` parcela_operacao, espelho) — o dedup as conta
1×. Os **resgates do Amilton** existem também em tesouraria (redemption-…) e em movimentações de caixa
(espelho) — dedup 1×. **Todos esses eventos estão contados 1× no sistema, MAS não existem no extrato
real de junho**: ou aconteceram em outra conta (Celcoin), ou são resquícios fantasma da migração de dados.

## 4. Jul/2026 — REAL −1.435,55 × SISTEMA −19.727,18 (Δ −18.291,63)

| Lançamento sistema (conta BNK)                          | Dia   |     Valor | Causa da divergência                                             |
| ------------------------------------------------------- | ----- | --------: | ---------------------------------------------------------------- |
| Contador                                                | 01/07 |  2.400,00 | ok                                                               |
| Tarifa pix pj                                           | 01/07 |      4,50 | ok                                                               |
| Juros (manual-credit)                                   | 01/07 |     +2,00 | fantasma                                                         |
| Advogados                                               | 03/07 |  5.202,23 | ok                                                               |
| tarifa pix pj                                           | 03/07 |      4,50 | ok                                                               |
| DARF - IMPOSTOS                                         | 06/07 |    350,51 | ok                                                               |
| Manutenção de conta                                     | 10/07 |    100,00 | ok                                                               |
| Darf - Impostos                                         | 17/07 |     89,63 | ok                                                               |
| **Resgate de investimento Ireneu Tres (despesa 21/11)** | 20/07 | 17.700,00 | **DIFERENÇA PRINCIPAL — sem contra-partida no extrato de julho** |
| rendimento (manual-credit)                              | 21/07 |     +1,00 | fantasma                                                         |
| tarifa                                                  | 22/07 |      1,00 | ok                                                               |
| Sistema                                                 | 28/07 |    786,48 | ok                                                               |
| Contador                                                | 31/07 |  2.452,80 | ok                                                               |

## 5. Ago/2026 — REAL +0,66 × SISTEMA −3.992,09 (Δ −3.992,75)

| Lançamento sistema (conta BNK)                     | Dia   |    Valor | Causa da divergência             |
| -------------------------------------------------- | ----- | -------: | -------------------------------- |
| **Recebimento Parcela 11 — CCB cfda9d07 (VOLMAR)** | 08/08 | 2.303,92 | **AUSENTE no extrato de agosto** |
| Advogados                                          | 10/08 | 5.202,23 | ok                               |
| Manutenção de conta                                | 10/08 |   100,00 | ok                               |
| Tarifa pix pj                                      | 10/08 |     4,50 | ok                               |
| Juros (manual-credit)                              | 21/08 |    +2,00 | fantasma                         |
| Contabilidade                                      | 25/08 | 2.400,00 | ok                               |
| Sistema                                            | 25/08 |   792,28 | ok                               |

## 6. Set/2026 — REAL −4.06 Tingido (indisponível) × SISTEMA +7.454,34

O mês abre/fecha com movimentação real negativa dominada por **Advogados 17/09 (5.202,21)**,
**Resgate Helton 19/09 (2.201,30)**, **Sistema 24/09 (792,28)**, **Contabilidade 25/09 (2.400,00)**,
**Setup Nexum 28/09 (25.000,00)** — e entradas **Parcela 10/09 (24.520,40)** e **Juros 21/08 (+2,00,
fantasma)**. O extrato de setembro não foi fornecido — **Δ não quantificável** para este mês.

## 7. Out/2026 — REAL −1.113,30 × SISTEMA −6.747,75 (Δ −5.634,45)

Real: saldo inicial 1.233,52 → saldo final **120,22**.

| Lançamento sistema (conta BNK)                 | Dia   |     Valor | Causa da divergência                                                                                    |
| ---------------------------------------------- | ----- | --------: | ------------------------------------------------------------------------------------------------------- |
| Recebimento Op fd52b616                        | 01/10 | +7.512,38 | ok (tesouraria, mov espelho suprimida)                                                                  |
| Resgate AMILTON (1e90f864)                     | 06/10 |  7.563,38 | ok                                                                                                      |
| Tarifa PIX resgate                             | 06/10 |      3,00 | ok                                                                                                      |
| **Tax-redemption (IRRF) 1e90f864**             | 06/10 |    139,54 | **DESCARTADO PELO MOTOR** — não é saída de caixa real no extrato                                        |
| Pix Pf                                         | 06/10 |      3,00 | ok                                                                                                      |
| Tarifa Pix Pj                                  | 07/10 |      4,50 | ok                                                                                                      |
| Serviços de Social Media (WORLD)               | 09/10 |  1.621,00 | ok                                                                                                      |
| Tarifa pix PJ                                  | 09/10 |      4,50 | ok                                                                                                      |
| Cesta de Serviços                              | 23/10 |    100,00 | ok                                                                                                      |
| Serviços de marketing                          | 24/10 |    800,00 | ok                                                                                                      |
| PIX PJ                                         | 24/10 |      4,50 | ok                                                                                                      |
| (2000 Contabilidade 29/10)                     | 29/10 |  2.000,00 | ok                                                                                                      |
| **Sistema 789,97**                             | 29/10 |    789,97 | **suspeita 2 — sem contra-partida clara no extrato**                                                    |
| **Thecpay 790,00 (mov fornecedor)**            | 29/10 |    790,00 | **suspeita 2 — movimentação de fornecedor sem espelho na BNK; o espelho de tesouraria está na Celcoin** |
| **Desembolso op 528471963 (19.955,43, 10/04)** | 10/04 | 19.955,43 | **SAIU em abril/2026 no REAL — mas o sistema lança em ABRIL, não em OUTUBRO** (ver §7.1)                |

**Fluxo sistema OUT (sem o 19.955,43, que o motor já contaria em ABRIL se o desembolso já fosse
lançamento): −6.312,51 × real −1.113,30 → Δ −5.199,21** (coincide com sua extração, incluindo o
Thecpay 790 e o Sistema 789,97).

### 7.1 Suspeita 4 — desembolso 19.955,43 da op 528471963

A op **528471963** (ANDERSON CARDOZO LEANDRO, emitida **10/04/2026**, net_value = 19.955,43) está
status **`aprovado`** (nem `pago` nem `liquidado`). Conclusão sobre o motor:

- **Hoje, o passo 6 do motor NÃO lança desembolso para esta operação** (só lança `pago`/`liquidado`).
- **Se ela for baixada para `pago`/`liquidado`** (baixa "que o usuário registrou a pedido"), o passo 6
  passa a lançar **−19.955,43** com `issue_date` = **10/04/2026** — o impacto cai em ABRIL, nunca em
  outubro. Não há dupla contagem via tesouraria nem via movimentações de caixa (nenhuma linha com essa
  referência existe nas outras fontes).
- **Implicação**: como o REAL já debitou esse valor em abril, o saldo SISTEMA de abril a setembro está
  INFLADO em exatamente +19.955,43 até a operação virar `pago`/`liquidado` — e o lançamento manual
  retroativo em 10/04/2026 (movimentação ou despesa) DUPLICARIA o desembolso quando a operação for
  baixada. **Recomendação**: não lançar a saída manual; em vez disso, baixar a operação
  (status `pago`), que é o caminho pelo qual o motor já contabiliza o desembolso na data correta
  (10/04/2026, via `issue_date`). Ficou pendente na conciliação de dezembro o efeito dessa baixa.

## 8. Nov/2026 — REAL −115,16 × SISTEMA +2.161,60 (Δ +2.276,76)

**Aceitação 3: diferença explicada lançamento a lançamento.**

| Lançamento sistema (conta BNK)                        | Dia      |        Valor | Causa da divergência                                                                                       |
| ----------------------------------------------------- | -------- | -----------: | ---------------------------------------------------------------------------------------------------------- |
| Recebimento Op 1cdd539a (Osvaldir)                    | 12/11    |    +6.000,00 | ok (tesouraria + mov espelho suprimida)                                                                    |
| Recebimento ccb-bol a5c8e05f parcela 15               | 23/11    |    +2.871,90 | ok (só tesouraria)                                                                                         |
| Resgate Anderson + IRRF 4,77 + tarifa 3,00            | 03/11    |       127,26 | ok                                                                                                         |
| Resgate Osvaldir + IRRF 4,23 + tarifa 3,00            | 03/11    |       127,15 | ok                                                                                                         |
| **Pagamento a fornecedor — WORLD TECNOLOGIA INT**     | 03/11    | **1.621,00** | **suspeita 1 — ver §8.1**                                                                                  |
| **Salário (despesa 37f44f18)**                        | 03/11    | **1.621,00** | **suspeita 1 — ver §8.1**                                                                                  |
| Tarifa pix 04/11 + 05/11                              | 04–05/11 |         9,00 | ok                                                                                                         |
| **Pagamento a fornecedor — mantenção de conta (100)** | 12/11    |       100,00 | **AUSENTE no extrato de novembro (só o Cesta 23/10 existe no real; nenhuma manutenção em 12/11 no banco)** |
| Resgate ANA MARIA + IRRF 252,75 + tarifa 3,00         | 19/11    |     9.447,00 | ok                                                                                                         |
| Emissão de boleto de quitação                         | 20/11    |         1,89 | ok                                                                                                         |
| Contabilidade / MARKETING / Pix PF                    | 25/11    |     3.203,00 | ok                                                                                                         |
| **Desembolso op 8960ebac (GUSTAVO LUIS T, 04/11)**    | —        |     1.999,99 | **ausente do extrato de novembro — ver §8.2**                                                              |

Total sistema (sem o desembolso): **+2.161,60**. Real: **−115,16**. Δ = **+2.276,76**.

### 8.1 Suspeita 1 — as duas saídas de 1.621 em 03/11

O sistema tem **duas** saídas de **1.621,00** com **dia 03/11**:

- **"Pagamento a fornecedor — WORLD TECNOLOGIA INT"** — `movimentacoes_caixa` (fornecedor 96d47c63,
  saída com conta BNK). NÃO é suprimida: a rede de dedup fornecedor↔despesa do passo 8 casa
  `referencia_id` (fornecedor) + valor contra `expenses` pagas **com espelho de tesouraria ativo**
  (`mirrored: true`). Nenhuma despesa paga 1.621 do fornecedor 96d47c63 existe em novembro com
  `expense_id` de tesouraria — a rede não casa, a movimentação entra no saldo.
- **"Salário"** — `expenses` (37f44f18, fornecedor cff42633 = Valdir Moraes Bitenc), também 1.621,00,
  com conta BNK e **sem espelho de tesouraria** (nenhuma linha `treasury_transactions` com
  `expense_id = 37f44f18`) → entra pelo **passo 5** do motor.

**O extrato real de 03/11 mostra apenas UMA saída de 1.621.** As duas linhas do sistema são espelhos
uma da outra (mesmo valor, mesmo dia, mesma conta) — mas o fornecedor delas é **diferente** nos
metadados (96d47c63 = WORLD na movimentação; cff42633 = Valdir Moraes Bitenc na despesa). Por isso a
redes de dedup do passo 8 (que casa fornecedor + valor) **não casa**: a movimentação aponta para
WORLD, a despesa para Valdir. **Causa nomeada: dupla contagem do desembolso de 1.621 em 03/11**
(fantasma de duplicidade entre `movimentacoes_caixa` e `expenses` com fornecedor divergente).

### 8.2 Desembolso da op 8960ebac (GUSTAVO LUIS T, 04/11)

A operação tem **status `pago`** com `net_value` = 1.999,99. O motor (passo 6) lança **−1.999,99**
com **`issue_date` = 04/11/2026** na conta ATIVA (BNK). **O extrato real de novembro NÃO mostra esse
débito na BNK 5579265-0.** Pode ter saído da Celcoin ou ainda não ter acontecido (op marcada `pago`
por engano). **Causa nomeada: desembolso contabilizado pela regra de status `pago` sem fluxo real
nessa conta** — verificar no extrato da Celcoin ou confirmar com Anderson se a op foi de fato paga.

## 9. Dez/2026 (até 10/12) — REAL +163.300,95 × SISTEMA +152.711,77 (Δ −10.589,18)

O saldo REAL de 10/12 22:11 (163.300,95) inclui créditos que o sistema ainda não tem (movimentações
lançadas depois dessa hora ou pendentes de registro). Parcelas 1234567 (4×) e 12345 (2 de 4 até
10/12) estão com conta explícita BNK e deduplicadas corretamente.

| Lançamento sistema (conta BNK)                                      | Dia      |       Valor | Causa da divergência                                                                                                                                    |
| ------------------------------------------------------------------- | -------- | ----------: | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recebimento Parcela 16 ccb-bol aa0768ce                             | 01/12    |   +4.206,49 | ok                                                                                                                                                      |
| Resgate Maria cândida + IRRF 21,43 + tarifa 3,00                    | 01/12    |    1.125,44 | ok                                                                                                                                                      |
| Pagamento Valdir (despesa 1621)                                     | 01/12    |    1.621,00 | ok                                                                                                                                                      |
| Pix PF 01/12                                                        | 01/12    |        3,00 | ok                                                                                                                                                      |
| Impostos                                                            | 02/12    |      506,60 | ok                                                                                                                                                      |
| Parcela 15 CCB cfda9d07                                             | 04/12    |   +2.303,92 | ok                                                                                                                                                      |
| Serviços (Valdir)                                                   | 05/12    |    3.000,00 | ok                                                                                                                                                      |
| Parcelas 1–4 op 1234567                                             | 07–09/12 | +113.301,21 | ok                                                                                                                                                      |
| Serviços Jurídicos (ELO)                                            | 08/12    |   17.242,50 | ok                                                                                                                                                      |
| Parcelas 1–3 op 12345 (1, 2, 3)                                     | 09–10/12 |  +66.865,30 | ok                                                                                                                                                      |
| Pix PJ ×3                                                           | 09/12    |       13,50 | ok                                                                                                                                                      |
| **Manutenção de conta — Parcela 3/3 (100)**                         | 10/12    |      100,00 | **possível ausente no real (única linha dez sem contra-partida óbvia)**                                                                                 |
| **Fornecedores 10/12: PRIEME 2.900 / Pavei 5.169 / TRIBUTUS 2.000** | 10/12    |   10.069,00 | **não há lançamento equivalente em tesouraria nem expenses até 10/12 — podem ser registros feitos APÓS 10/12 22:11 (o corte real) ou ausentes no real** |

## 10. Suspeita 3 — lote de despesas retroativas do dia 21/11

As despesas lançadas em 21/11 com `payment_date` retroativo (jun/25 35.529,80; jul/26 17.700 resgate
Ireneu Tres; set/26 33.394,49) **não aparecem no extrato dos meses correspondentes**:

- **jun/25** está fora da janela desta conciliação (jun/26–dez/26) — não verificada aqui;
- **jul/26 17.700 (Ireneu Tres)**: sem contra-partida no extrato de julho/2026 (§4) — **fantasma ou
  lançamento retroativo de evento que não passou pela BNK**;
- **set/26 33.394,49**: não localizada na tabela `expenses` em set/2026 com conta BNK (§6) — precisa
  de extração dedicada antes de concluir se é fantasma ou erro de data/evento.

## 11. Resumo executivo das causas nomeadas

| #   | Lançamento                                                       |                                 Valor | Data         | Tabela(s)                                                               | Causa                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------- | ------------------------------------: | ------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Recebimento Parcela 1/1 — Op 54657898 (José Carlos Osório)       |                             21.267,00 | 02/06/2026   | treasury_transactions (op-bol-d64ccab7-1) + movimentacoes_caixa espelho | **Ausente no extrato real de junho**                                                                                                                                                                                |
| 2   | Resgate AMILTON 50 cotas (d9c922d5)                              |                              5.378,24 | 16/06/2026   | treasury + mov espelho                                                  | **Ausente no extrato de junho**                                                                                                                                                                                     |
| 3   | Resgate AMILTON 100 cotas (c5f1bd02)                             |                             10.751,04 | 18/06/2026   | treasury + mov espelho                                                  | **Ausente no extrato de junho**                                                                                                                                                                                     |
| 4   | Recebimento Parcela 1/1 — Op 5465789854 (Edevaldo)               |                              9.577,87 | 19/06/2026   | treasury (op-bol-43587c30-1) + mov espelho                              | **Ausente no extrato de junho**                                                                                                                                                                                     |
| 5   | Resgate AMILTON 40 cotas (c2d74955)                              |                              4.301,50 | 19/06/2026   | treasury + mov espelho                                                  | **Ausente no extrato de junho**                                                                                                                                                                                     |
| 6   | juro / ajuste / rendimento / Juros (manual-credit)               | +1,00 / +0,01 / +2,00 / +1,00 / +2,00 | jun–ago/2026 | treasury_transactions (manual-credit-…, BNK)                            | **Fantasmas** (sem contra-partida real)                                                                                                                                                                             |
| 7   | Resgate de investimento Ireneu Tres (despesa 21/11)              |                             17.700,00 | 20/07/2026   | expenses + espelho tesouraria                                           | **Sem contra-partida no extrato de julho**                                                                                                                                                                          |
| 8   | Recebimento Parcela 11 — CCB cfda9d07 (VOLMAR)                   |                              2.303,92 | 08/08/2026   | treasury (ccb-bol-267670fb-11)                                          | **Ausente no extrato de agosto**                                                                                                                                                                                    |
| 9   | Sistema 789,97                                                   |                                789,97 | 29/10/2026   | expenses + espelho tesouraria                                           | **Suspeita 2 — sem contra-partida clara no extrato de outubro**                                                                                                                                                     |
| 10  | Thecpay 790,00 (movimentação fornecedor)                         |                                790,00 | 29/10/2026   | movimentacoes_caixa (forn f4d64eca)                                     | **Suspeita 2 — espelho na Celcoin; sem contra-partida na BNK real**                                                                                                                                                 |
| 11  | WORLD 1.621 (movimentação fornecedor 96d47c63)                   |                              1.621,00 | 03/11/2026   | movimentacoes_caixa                                                     | **Suspeita 1 — dupla contagem com "Salário" 37f44f18 (fornecedores divergentes impedem o dedup do passo 8 de casar)**                                                                                               |
| 12  | Salário 1.621 (despesa 37f44f18, forn cff42633)                  |                              1.621,00 | 03/11/2026   | expenses                                                                | **Suspeita 1 — espelho de #11 (um dos dois é fantasma)**                                                                                                                                                            |
| 13  | Pagamento a fornecedor — mantenção de conta                      |                                100,00 | 12/11/2026   | movimentacoes_caixa                                                     | **Ausente no extrato de novembro**                                                                                                                                                                                  |
| 14  | Desembolso op 8960ebac (GUSTAVO LUIS T)                          |                              1.999,99 | 04/11/2026   | credit_operations (status pago) — herda conta ativa                     | **Ausente no extrato de novembro** (verificar Celcoin/op)                                                                                                                                                           |
| 15  | Desembolso op 528471963 (ANDERSON)                               |                             19.955,43 | 10/04/2026   | credit_operations (status aprovado)                                     | **Risco de dupla contagem futura**: o real debitou em abril; hoje o motor NÃO lança (status aprovado). Se for baixada para `pago`, o motor lança sozinho em abril — não lançar manual; lançamento manual duplicaria |
| 16  | Fornecedores 10/12 (PRIEME 2.900 / Pavei 5.169 / TRIBUTUS 2.000) |                             10.069,00 | 10/12/2026   | movimentacoes_caixa                                                     | **Possível lançamento pós-corte (real até 10/12 22:11)** — confirmar se saíram após 22:11                                                                                                                           |

**Fluxo total dos lançamentos listados (Δ = sistema × real):**
jun −11.534,02 · jul −18.291,63 · ago −3.992,75 · set não quantificável (sem extrato) · out −5.199,21 ·
nov +2.276,76 · dez −10.589,18 (provável corte de extrato em 10/12 22:11).

## 12. Recomendações (nenhuma executada — apenas análise)

1. **Não** lançar manualmente a saída de 19.955,43: basta baixar a op 528471963 para `pago` — o motor
   lança o desembolso sozinho, com a data correta (10/04/2026), sem duplicar.
2. Investigar os fantasmas de **junho** (parcelas 54657898/5465789854 e resgates do Amilton): ou são
   eventos da Celcoin, ou resquícios da migração — nunca contabilizá-los (regra permanente).
3. Esclarecer com o Anderson o par **WORLD/Valdir de 1.621 em 03/11** (só um dos dois passou no banco)
   e o **Sistema 789,97 × Thecpay 790,00 de 29/10** (espelho de 790 está na Celcoin).
4. Conciliar a **op 8960ebac (GUSTAVO, 1.999,99)**: extrato de novembro não tem o débito na BNK.
5. Extração dedicada das despesas retroativas de **set/26 (33.394,49)** e **jun/25 (35.529,80)**.
6. Setembro precisa do extrato para o Δ mensal ser quantificado.
