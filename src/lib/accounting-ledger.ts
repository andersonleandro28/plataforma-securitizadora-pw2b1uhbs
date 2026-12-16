import { supabase } from '@/lib/supabase/client'
import {
  classifyMovimentacaoCaixaAccounting,
  isTaxProvisionTransaction,
} from '@/lib/financial-classification'
import {
  getConsolidatedCaptacoes,
  type RawInvestment,
  type RawSubscription,
} from '@/lib/captacoes-service'

export interface AccountingTransaction {
  id: string
  date: string // YYYY-MM-DD
  type: 'in' | 'out'
  category: string
  description: string
  value: number
  accumulated_balance: number
  /**
   * true quando o lançamento é ESPELHO CONTÁBIL automático (parcela de CCB/
   * Operação, liquidação, resgate ou imposto de resgate — criado por trigger de
   * banco). Alimenta DRE/DFC/Livro Caixa e TAMBÉM o saldo bancário: provado em
   * dados, os espelhos representam fluxo real da conta (entradas de parcelas e
   * saídas de resgate passaram pelo banco). A deduplicação contra
   * movimentacoes_caixa (passo 8) e contra boletos/expenses garante que cada
   * evento entre uma única vez no saldo.
   */
  is_bank_mirror?: boolean
  /**
   * true quando o lançamento foi suprimido do SALDO pela deduplicação
   * (passo 8): permanece na listagem do Livro Caixa, mas é ignorado no
   * acumulado (runningGlobal) e nos saldos por conta bancária.
   */
  dedup_suppressed?: boolean
  bank_account_id?: string | null
  bank_account_info?: {
    bank_name: string
    branch?: string | null
    account_number: string
  } | null
}

export interface BankAccountBalanceSummary {
  id: string
  bank_name: string
  branch?: string | null
  account_number: string
  is_active: boolean
  balance: number
}

export interface AccountingLedgerResult {
  transactions: AccountingTransaction[]
  balancesByAccount: Record<string, number>
  totalCashBalance: number
  accountSummaries: BankAccountBalanceSummary[]
  /**
   * Líquido (entradas − saídas) das transações de tesouraria que são ESPELHOS
   * contábeis automáticos (criadas por trigger) por conta bancária — apenas
   * diagnóstico: quanto do saldo vem de espelhos automáticos.
   */
  bankMirrorNetByAccount: Record<string, number>
  /**
   * Diagnóstico (console): líquido (in − out) por conta × tipo de referência
   * da tesouraria (ccb-bol, op-bol, op-liq, redemption, tax-redemption,
   * manual-credit, sem ref). NÃO altera saldo algum — existe para reproduzir
   * em números a decomposição que fecha no caixa real da conta.
   */
  netByAccountAndRefType?: Record<string, Record<string, number>>
  /**
   * Diagnóstico (console): líquido de lançamentos SEM conta bancária que NÃO
   * somam em conta alguma (créditos manuais de tesouraria sem conta —
   * lançamentos contábeis avulsos sem fluxo bancário — e despesas pagas sem
   * conta espelhadas por transação de tesouraria). Provado em dados:
   * BNK = −412,61 e Celcoin = 0.
   */
  unassignedNet?: number
  /**
   * Saldo acumulado OFICIAL de cada lançamento, calculado NO MESMO loop que
   * produz os saldos por conta (balancesByAccount / accountSummaries): o
   * lançamento que soma em conta alguma carrega o saldo corrido da sua conta
   * (dedup_suppressed, fantasmas manual-credit- sem conta e cortes asOfDate
   * já aplicados, exatamente como nos totais do topo). O extrato
   * (/admin/bank-accounts) exibe estes valores — nunca recalcule o running
   * balance fora do motor, senão a coluna diverge dos totais.
   */
  runningBalances?: Map<string, number>
}

export interface FetchAccountingOptions {
  inicio?: string // YYYY-MM-DD
  fim?: string // YYYY-MM-DD
  asOfDate?: string // YYYY-MM-DD (saldo apurado até esta data inclusive)
}

/**
 * Normaliza uma data para o formato YYYY-MM-DD evitando deslocamento de timezone.
 */
export function normalizeAccountingDate(value: string | null | undefined): string {
  if (!value) return new Date().toISOString().split('T')[0]
  const str = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str

  const d = new Date(str)
  if (isNaN(d.getTime())) return str.split('T')[0]

  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0)
  return local.toISOString().split('T')[0]
}

/**
 * Executa a consolidação contábil oficial do Livro Caixa das fontes primárias:
 * - Captações / Aportes de Debêntures (investments + debenture_subscriptions deduplicados)
 * - Aquisições de CCB (recebiveis_ccb)
 * - Transações do Tesoureiro (treasury_transactions)
 * - Boletos de CCB quitados (recebiveis_ccb.boletos)
 * - Despesas pagas (expenses)
 * - Operações de crédito pagas (credit_operations)
 * - Resgates pagos (investment_redemptions)
 * - Movimentações de Caixa avulsas deduplicadas (movimentacoes_caixa)
 *
 * Cada transação carrega is_bank_mirror: true quando é espelho contábil
 * automático (parcela/liquidação/resgate criado por trigger). Os espelhos
 * permanecem na lista (DRE/DFC/Livro Caixa continuam vendo tudo) e TAMBÉM
 * somam no saldo por conta bancária (balancesByAccount / accountSummaries):
 * representam fluxo bancário real, já deduplicado contra movimentacoes_caixa.
 *
 * CAIXA REAL (regra de ouro, mesma família do conserto dos saldos por conta na
 * v0.0.1187): lançamento de tesouraria SEM bank_account_id explícito NÃO é
 * fluxo bancário real — não entra no caixa global (runningGlobal /
 * accumulated_balance / totalCashBalance), que passa a ser a SOMA dos saldos
 * por conta (accountSummaries). Provado em dados: suprimir tesouraria
 * op-bol/op-liq e manual-credit sem conta (155.185,65 + 35.390,00 +
 * 52.511,28) e não contar 2× despesa espelhada por tesouraria (−412,64) faz o
 * global fechar exatamente no caixa real consolidado (BNK 10.650,77 +
 * Celcoin 1.240,30 = 11.891,07). A despesa espelhada por tesouraria
 * (tt.expense_id) também não conta 2× — o passo 5 a suprime do saldo SEMPRE
 * (com ou sem conta bancária; a saída já foi lançada pela transação tt-).
 * NADA é removido da lista nem escondido: o Livro Caixa exibe todos os
 * lançamentos — espelhos e suprimidos pela dedup incluídos (estes com
 * dedup_suppressed: true, que os exclui apenas do SALDO).
 *
 * Garante consistência idêntica entre Livro Caixa (useAccounting / /admin/accounting),
 * Extrato Bancário (/admin/bank-accounts), DRE, DFC e Fluxo de Caixa Projetado (/reports).
 */
export async function fetchConsolidatedAccountingLedger(
  options: FetchAccountingOptions = {},
): Promise<AccountingLedgerResult> {
  const [
    { data: subs },
    { data: invs },
    { data: recs },
    { data: exps },
    { data: ops },
    { data: reds },
    { data: movs },
    { data: tt },
    { data: companyBanks },
    { data: mapMovs },
    // Espelhos de despesa lançados pela tesouraria (tt.expense_id): insumo da
    // exclusão total do espelho mov- de despesa no passo 8 — a tarifa PIX do
    // resgate pago não pode aparecer 2× no extrato (despesa + tesouraria).
    { data: expenseMirrors },
  ] = await Promise.all([
    supabase
      .from('debenture_subscriptions')
      .select(
        'id, investor_name, document_number, total_amount, unit_price, quantity, subscription_date, created_at, status, investment_id, investments(quotas, redeemed_quotas, unit_price, transfer_value, transfer_date, status)',
      )
      .is('deleted_at', null),
    supabase
      .from('investments')
      .select(
        'id, user_id, quotas, redeemed_quotas, unit_price, total_value, transfer_value, transfer_date, status, created_at, profiles!investments_user_id_fkey(id, full_name, document_number, pj_company_name), debenture_subscriptions(id, total_amount, subscription_date, status)',
      ),
    supabase
      .from('recebiveis_ccb')
      .select(
        'id, acquisition_value, created_at, boletos, ccb_id, profiles!recebiveis_ccb_tomador_id_fkey(full_name, pj_company_name)',
      ),
    supabase
      .from('expenses')
      .select(
        'id, amount, description, payment_date, due_date, status, bank_account_id, suppliers(company_name), supplier_id, category, recurrence_group_id',
      ),
    supabase
      .from('credit_operations')
      .select(
        'id, requested_value, face_value, issue_date, created_at, updated_at, status, sacado, liquidation_date, liquidation_value, operation_calculations(net_value)',
      ),
    supabase
      .from('investment_redemptions')
      .select(
        'id, net_value, updated_at, created_at, status, profiles!investment_redemptions_user_id_fkey(full_name, pj_company_name)',
      ),
    supabase
      .from('movimentacoes_caixa')
      .select(
        'id, tipo, categoria, descricao, valor, user_id, created_at, event_date, referencia_id, referencia_tipo, referencia_numero, bank_account_id',
      )
      .is('deleted_at', null),
    supabase
      .from('treasury_transactions')
      .select(
        'id, type, category, amount, description, date, external_ref, expense_id, bank_account_id, created_by, referencia_tipo, reference_id',
      )
      .is('deleted_at', null)
      .or('status.eq.Confirmado,status.is.null'),
    // SEM whitelist de categorias (conserto do mês 9/2026): toda transação de
    // tesouraria confirmada é lançamento financeiro legítimo — tarifa bancária,
    // manutenção de conta, advogados etc. — e tem de aparecer no Livro Caixa
    // (com lixeira) e somar nos totais do mês, exatamente como o DRE as conta
    // (use-dre.ts busca a tesouraria SEM filtro de categoria). A whitelist
    // antiga escondia do extrato categorias manuais de backfill (as saídas
    // ficavam sem lixeira E fora do cálculo do mês). Duplicação com expenses
    // já é coberta: a despesa espelhada por tt (expense_id) é suprimida no
    // passo 5 e a tt com expense_id é suprimida contra expenseIdsInDre no
    // fluxo abaixo (mesma regra do DRE).
    supabase
      .from('company_bank_accounts')
      .select('id, bank_name, branch, account_number, is_active')
      .order('is_active', { ascending: false }),
    supabase
      .from('mapeamento_movimentacoes')
      .select('movimentacao_caixa_id, origem_tabela, origem_id')
      .in('origem_tabela', ['fornecedores', 'despesas', 'investment_redemptions']),
    // Espelhos de despesa lançados pela tesouraria (tt.expense_id): insumo da
    // exclusão total do espelho mov- de despesa no passo 8 — a tarifa PIX do
    // resgate pago não pode aparecer 2× no extrato (despesa + tesouraria).
    supabase
      .from('treasury_transactions')
      .select('id, expense_id')
      .not('expense_id', 'is', null)
      .is('deleted_at', null)
      .or('status.eq.Confirmado,status.is.null'),
  ])

  // Despesas já espelhadas pela tesouraria (tt.expense_id): uma despesa espelhada
  // por transação de tesouraria não pode sair 2× do caixa global (passo 5 já a
  // suprime do livro quando espelhada sem conta; aqui garantimos também que a
  // cópia da tesouraria não some 2× no fluxo bancário). Provado em dados:
  // residual −412,64 no global consolidado.
  // Espelhos de despesa EFETIVAMENTE lançados no livro (passo 3): um tt com
  // expense_id só prova que o desembolso já está contabilizado por outra fonte
  // quando ele PASSA pelo passo 3 sem ser descartado. A existência crua do tt
  // não basta: se o espelho cai fora do livro (descarte no passo 3, fetch sem a
  // linha, conta inexistente), suprimir a despesa (passo 5) E a movimentação
  // manual fornecedor+valor (passo 8) zerava o evento — o desembolso saía do
  // saldo por completo (caso WORLD TECNOLOGIA R$ 1.621, BNK Digital: despesa
  // paga 09/10 + espelho ativo + movimentação manual, tudo suprimido, caixa
  // inflado em R$ 1.621). Com o conjunto "counted" o evento conta EXATAMENTE
  // uma vez: ou pelo espelho (tt-), ou pela despesa/movimentação quando o
  // espelho não chega a ser lançado.
  // Preenchido a partir do fetch dedicado (tt com expense_id, Confirmado ou sem
  // status — mesma janela do passo 3): só espelho EFETIVAMENTE lançado no livro
  // prova que o desembolso já foi contabilizado pela tesouraria.
  const countedExpenseMirrorIds = new Set<string>()
  ;(expenseMirrors || []).forEach((m: any) => {
    if (m.expense_id) countedExpenseMirrorIds.add(String(m.expense_id))
  })

  const expenseMap = new Map<
    string,
    { payment_date: string | null; due_date: string | null; status: string }
  >()
  ;(exps || []).forEach((e: any) => {
    expenseMap.set(e.id, {
      payment_date: e.payment_date,
      due_date: e.due_date,
      status: e.status,
    })
  })

  const redemptionMap = new Map<
    string,
    { updated_at: string; created_at: string; status: string }
  >()
  ;(reds || []).forEach((r: any) => {
    redemptionMap.set(r.id, {
      updated_at: r.updated_at,
      created_at: r.created_at,
      status: r.status,
    })
  })

  const movIdToExpenseId = new Map<string, string>()
  ;(mapMovs || []).forEach((m: any) => {
    if (m.movimentacao_caixa_id && m.origem_id) {
      if (m.origem_tabela === 'fornecedores' || m.origem_tabela === 'despesas') {
        movIdToExpenseId.set(m.movimentacao_caixa_id, m.origem_id)
      }
    }
  })

  const bankMap = new Map<
    string,
    { bank_name: string; branch: string | null; account_number: string; is_active: boolean }
  >()

  ;(companyBanks || []).forEach((b: any) => {
    const info = {
      bank_name: b.bank_name,
      branch: b.branch,
      account_number: b.account_number,
      is_active: Boolean(b.is_active),
    }
    bankMap.set(b.id, info)
  })

  // Diagnóstico: líquido (in − out) de lançamentos SEM conta bancária que não
  // somam em conta alguma (créditos manuais de tesouraria sem conta; despesas
  // pagas sem conta espelhadas pela tesouraria). Provado em dados: BNK = −412,61.
  let unassignedNet = 0

  // Lançamento sem conta explícita NÃO é atribuído a nenhuma conta bancária:
  // cai apenas no saldo global (Livro Caixa/DRE/DFC). Atribuir tudo à conta
  // ativa inflava artificialmente o caixa da conta principal (BNK Digital),
  // absorvendo lançamentos operacionais que não passaram por ela.
  const resolveBank = (id?: string | null) => {
    if (id && bankMap.has(id)) {
      return { id, info: bankMap.get(id)! }
    }
    return { id: null, info: null }
  }

  const transactions: Omit<AccountingTransaction, 'accumulated_balance'>[] = []

  // 1. Captações
  const rawInvs = (invs || []) as RawInvestment[]
  const rawSubs = (subs || []) as RawSubscription[]
  const captacoes = getConsolidatedCaptacoes(rawInvs, rawSubs)

  captacoes.forEach((cap) => {
    const bInfo = resolveBank(null)
    transactions.push({
      id: cap.id,
      date: cap.date,
      type: 'in',
      category: 'Subscrição de Debênture',
      description: `Subscrição / Aporte — ${cap.investorName}`,
      value: cap.valor,
      bank_account_id: bInfo.id,
      bank_account_info: bInfo.info,
    })
  })

  // Padrões de external_ref criados por TRIGGER de banco (espelhos contábeis
  // automáticos, sem fluxo bancário real): parcelas de CCB (ccb-bol-…), parcelas
  // de operação (op-bol-…), liquidação integral (op-liq-…), resgates
  // (redemption-…) e imposto retido no resgate (tax-redemption-…). Lançamentos
  // manuais de tesouraria (ex.: manual-credit-…) NÃO são espelhos.
  const MIRROR_REF = /^(ccb-bol|op-bol|op-liq|redemption|tax-redemption)-/

  // 2. Aquisições CCB
  ;(recs || []).forEach((rec: any) => {
    const prof = Array.isArray(rec.profiles) ? rec.profiles[0] : rec.profiles
    const tomador = prof?.pj_company_name || prof?.full_name || 'Desconhecido'
    const valAcq = Number(rec.acquisition_value || 0)
    const bInfo = resolveBank(null)
    transactions.push({
      id: `acq-${rec.id}`,
      date: normalizeAccountingDate(rec.created_at),
      type: 'out',
      category: 'Aquisição de CCB',
      description: `Aquisição de CCB — ${tomador} — R$ ${valAcq.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      value: valAcq,
      bank_account_id: bInfo.id,
      bank_account_info: bInfo.info,
    })
  })

  // Coleta referências já presentes em movimentações de caixa, guardando também o
  // SENTIDO do fluxo (in/out) de cada movimentação. Usada no passo 3 para suprimir
  // a transação de tesouraria espelho — de forma SIMÉTRICA: um espelho real de
  // parcela/liquidação/resgate sempre tem o mesmo sentido do evento; colisão de
  // referência com sentido oposto indica um lançamento legítimo e distinto, que
  // deve ser mantido (corrige a supressão assimétrica do passo 3).
  const movsExternalRefs = new Map<string, 'in' | 'out'>()
  ;(movs || []).forEach((m: any) => {
    if (!m.referencia_id) return
    const flow: 'in' | 'out' = classifyMovimentacaoCaixaAccounting(m.tipo)
    const refs = [`op-liq-${m.referencia_id}`, `redemption-${m.referencia_id}`]
    // Quitação de CCB: a movimentação espelho usa referencia_numero =
    // ccb-quit-{ccb_id} — mesma external_ref da transação de tesouraria.
    // Registrar a referência aqui faz o passo 3 suprimir o lado duplicado.
    if (m.referencia_tipo === 'ccb_quitacao') {
      refs.push(`ccb-quit-${m.referencia_id}`)
    }
    if (m.referencia_numero) {
      refs.push(`op-bol-${m.referencia_id}-${m.referencia_numero}`)
      refs.push(`ccb-bol-${m.referencia_id}-${m.referencia_numero}`)
      refs.push(String(m.referencia_numero))
    }
    refs.forEach((ref) => {
      if (!movsExternalRefs.has(ref)) movsExternalRefs.set(ref, flow)
    })
  })

  // 3. Transações do Tesoureiro
  const treasuryExternalRefs = new Set<string>()
  // Diagnóstico: external_ref de cada transação de tesouraria lançada (id tt-*).
  const txExternalRefById = new Map<string, string | null>()
  // Mapa external_ref -> { sentido, valor } das transações de tesouraria MANTIDAS
  // no livro. Usado na deduplicação simétrica com movimentacoes_caixa (passo 8):
  // uma movimentação de caixa que referencia o mesmo evento (mesma parcela,
  // liquidação ou resgate) com o mesmo sentido não pode somar duas vezes no
  // saldo da conta.
  const treasuryRefTypes = new Map<string, { type: 'in' | 'out'; value: number; date: string }>()
  ;(tt || []).forEach((tx: any) => {
    if (isTaxProvisionTransaction(tx)) return

    const txType: 'in' | 'out' = tx.type === 'out' ? 'out' : 'in'
    const ref = tx.external_ref ? String(tx.external_ref) : null
    txExternalRefById.set(`tt-${tx.id}`, ref)
    // REGRA DE RESGATE: espelhos redemption-{id} / tax-redemption-{id} só são
    // lançamento financeiro legítimo quando o resgate está LIQUIDADO
    // (status 'paid', gravado pela RPC process_redemption_payment). Resgate
    // pendente/aprovado/rejeitado/cancelado — ou órfão de resgate excluído —
    // NÃO gera fluxo nenhum no Livro Caixa, no DRE/DFC e nos saldos.
    if (ref) {
      const redRefMatch = ref.match(/^(?:redemption|tax-redemption)-(.+)$/)
      if (redRefMatch) {
        const redStatus = redemptionMap.get(redRefMatch[1])?.status
        if (redStatus !== 'paid') return
      }
    }
    if (ref) {
      const movFlow = movsExternalRefs.get(ref)
      // Espelho já lançado como movimentação de caixa, no MESMO sentido: suprime
      // a transação para não duplicar o evento no saldo. Sentido oposto não
      // suprime — é lançamento legítimo e complementar. IMPORTANTE: mesmo
      // suprimida, a referência fica registrada em treasuryRefTypes — é o passo 8
      // que a consulta para NÃO lançar também a movimentação espelho. Registrar
      // depois do return (como antes) fazia a dedup do passo 8 nunca casar.
      if (movFlow && movFlow === txType) {
        // Liquidação de recebível (op-liq-*) não tem terceira fonte no
        // consolidador (parcelas CCB têm os boletos; resgates têm red-*).
        // Registrar a referência aqui fazia o passo 8 suprimir também o
        // espelho do Livro Caixa — o evento somava ZERO vezes (aparecia na
        // lista e não entrava no total, ex.: liquidação de R$ 6.000 em
        // 12/11/2026 listada sem somar). Para op-liq, o espelho do Livro
        // Caixa é a fonte única do evento: não registra a referência, o
        // espelho conta exatamente 1 vez. Demais referências (ccb-bol/op-bol/
        // redemption) seguem com o registro para o passo 8 deduplicar.
        const isLiquidacaoRecebivel = ref.startsWith('op-liq-')
        if (!isLiquidacaoRecebivel && !treasuryRefTypes.has(ref)) {
          treasuryRefTypes.set(ref, {
            type: txType,
            value: Number(tx.amount || 0),
            date: normalizeAccountingDate(tx.date),
          })
        }
        return
      }
      if (treasuryExternalRefs.has(ref)) return
      treasuryExternalRefs.add(ref)
      if (!treasuryRefTypes.has(ref)) {
        treasuryRefTypes.set(ref, {
          type: txType,
          value: Number(tx.amount || 0),
          date: normalizeAccountingDate(tx.date),
        })
      }
    }

    const bInfo = resolveBank(tx.bank_account_id)
    // Crédito manual de tesouraria SEM conta bancária (external_ref manual-credit-…,
    // bank_account_id nulo): lançamento contábil avulso que nunca passou por conta
    // real alguma. Provado em dados (BNK): R$ 52.511,28 — "Crédito Thecpay" 49.500,
    // "Marcos Antônio" 3.000, juros 11,28 — herdados pela conta ativa e inflando
    // artificialmente o caixa dela. Fica no livro (Extrato/DRE/DFC), mas NÃO soma
    // no saldo de conta bancária alguma (unassignedNet, apenas diagnóstico).
    const manualSemConta = Boolean(ref && ref.startsWith('manual-credit-')) && !bInfo.id
    if (manualSemConta)
      unassignedNet += txType === 'in' ? Number(tx.amount || 0) : -Number(tx.amount || 0)
    if (tx.expense_id) countedExpenseMirrorIds.add(String(tx.expense_id))
    transactions.push({
      id: `tt-${tx.id}`,
      type: txType,
      category:
        tx.category ||
        (txType === 'out' ? 'Resgate de Investidor' : 'Recebimento de Parcelas - CCB'),
      // Null guard: transações de tesouraria podem ter description/categoria
      // nulas no banco — null cru no lançamento explodia qualquer
      // .toLowerCase()/.includes() de consumo no render (Extrato /admin/
      // bank-accounts, Livro Caixa) e a rota caía presa no RoleGuard.
      description: tx.description || tx.category || 'Lançamento de Tesouraria',
      value: Number(tx.amount || 0),
      date: normalizeAccountingDate(tx.date),
      is_bank_mirror: Boolean(ref && MIRROR_REF.test(ref)) || manualSemConta,
      bank_account_id: bInfo.id,
      bank_account_info: bInfo.info,
    })
  })

  // Mapa recebível -> external_refs das parcelas (boletos) pagas, nas formas
  // usadas pela tesouraria: ccb-bol-{recId}-{indice} e op-bol-{recId}-{indice},
  // onde o índice é a posição 1-based no array boletos — que pode diferir do
  // campo numero do boleto. Usado no passo 8 para casar movimentações de caixa
  // que apontam para o recebível (ou para a parcela) com as transações espelho.
  const recebivelParcelaRefs = new Map<string, Set<string>>()
  ;(recs || []).forEach((rec: any) => {
    const boletos = Array.isArray(rec.boletos) ? rec.boletos : []
    const refs = new Set<string>()
    boletos.forEach((bol: any, i: number) => {
      const bolStatus = (bol.status || '').toLowerCase()
      if (bolStatus !== 'pago' && bolStatus !== 'liquidado') return
      refs.add(`ccb-bol-${rec.id}-${i + 1}`)
      refs.add(`op-bol-${rec.id}-${i + 1}`)
    })
    if (refs.size > 0) recebivelParcelaRefs.set(rec.id, refs)
  })

  // Ponte operação ↔ recebível: movimentações de caixa de parcelas apontam para a
  // OPERAÇÃO de crédito (referencia_id = credit_operations.id), enquanto as refs
  // de tesouraria das parcelas usam o id do RECEBÍVEL (ccb-bol-{recId}-{n}).
  // recebiveis_ccb.ccb_id liga os dois mundos; sem essa ponte o casamento do
  // passo 8 nunca casa (causa do saldo ~R$ 172 mil acima na conta ativa).
  const opIdToRecIds = new Map<string, string[]>()
  ;(recs || []).forEach((rec: any) => {
    if (rec.ccb_id) {
      const key = String(rec.ccb_id)
      const list = opIdToRecIds.get(key) || []
      list.push(String(rec.id))
      opIdToRecIds.set(key, list)
    }
  })

  // 4. Boletos de CCB quitados (dedup com treasuryExternalRefs)
  ;(recs || []).forEach((rec: any) => {
    const prof = Array.isArray(rec.profiles) ? rec.profiles[0] : rec.profiles
    const tomador = prof?.pj_company_name || prof?.full_name || 'Desconhecido'

    const boletos = Array.isArray(rec.boletos) ? rec.boletos : []
    boletos.forEach((bol: any, i: number) => {
      const bolStatus = (bol.status || '').toLowerCase()
      if (bolStatus !== 'pago' && bolStatus !== 'liquidado') return

      const pDate =
        bol.data_pagamento ||
        bol.payment_date ||
        bol.data_liquidacao ||
        bol.data_vencimento ||
        bol.due_date
      if (!pDate) return

      const parcela = i + 1
      const extRef = bol.external_ref ? String(bol.external_ref) : `ccb-bol-${rec.id}-${parcela}`
      // A tesouraria pode ter registrado a mesma parcela com a forma op-bol-...
      // (Operação) — ambas apontam para o índice 1-based do array boletos.
      const altRef = `op-bol-${rec.id}-${parcela}`

      // Já lançada pela tesouraria em QUALQUER uma das formas — a parcela entra
      // uma única vez no livro.
      if (treasuryExternalRefs.has(extRef) || treasuryExternalRefs.has(altRef)) return

      const val =
        Number(bol.valor || bol.unit_value || 0) +
        Number(bol.interest_applied || 0) +
        Number(bol.penalty_applied || 0)
      if (!val) return
      treasuryExternalRefs.add(extRef)
      treasuryExternalRefs.add(altRef)
      const dataPagBoleto = normalizeAccountingDate(pDate)
      treasuryRefTypes.set(extRef, { type: 'in', value: val, date: dataPagBoleto })
      treasuryRefTypes.set(altRef, { type: 'in', value: val, date: dataPagBoleto })

      const bInfo = resolveBank(bol.bank_account_id)
      transactions.push({
        id: `ccb-bol-${rec.id}-${parcela}`,
        date: normalizeAccountingDate(pDate),
        type: 'in',
        category: 'Recebimento de Parcelas - CCB',
        description: `Recebimento Parcela ${bol.numero || bol.number || parcela} - CCB nº ${rec.ccb_id ? String(rec.ccb_id).substring(0, 8) : String(rec.id).substring(0, 8)} - Tomador: ${tomador}`,
        value: val,
        is_bank_mirror: true,
        bank_account_id: bInfo.id,
        bank_account_info: bInfo.info,
      })
    })
  })

  // 5. Despesas pagas
  ;(exps || []).forEach((exp: any) => {
    if (exp.status === 'paid') {
      // Despesa recorrente sem pagamento realizado não entra no livro caixa
      if (exp.recurrence_group_id && !exp.payment_date) return
      const sup = Array.isArray(exp.suppliers) ? exp.suppliers[0] : exp.suppliers
      const fornecedor = sup?.company_name
      const bInfo = resolveBank(exp.bank_account_id)
      // Despesa espelhada por transação de tesouraria (tt com expense_id): a
      // tesouraria já lança essa saída — não somar de novo aqui, senão a despesa
      // sai DUAS vezes do saldo global. A dedup cobre despesas COM conta e SEM
      // conta: a guarda antiga (!bInfo.id) deixava as despesas espelhadas COM
      // conta (R$ 106.363,62) entrarem 2× no global — causa do 111.219,45.
      // A despesa continua visível no livro pelo lançamento tt- correspondente.
      if (exp.id && countedExpenseMirrorIds.has(String(exp.id))) return
      transactions.push({
        id: `exp-${exp.id}`,
        date: normalizeAccountingDate(exp.payment_date || exp.due_date),
        type: 'out',
        category: fornecedor ? 'Pagamento Fornecedor' : 'Despesa',
        description: fornecedor ? `Fornecedor — ${fornecedor}` : `Despesa — ${exp.description}`,
        value: Number(exp.amount || 0),
        bank_account_id: bInfo.id,
        bank_account_info: bInfo.info,
      })
    }
  })

  // 6. Operações de Crédito pagas
  ;(ops || []).forEach((op: any) => {
    if (['pago', 'liquidado'].includes(op.status || '')) {
      const calc = Array.isArray(op.operation_calculations)
        ? op.operation_calculations[0]
        : op.operation_calculations
      const val = calc?.net_value || op.requested_value
      const bInfo = resolveBank(null)
      transactions.push({
        id: `op-out-${op.id}`,
        date: normalizeAccountingDate(op.issue_date),
        type: 'out',
        category: 'Desembolso de Crédito',
        description: `Operação de Crédito — Sacado: ${op.sacado}`,
        value: Number(val || 0),
        bank_account_id: bInfo.id,
        bank_account_info: bInfo.info,
      })
    }
  })

  // 7. Resgates pagos
  ;(reds || []).forEach((red: any) => {
    if (red.status === 'paid') {
      if (treasuryExternalRefs.has(`redemption-${red.id}`)) {
        return
      }
      const prof = Array.isArray(red.profiles) ? red.profiles[0] : red.profiles
      const investor = prof?.pj_company_name || prof?.full_name || 'Desconhecido'
      // Conta bancária REAL do débito do resgate pago: a movimentação de caixa
      // gravada pela RPC process_redemption_payment registra em qual conta o
      // PIX saiu; fallback = espelho de tesouraria redemption-{id}. Sem isso o
      // lançamento red-{id} ficava SEM conta (resolveBank(null)) e o débito do
      // resgate pago nunca chegava ao saldo da conta bancária (BNK) — a causa
      // da divergência Contabilidade/BNK × DRE/DFC.
      const movDaRed = (movs || []).find(
        (m: any) =>
          String(m.referencia_id) === String(red.id) &&
          (m.referencia_tipo || '').toLowerCase() === 'resgate_investimento',
      )
      const ttDaRed = (tt || []).find(
        (tx: any) => String(tx.external_ref || '') === `redemption-${red.id}`,
      )
      const bInfo = resolveBank(movDaRed?.bank_account_id || ttDaRed?.bank_account_id || null)
      transactions.push({
        id: `red-${red.id}`,
        date: normalizeAccountingDate(red.updated_at || red.created_at),
        type: 'out',
        category: 'Resgate de Investimento',
        description: `Resgate — Investidor: ${investor}`,
        value: Number(red.net_value || 0),
        is_bank_mirror: true,
        bank_account_id: bInfo.id,
        bank_account_info: bInfo.info,
      })
    }
  })

  // 8. Movimentações de Caixa
  const categoriaLabel: Record<string, string> = {
    liquidação_recebível: 'Liquidação de Recebível',
    liquidacao_recebivel: 'Liquidação de Recebível',
    juros_entrada: 'Juros Recebidos',
    transferencia_entre_contas: 'Transferência entre Contas',
    fornecedor: 'Pagamento Fornecedor',
    despesa: 'Despesa Operacional',
  }

  // Despesas PAGAS indexadas por fornecedor+valor: usada no passo 8 para
  // identificar a despesa correspondente a uma movimentação manual de pagamento
  // a fornecedor (referencia_tipo='fornecedor', referencia_id = id do
  // FORNECEDOR — nunca de despesa; o casamento por id não casa). Guarda TAMBÉM
  // se a despesa tem espelho de tesouraria ativo (tt.expense_id): é ele que
  // PROVA que o desembolso da despesa já está contabilizado por outra fonte —
  // sem essa prova a supressão apagava desembolsos bancários reais e distintos
  // (a despesa "paga" não representava o fluxo da conta) e inflava o caixa na
  // v0.0.1242. Chave com 2 casas para tolerar ruído de float.
  const paidExpenseBySupplierValue = new Map<
    string,
    { mirrored: boolean; paymentDate: string | null }
  >()
  ;(exps || []).forEach((exp: any) => {
    if (exp.status !== 'paid' || !exp.supplier_id) return
    paidExpenseBySupplierValue.set(
      `${String(exp.supplier_id)}|${Number(exp.amount || 0).toFixed(2)}`,
      {
        mirrored: exp.id ? countedExpenseMirrorIds.has(String(exp.id)) : false,
        paymentDate: exp.payment_date || exp.due_date || null,
      },
    )
  })

  ;(movs || []).forEach((mov: any) => {
    const catLower = (mov.categoria || '').toLowerCase()
    const refTipo = (mov.referencia_tipo || '').toLowerCase()

    // REGRA DE OURO: a deduplicação afeta SOMENTE o cálculo de saldo — a
    // LISTAGEM do Livro Caixa exibe TODOS os lançamentos. Um lançamento que
    // seria suprimido (espelho de despesa/resgate já lançado por outra fonte)
    // entra na lista com dedup_suppressed: true e é apenas ignorado no loop
    // de saldo — nunca escondido da exibição. EXCEÇÃO (pedido do usuário): o
    // espelho fornecedor+valor (abaixo) e os espelhos despesa↔tesouraria
    // (passo 5) são EXCLUÍDOS por completo da listagem — o evento aparece
    // UMA ÚNICA VEZ, na data real do pagamento.
    let dedupSuppressed = false
    const linkedExpenseId =
      movIdToExpenseId.get(mov.id) || (refTipo === 'despesa' ? mov.referencia_id : null)
    if (linkedExpenseId && expenseMap.has(linkedExpenseId)) {
      dedupSuppressed = true
    }
    if (catLower === 'fornecedor' || catLower === 'despesa') {
      // Mesma regra do DRE (use-dre.ts): só suprime o espelho do caixa se a
      // despesa oficial EXISTE em expenses — ela é quem entra pelo passo 5.
      // Vinculada a despesa APAGADA não suprime: o espelho é o único registro
      // do evento e deve contar (ex.: fornecedor de R$ 1.621 e R$ 100 de
      // 12/11 suprimidos com a despesa deletada — saída listada sem somar).
      if (
        (linkedExpenseId && expenseMap.has(linkedExpenseId)) ||
        (mov.referencia_id && expenseMap.has(mov.referencia_id))
      ) {
        dedupSuppressed = true
      }
    }

    // REGRA DE RESGATE (espelha o DFC, fonte da verdade): a movimentação de
    // caixa de um resgate NUNCA entra no Livro Caixa. O resgate PAGO é lançado
    // uma única vez pelo passo 7 (red-{id}, com a conta bancária real do PIX);
    // resgate NÃO-pago (pendente/aprovado/rejeitado/cancelado) e ÓRFÃO de
    // resgate já EXCLUÍDO da tabela investment_redemptions (referencia_id
    // aponta para registro que não existe mais) não geram lançamento nenhum —
    // nem no extrato, nem nos totais, nem nos saldos.
    if (refTipo === 'resgate_investimento' && mov.referencia_id) {
      return
    }

    let effectiveDate = mov.event_date
      ? normalizeAccountingDate(mov.event_date)
      : normalizeAccountingDate(mov.created_at)

    // Pagamento a fornecedor gravado SEM event_date (registro anterior à
    // v0.0.1250): a DATA DE EXIBIÇÃO vem da payment_date da despesa paga
    // correspondente (rede fornecedor+valor, mesma do dedup acima). SOMENTE
    // derivação de data — não altera dedup, supressão, valores nem saldos.
    if (!mov.event_date && refTipo === 'fornecedor' && mov.referencia_id) {
      const infoDespesa = paidExpenseBySupplierValue.get(
        `${String(mov.referencia_id)}|${Number(mov.valor || 0).toFixed(2)}`,
      )
      if (infoDespesa?.paymentDate) {
        effectiveDate = normalizeAccountingDate(infoDespesa.paymentDate)
      }
    }

    if (
      refTipo === 'resgate_investimento' &&
      mov.referencia_id &&
      redemptionMap.has(mov.referencia_id)
    ) {
      const red = redemptionMap.get(mov.referencia_id)!
      effectiveDate = normalizeAccountingDate(red.updated_at || red.created_at)
    }

    const type: 'in' | 'out' = classifyMovimentacaoCaixaAccounting(mov.tipo)

    // Dedup fornecedor ↔ despesa paga: movimentação manual de pagamento a
    // fornecedor (saída) cujo fornecedor+valor corresponde a uma despesa PAGA é
    // espelho do mesmo evento SOMENTE quando o desembolso da despesa já está
    // contabilizado por outra fonte ativa — o espelho de tesouraria da despesa
    // (tt.expense_id), que lança a saída na DATA REAL do pagamento. Suprimir a
    // mov sem essa prova apagava desembolsos bancários reais e distintos (a
    // despesa "paga" não representava o fluxo da conta) e inflava o caixa
    // exatamente em R$ 2.861,30. Despesa paga SEM espelho de tesouraria (paga
    // por fora / mapeamento antigo sem tt): a movimentação manual é o ÚNICO
    // registro da saída real — NÃO é suprimida. Quando suprime, é EXCLUÍDO por
    // completo do extrato (decisão do usuário): o evento aparece UMA ÚNICA VEZ,
    // na DATA REAL (espelho tt da despesa).
    if (
      refTipo === 'fornecedor' &&
      type === 'out' &&
      mov.referencia_id &&
      paidExpenseBySupplierValue.get(
        `${String(mov.referencia_id)}|${Number(mov.valor || 0).toFixed(2)}`,
      )?.mirrored
    ) {
      return
    }

    // Mesma regra para o espelho de DESPESA (referencia_tipo='despesa'): quando a
    // despesa vinculada já é contabilizada pelo lançamento de tesouraria
    // (tt.expense_id — passos 3/5), a movimentação de caixa é a SEGUNDA linha do
    // mesmo evento e some da listagem por completo (o evento aparece UMA ÚNICA
    // VEZ, pelo tt-). Caso concreto: tarifa PIX automática do resgate pago
    // aparecia 2× no extrato — "Despesa Operacional" (esta mov) + a tt da
    // despesa — mas só uma contabilizava. Despesa vinculada SEM espelho de
    // tesouraria ativo segue a regra de ouro acima (listada como
    // dedup_suppressed): é o único registro da saída.
    if (
      refTipo === 'despesa' &&
      type === 'out' &&
      mov.referencia_id &&
      countedExpenseMirrorIds.has(String(mov.referencia_id))
    ) {
      return
    }

    // Deduplicação simétrica Tesouraria ↔ Movimentações de Caixa (o espelho do
    // passo 3): se esta movimentação referencia o MESMO evento financeiro que
    // uma transação de tesouraria já lançada (mesma parcela de CCB/Operação,
    // liquidação de recebível ou resgate), com o MESMO sentido de fluxo, ela
    // NÃO pode somar de novo no saldo da conta. Formas de referência cobertas:
    // op-liq-{id}, redemption-{id}, op-bol-{id}-{n} e ccb-bol-{id}-{n} — além do
    // casamento complementar por índice de boleto + valor (parcela individual ou
    // soma das já recebidas), que cobre o desalinhamento entre o campo numero da
    // parcela e o índice 1-based usado pela tesouraria. Lançamentos de sentido
    // oposto (ex.: tarifa complementar) nunca são suprimidos.
    if (mov.referencia_id) {
      const rid = String(mov.referencia_id)
      // A movimentação pode apontar para a OPERAÇÃO de crédito (parcela_operacao)
      // em vez do recebível — resolve via ponte ccb_id (opIdToRecIds).
      const recIdsDaOperacao = opIdToRecIds.get(rid) || []
      // FONTE ÚNICA — parcela de OPERAÇÃO espelhada na tesouraria: o tt
      // op-bol-{op}-{n} correspondente é descartado no passo 3 (return do ramo
      // movFlow === txType), logo esta movimentação é a ÚNICA fonte do evento
      // no consolidador. Sem este desvio, as redes de dedup abaixo (sentido
      // exato, índice de boleto, valor+data) suprimiam também o espelho e o
      // evento somava ZERO vezes — listado sem entrar no total (ex.:
      // liquidação de R$ 6.000 em 12/11/2026 listada sem somar).
      // RESTRITO a referencia_tipo parcela_operacao: espelhos de CCB
      // (parcela/recebível/boleto) seguem nas redes normais — têm os boletos
      // como terceira fonte e NÃO podem contar 2× (o passo de boletos registra
      // op-bol-{rec}-{n} em treasuryRefTypes, então sem a guarda uma mov de CCB
      // com o id completo do recebível escaparia da dedup e duplicaria).
      // INVARIANTE PROVADO EM DADOS (baixa das ops 1234567 e 12345 prorrogadas,
      // 07–10/12/2026, BNK Digital): o mesmo recebimento é gravado em DUAS
      // tabelas — movimentacoes_caixa (referencia_tipo='parcela_operacao',
      // referencia_id=operação, referencia_numero=1..4) e treasury_transactions
      // (external_ref='op-bol-{op}-{n}', Confirmado, mesma conta). Cada par casa
      // exatamente aqui: o espelho tt é descartado no passo 3 (mesma ref em
      // movsExternalRefs, mesmo sentido) e REGISTRADO em treasuryRefTypes; com
      // ttEspelhoPresente, esta movimentação é a fonte única do evento — soma
      // 1× no saldo (conta/data explícitas) e o duplicado some do extrato por
      // completo. As refs op-bol SEM movimentação correspondente (12 linhas
      // antigas, bank_account_id vazio) não caem neste ramo — continuam contando
      // pela própria tesouraria no passo 3.
      const refEspelhoOperacao =
        refTipo === 'parcela_operacao' && mov.referencia_numero
          ? `op-bol-${rid}-${mov.referencia_numero}`
          : null
      const ttEspelhoPresente = refEspelhoOperacao
        ? treasuryRefTypes.get(refEspelhoOperacao)?.type === type
        : false
      const refsCandidatas = [`op-liq-${rid}`, `redemption-${rid}`]
      recIdsDaOperacao.forEach((recId) => {
        refsCandidatas.push(`op-liq-${recId}`, `redemption-${recId}`)
      })
      if (mov.referencia_numero) {
        refsCandidatas.push(`op-bol-${rid}-${mov.referencia_numero}`)
        refsCandidatas.push(`ccb-bol-${rid}-${mov.referencia_numero}`)
        recIdsDaOperacao.forEach((recId) => {
          refsCandidatas.push(`op-bol-${recId}-${mov.referencia_numero}`)
          refsCandidatas.push(`ccb-bol-${recId}-${mov.referencia_numero}`)
        })
      }
      const mesmoSentidoExato =
        !ttEspelhoPresente && refsCandidatas.some((ref) => treasuryRefTypes.get(ref)?.type === type)

      // Casamento complementar por índice de boleto: a movimentação referencia o
      // recebível de CCB (diretamente ou via operação) e as transações de
      // tesouraria das parcelas usam ccb-bol-{recId}-{indice}. Exige mesmo
      // sentido de fluxo e valor compatível para só suprimir o espelho real.
      let casouPorIndice = false
      if (!mesmoSentidoExato && !ttEspelhoPresente) {
        const conjuntos = [recebivelParcelaRefs.get(rid)]
        recIdsDaOperacao.forEach((recId) => conjuntos.push(recebivelParcelaRefs.get(recId)))
        const refsParcelas = conjuntos.find((s) => s && s.size > 0)
        if (refsParcelas) {
          const valoresMesmoSentido: number[] = []
          treasuryRefTypes.forEach((info, ref) => {
            if (refsParcelas.has(ref) && info.type === type) {
              valoresMesmoSentido.push(info.value)
            }
          })
          if (valoresMesmoSentido.length > 0) {
            const movVal = Number(mov.valor || 0)
            const soma = valoresMesmoSentido.reduce((a, b) => a + b, 0)
            casouPorIndice =
              valoresMesmoSentido.some((v) => Math.abs(v - movVal) < 0.015) ||
              Math.abs(soma - movVal) < 0.015
          }
        }
      }

      // Última rede de segurança: movimentações que espelham um evento (parcela
      // da operação, recebível, liquidação) casadas por valor + data + sentido
      // contra as refs de evento da tesouraria — cobre ccb_id nulo/desalinhado.
      let casouPorValorData = false
      if (!mesmoSentidoExato && !casouPorIndice && !ttEspelhoPresente) {
        const refTipoNorm = refTipo
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .trim()
        const ehEspelhoDeEvento = [
          'parcela_operacao',
          'recebivel',
          'liquidacao_recebivel',
          'parcela',
          'boleto',
        ].includes(refTipoNorm)
        if (ehEspelhoDeEvento) {
          const movVal = Number(mov.valor || 0)
          const movMs = new Date(mov.created_at).getTime()
          casouPorValorData = [...treasuryRefTypes.entries()].some(([ref, info]) => {
            if (info.type !== type || Math.abs(info.value - movVal) >= 0.015) return false
            if (
              !ref.startsWith('ccb-bol-') &&
              !ref.startsWith('op-bol-') &&
              !ref.startsWith('op-liq-')
            )
              return false
            const ms = new Date(info.date).getTime()
            return !isNaN(ms) && !isNaN(movMs) && Math.abs(ms - movMs) <= 7 * 86400000
          })
        }
      }

      if (mesmoSentidoExato || casouPorIndice || casouPorValorData) {
        // Suprimido do SALDO apenas: permanece na listagem (dedup_suppressed).
        dedupSuppressed = true
      }
    }

    // Movimentação de caixa que referencia um evento automático (parcela,
    // recebível, liquidação, resgate) é espelho contábil: entrou no livro por
    // trigger, não por fluxo bancário manual. Não soma no saldo da conta.
    const refTipoNormMirror = refTipo
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
    const ehMovEspelho =
      Boolean(mov.referencia_id) &&
      [
        'parcela_operacao',
        'recebivel',
        'liquidacao_recebivel',
        'parcela',
        'boleto',
        'resgate_investimento',
        'credit_operation',
        'ccb_quitacao',
      ].includes(refTipoNormMirror)

    const category =
      categoriaLabel[(mov.categoria || '').toLowerCase()] ||
      mov.categoria ||
      'Movimentação de Caixa'
    const bInfo = resolveBank(mov.bank_account_id)
    transactions.push({
      id: `mov-${mov.id}`,
      date: effectiveDate,
      type,
      category,
      description: mov.descricao || category,
      value: Number(mov.valor || 0),
      is_bank_mirror: ehMovEspelho,
      dedup_suppressed: dedupSuppressed,
      bank_account_id: bInfo.id,
      bank_account_info: bInfo.info,
    })
  })

  // Diagnóstico: líquido (in − out) por conta × FONTE completa do livro caixa —
  // tesouraria por tipo de referência (tt-ccb-bol, tt-manual-credit, tt-sem-ref…),
  // movimentações de caixa, boletos CCB, despesas, operações de crédito, resgates,
  // aquisições de CCB e captações. NÃO altera saldo algum: reproduz em números
  // TODA a composição do saldo de cada conta, incluindo o que a tela atribui à
  // conta ativa — a base para provar a regra que fecha o caixa real da BNK
  // Digital (R$ 10.650,77).
  const netByAccountAndRefType: Record<string, Record<string, number>> = {}
  const refTypeOf = (externalRef?: string | null) => {
    const ref = externalRef ? String(externalRef) : ''
    const m = ref.match(/^(ccb-bol|op-bol|op-liq|redemption|tax-redemption|manual-credit)-/)
    return m ? m[1] : 'sem-ref'
  }
  const sourceOf = (tx: Omit<AccountingTransaction, 'accumulated_balance'>) => {
    if (tx.id.startsWith('tt-')) return `tt-${refTypeOf(txExternalRefById.get(tx.id) || null)}`
    if (tx.id.startsWith('mov-')) return 'mov-caixa'
    if (tx.id.startsWith('ccb-bol-')) return 'boletos-ccb'
    if (tx.id.startsWith('exp-')) return 'despesas'
    if (tx.id.startsWith('op-out-')) return 'operacoes-credito'
    if (tx.id.startsWith('red-')) return 'resgates'
    if (tx.id.startsWith('acq-')) return 'aquisicoes-ccb'
    return 'captacoes'
  }

  // Ordenação cronológica crescente
  transactions.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())

  // Calcula saldos acumulados e mapa de saldo por conta bancária.
  // runningGlobal = FLUXO BANCÁRIO COMPUTÁVEL (caixa real): só lança no global o
  // que é atribuível a uma conta bancária — lançamento de tesouraria SEM conta
  // (op-bol/op-liq/manual-credit herdados) não soma, nem por conta nem no
  // global (regra de ouro provada na v0.0.1187 para os saldos por conta).
  let runningGlobal = 0
  // Saldo corrido por conta para a coluna "Saldo Acumulado" do extrato: cada
  // lançamento que soma em conta alguma carrega o saldo da SUA conta naquele
  // ponto — calculado AQUI, no mesmo loop dos saldos oficiais, garantindo que
  // a última linha do extrato de cada conta termine no total do topo.
  const runningBalancesByAccount: Record<string, number> = {}
  const runningBalances = new Map<string, number>()
  const balancesByAccount: Record<string, number> = {}
  // Líquido (in − out) dos ESPELHOS contábeis por conta — apenas diagnóstico.
  const bankMirrorNetByAccount: Record<string, number> = {}

  // Inicializa mapa de contas conhecidas
  ;(companyBanks || []).forEach((b: any) => {
    balancesByAccount[b.id] = 0
  })

  // Conta ativa = herdeira dos lançamentos sem conta bancária explícita.
  const activeAccountId =
    (companyBanks || []).find((b: any) => b.is_active)?.id ??
    (companyBanks && companyBanks.length > 0 ? companyBanks[0].id : null)

  const cutoffDate = options.asOfDate || null

  const calculatedTransactions: AccountingTransaction[] = []

  for (const t of transactions) {
    const delta = t.type === 'in' ? t.value : -t.value

    // CAIXA REAL (regra de ouro da v0.0.1187, agora também no global): só entra
    // no saldo o lançamento atribuível a uma conta bancária. Espelho contábil
    // (parcela ccb-bol/op-bol, liquidação op-liq, resgate redemption) representa
    // FLUXO BANCÁRIO REAL e soma no saldo da conta: provado em dados vivos, as
    // entradas de parcelas e as saídas de resgate passaram pela conta (a
    // supressão v0.0.1183 zerava ~R$ 172 mil de entradas reais na BNK Digital,
    // produzindo o saldo −R$ 31.991,44). Cada evento entra uma única vez porque
    // o passo 8 deduplica as movimentações de caixa que repetem o mesmo evento
    // (mesmo sentido) e o passo 4/5/7 dedup boletos, despesas e resgates contra
    // a tesouraria. Lançamento SEM conta (tesouraria op-bol/op-liq/manual-credit
    // herdados, despesa sem conta, captação, aquisição, desembolso, resgate
    // avulso) não soma em saldo algum — nem no global.
    // Lançamento SEM conta bancária explícita volta a ser CONTABILIZADO no saldo:
    // herda a CONTA ATIVA. É aqui que as ENTRADAS anteriores a janeiro/2026
    // (captações de investidores, boletos/liquidações herdados, movimentações
    // antigas de caixa) apareciam no extrato mas não somavam em saldo nenhum —
    // nem por conta, nem no global — divergindo do DRE/DFC, que somam todo o
    // fluxo. Exceção (fantasmas comprovados da migração): créditos manuais de
    // tesouraria sem conta (external_ref manual-credit-…) não somam em saldo
    // algum — permanecem apenas no livro (unassignedNet).
    const ehFantasmaSemConta =
      !t.bank_account_id &&
      t.id.startsWith('tt-') &&
      String(txExternalRefById.get(t.id) || '').startsWith('manual-credit-')
    const accId = t.bank_account_id ?? (ehFantasmaSemConta ? null : activeAccountId)
    // Lançamento suprimido pela deduplicação (dedup_suppressed) permanece na
    // listagem, mas NÃO soma em saldo algum — dedup afeta somente o saldo.
    if (accId && !t.dedup_suppressed && (!cutoffDate || t.date <= cutoffDate)) {
      runningGlobal += delta
      balancesByAccount[accId] = (balancesByAccount[accId] ?? 0) + delta
      runningBalancesByAccount[accId] = balancesByAccount[accId]
      const src = sourceOf(t)
      netByAccountAndRefType[accId] = netByAccountAndRefType[accId] || {}
      netByAccountAndRefType[accId][src] = (netByAccountAndRefType[accId][src] ?? 0) + delta
      if (t.is_bank_mirror) {
        bankMirrorNetByAccount[accId] = (bankMirrorNetByAccount[accId] ?? 0) + delta
      }
    }

    // Saldo acumulado OFICIAL desta linha (coluna do extrato): o saldo corrido
    // da conta do lançamento quando ele soma em saldo (mesma condição acima);
    // suprimido pela dedup ou fantasma sem conta fica com o saldo corrente da
    // conta (o evento não altera saldo nenhum — coerente com os totais do topo).
    const accBalance = accId ? (runningBalancesByAccount[accId] ?? 0) : 0
    if (accId) runningBalances.set(t.id, accBalance)

    calculatedTransactions.push({
      ...t,
      accumulated_balance: runningGlobal,
    })
  }

  // Se options.asOfDate foi passado, o saldo total de caixa é a soma de todas as contas da securitizadora até essa data
  const totalCashBalance = Object.entries(balancesByAccount)
    .filter(([accId]) => accId !== 'default')
    .reduce((sum, [, v]) => sum + (v || 0), 0)

  // Monta resumo das contas
  const accountSummaries: BankAccountBalanceSummary[] = (companyBanks || []).map((b: any) => ({
    id: b.id,
    bank_name: b.bank_name,
    branch: b.branch,
    account_number: b.account_number,
    is_active: Boolean(b.is_active),
    balance: balancesByAccount[b.id] ?? 0,
  }))

  // Filtro de exibição por início e fim se solicitado
  let filteredList = calculatedTransactions
  if (options.inicio || options.fim) {
    filteredList = calculatedTransactions.filter((t) => {
      if (options.inicio && t.date < options.inicio) return false
      if (options.fim && t.date > options.fim) return false
      return true
    })
  }

  return {
    transactions: filteredList.reverse(),
    balancesByAccount,
    totalCashBalance,
    accountSummaries,
    bankMirrorNetByAccount,
    netByAccountAndRefType,
    unassignedNet,
    runningBalances,
  }
}
