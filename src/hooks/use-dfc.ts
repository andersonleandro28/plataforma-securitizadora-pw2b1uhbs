import { useState, useCallback } from 'react'
import { supabase } from '@/lib/supabase/client'
import { fetchConsolidatedAccountingLedger } from '@/lib/accounting-ledger'
import {
  classifyMovimentacaoCaixaDfc,
  isTaxProvisionTransaction,
} from '@/lib/financial-classification'
import {
  getConsolidatedCaptacoes,
  normalizeDateOnly,
  type RawInvestment,
  type RawSubscription,
} from '@/lib/captacoes-service'

/**
 * Seções da Demonstração do Fluxo de Caixa (FASB Statement No. 95) - Método Direto:
 * 1. Atividades Operacionais: recebimentos de clientes (parcelas CCB, liquidação de duplicatas/crédito, juros/taxas),
 *    pagamento a fornecedores, salários, tributos e outras despesas operacionais.
 * 2. Atividades de Investimento: desembolsos líquidos de concessão de crédito / antecipação (saídas de capital para tomadores),
 *    aquisições de CCBs e resgates/aplicações financeiras da empresa.
 * 3. Atividades de Financiamento: captação de recursos com investidores (aportes via debêntures/mútuos/capital),
 *    resgates/devolução de capital pagos aos investidores e distribuições.
 */
export type DfcSecao = 'operacional' | 'investimento' | 'financiamento'

export type DfcLancamento = {
  id: string
  date: string // YYYY-MM-DD
  secao: DfcSecao
  sinal: 'entrada' | 'saida'
  categoriaOriginal: string
  categoria: string
  descricao: string
  valor: number
  origem: string
}

export type DfcSubcategoria = {
  categoria: string
  sinal: 'entrada' | 'saida'
  total: number
  lancamentos: DfcLancamento[]
}

export type DfcSecaoDados = {
  secao: DfcSecao
  titulo: string
  descricao: string
  entradas: DfcSubcategoria[]
  saidas: DfcSubcategoria[]
  totalEntradas: number
  totalSaidas: number
  liquido: number // entradas - saidas
}

export type DfcDados = {
  periodoInicio: string
  periodoFim: string
  lancamentosPeriodo: DfcLancamento[]
  operacional: DfcSecaoDados
  investimento: DfcSecaoDados
  financiamento: DfcSecaoDados
  variacaoLiquidaPeriodo: number // soma dos líquidos das 3 seções
  saldoInicialCaixa: number // saldo acumulado de caixa até dia anterior ao período
  saldoFinalCalculado: number // saldoInicialCaixa + variacaoLiquidaPeriodo
  saldoFinalLivroCaixa: number // saldo acumulado efetivo do Livro Caixa até o fim do período
  divergencia: number // saldoFinalCalculado - saldoFinalLivroCaixa
  temDivergencia: boolean
  saldoGlobalAtual: number // saldo atual de todo o livro caixa
}

/**
 * Normaliza datas para YYYY-MM-DD sem deslocamento por fuso (mesma regra do use-dre e use-accounting).
 */
function normalizeDate(value: string | null | undefined): string {
  if (!value) return new Date().toISOString().split('T')[0]
  const str = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str
  const d = new Date(str)
  if (isNaN(d.getTime())) return str.split('T')[0]
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0)
  return local.toISOString().split('T')[0]
}

/**
 * Mapeia rótulo amigável para categorias vindas do banco de dados.
 */
export function labelCategoriaDfc(categoria: string | null | undefined): string {
  if (!categoria) return 'Outros'
  const map: Record<string, string> = {
    liquidação_recebível: 'Liquidação de Recebíveis',
    liquidacao_recebivel: 'Liquidação de Recebíveis',
    juros_entrada: 'Juros Recebidos',
    fornecedor: 'Pagamento Fornecedor',
    despesa: 'Despesa Operacional',
    'resgate de investidor': 'Resgate de Investidor',
    resgate_investimento: 'Resgate de Investidor',
    'resgates e rendimentos': 'Resgate de Investidor',
    'subscrição de debênture': 'Subscrição de Debêntures',
    'desembolso de crédito': 'Desembolso de Crédito',
    'aquisição de ccb': 'Aquisição de CCB',
  }
  return map[categoria.toLowerCase()] || categoria
}

/**
 * Classificação FASB 95 (Método Direto):
 * Determina para qual das três seções a transação pertence.
 *
 * Regras:
 * 1. Financiamento:
 *    - Entradas: Aporte de investidor / Subscrição de debênture, Aporte de Capital.
 *    - Saídas: Resgate de Investidor / Resgate de Investimento / Resgates e Rendimentos.
 * 2. Investimento:
 *    - Saídas: Desembolso de crédito / Aquisição de CCB (empréstimos concedidos a tomadores e compra de carteira).
 *    - Entradas/Saídas: Aplicação financeira / Rendimento de investimentos próprios.
 * 3. Operacional:
 *    - Entradas: Recebimento de Parcelas - CCB, Recebimento de Parcelas - Operação, Liquidação de Recebível,
 *      Juros Recebidos, Receita Avulsa, Crédito em Conta, Receitas Diversas, Reembolso.
 *    - Saídas: Despesas operacionais, Fornecedores, Tecnologia, Aluguel, Impostos, Tarifas bancárias, etc.
 *    - Fallback: Operacional.
 */
export function classificarFasb95(
  categoria: string,
  tipo: 'entrada' | 'saida',
): { secao: DfcSecao; label: string } {
  const catNorm = (categoria || '').toLowerCase().trim()
  const label = labelCategoriaDfc(categoria)

  // 1. Financiamento
  if (
    catNorm.includes('subscrição de debênture') ||
    catNorm.includes('subscricao') ||
    catNorm.includes('aporte de investidor') ||
    catNorm.includes('aporte de capital') ||
    catNorm.includes('aporte')
  ) {
    return { secao: 'financiamento', label }
  }
  if (
    catNorm.includes('resgate de investidor') ||
    catNorm.includes('resgate de investimento') ||
    catNorm.includes('resgates e rendimentos') ||
    catNorm.includes('resgate')
  ) {
    return { secao: 'financiamento', label }
  }

  // 2. Investimento
  if (
    catNorm.includes('desembolso de crédito') ||
    catNorm.includes('desembolso') ||
    catNorm.includes('aquisição de ccb') ||
    catNorm.includes('aquisicao de ccb') ||
    catNorm.includes('compra de ccb')
  ) {
    return { secao: 'investimento', label }
  }

  // 3. Operacional (Recebimentos de clientes / juros / despesas normais de giro / fallback)
  return { secao: 'operacional', label }
}

export function useDfc() {
  const [dados, setDados] = useState<DfcDados | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async (inicio: string, fim: string) => {
    try {
      setLoading(true)
      setError(null)

      // Carrega todo o universo de transações históricas usando a MESMA deduplicação
      // e consistência do Livro Caixa e DRE.
      // Desta forma, podemos calcular com exatidão matemática:
      // 1. O saldo acumulado até o dia anterior a `inicio` (Saldo Inicial de Caixa)
      // 2. Todas as movimentações dentro do período `[inicio, fim]`
      // 3. O saldo acumulado até `fim` (Saldo Final do Livro Caixa)
      // 4. A conciliação direta FASB 95
      const [subsRes, invsRes, recsRes, expsRes, credRes, redsRes, movsRes, tresRes, mapRes] =
        await Promise.all([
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
              'id, amount, description, payment_date, due_date, status, suppliers(company_name), category, supplier_id, recurrence_group_id',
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
              'id, tipo, categoria, descricao, valor, user_id, created_at, event_date, referencia_id, referencia_tipo, referencia_numero',
            )
            .is('deleted_at', null),
          supabase
            .from('treasury_transactions')
            .select(
              'id, type, category, amount, description, date, external_ref, expense_id, reference_id, status',
            )
            .is('deleted_at', null)
            .or('status.eq.Confirmado,status.is.null'),
          supabase
            .from('mapeamento_movimentacoes')
            .select('movimentacao_caixa_id, origem_tabela, origem_id')
            .in('origem_tabela', ['fornecedores', 'despesas', 'investment_redemptions']),
        ])

      type ItemBruto = {
        id: string
        date: string
        sinal: 'entrada' | 'saida'
        categoriaOriginal: string
        descricao: string
        valor: number
        origem: string
      }

      const rawItems: ItemBruto[] = []

      // --- Deduplicações e Dicionários padrão DRE / Livro Caixa ---
      const expenseMap = new Map<
        string,
        { payment_date: string | null; due_date: string | null; status: string }
      >()
      ;(expsRes.data || []).forEach((e: any) => {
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
      ;(redsRes.data || []).forEach((r: any) => {
        redemptionMap.set(r.id, {
          updated_at: r.updated_at,
          created_at: r.created_at,
          status: r.status,
        })
      })

      const movIdToExpenseId = new Map<string, string>()
      const expenseIdToMovId = new Map<string, string>()
      ;(mapRes.data || []).forEach((m: any) => {
        if (m.movimentacao_caixa_id && m.origem_id) {
          if (m.origem_tabela === 'fornecedores' || m.origem_tabela === 'despesas') {
            movIdToExpenseId.set(m.movimentacao_caixa_id, m.origem_id)
            expenseIdToMovId.set(m.origem_id, m.movimentacao_caixa_id)
          }
        }
      })

      const creditOpIdsNoCaixa = new Set<string>()
      const movsExternalRefs = new Set<string>()
      const redemptionsInMovs = new Set<string>()

      ;(movsRes.data || []).forEach((mov: any) => {
        if (!mov) return
        // Normalização fail-safe: SOMENTE 'entrada' normalizado vira 'entrada'; qualquer outro vira 'saida'
        const sinal: 'entrada' | 'saida' = classifyMovimentacaoCaixaDfc(mov.tipo)
        const catLower = (mov.categoria || '').toLowerCase()
        const refTipo = (mov.referencia_tipo || '').toLowerCase()

        if (
          sinal === 'saida' &&
          (refTipo === 'recebível' || refTipo === 'recebivel') &&
          mov.referencia_id
        ) {
          creditOpIdsNoCaixa.add(mov.referencia_id)
        }

        if (mov.referencia_id) {
          movsExternalRefs.add(`op-liq-${mov.referencia_id}`)
          movsExternalRefs.add(`redemption-${mov.referencia_id}`)
          if (refTipo === 'resgate_investimento') {
            redemptionsInMovs.add(String(mov.referencia_id))
          }
          // Quitação de CCB: a movimentação espelho carrega referencia_numero
          // = ccb-quit-{ccb_id}, a mesma external_ref da transação de tesouraria.
          if (refTipo === 'ccb_quitacao') {
            movsExternalRefs.add(`ccb-quit-${mov.referencia_id}`)
          }
          if (mov.referencia_numero) {
            movsExternalRefs.add(`op-bol-${mov.referencia_id}-${mov.referencia_numero}`)
            movsExternalRefs.add(String(mov.referencia_numero))
          }
        }

        // Deduplicação exclusiva de Despesas/Fornecedores:
        // Se a movimentação do caixa estiver vinculada a uma despesa em `expenses`
        // (seja via mapeamento_movimentacoes ou refTipo 'despesa') OU for de categoria fornecedor/despesa,
        // a tabela `expenses` é a fonte exclusiva da verdade (passo 3).
        const linkedExpenseId =
          movIdToExpenseId.get(mov.id) || (refTipo === 'despesa' ? mov.referencia_id : null)
        // A fonte oficial `expenses` (passo 3) só suprime a movimentação de caixa
        // quando a despesa vinculada EXISTE na tabela — mesma regra do DRE. Quando o
        // mapeamento aponta para uma despesa que não existe mais (ou para um id de
        // fornecedor, que nunca está em expenseMap), a movimentação de caixa é o
        // único registro do pagamento e DEVE entrar no fluxo (não descartar aqui).
        if (linkedExpenseId && expenseMap.has(linkedExpenseId)) {
          return
        }

        // REGRA DE OURO FASB 95 / DFC: Transferências entre contas da própria empresa
        // são movimentações internas de caixa e NÃO constituem fluxo de caixa externo
        // (não são operacionais, de investimento nem financiamento). Logo, não entram no DFC.
        if (
          refTipo === 'transferencia_entre_contas' ||
          (mov.categoria || '').toLowerCase().includes('transferência entre contas') ||
          (mov.categoria || '').toLowerCase().includes('transferencia entre contas') ||
          Boolean(mov.transfer_pair_id)
        ) {
          return
        }

        // Se for resgate já processado via investment_redemptions (passo 7), ignora para
        // que o resgate seja processado por investment_redemptions com sua data real correta.
        if (refTipo === 'resgate_investimento' && mov.referencia_id) {
          const redId = String(mov.referencia_id)
          const redMatch = redemptionMap.get(redId)
          if (redMatch && redMatch.status === 'paid') {
            return
          }
        }

        // Determina data efetiva real da movimentação: a DATA DO EVENTO
        // (event_date, informada no registro manual) tem precedência;
        // created_at é fallback — lançamentos sem data do evento seguem iguais.
        let effectiveDate = mov.event_date
          ? normalizeDate(mov.event_date)
          : normalizeDate(mov.created_at)
        if (
          refTipo === 'resgate_investimento' &&
          mov.referencia_id &&
          redemptionMap.has(mov.referencia_id)
        ) {
          const red = redemptionMap.get(mov.referencia_id)!
          effectiveDate = normalizeDate(red.updated_at || red.created_at)
        }

        const catOriginal = mov.categoria || 'Outros'
        rawItems.push({
          id: `mov-${mov.id}`,
          date: effectiveDate,
          sinal,
          categoriaOriginal: catOriginal,
          descricao: mov.descricao || labelCategoriaDfc(catOriginal),
          valor: Number(mov.valor || 0),
          origem: 'movimentacoes_caixa',
        })
      })

      // 2. Captações de Investidores (Aportes e Subscrições - Financiamento)
      // Fonte primária: tabela `investments` (a mesma da Carteira de Investidores),
      // garantindo que NENHUM aporte resgatado (como Helton Cordeiro ou Amilton Cardozo)
      // desapareça por não ter registro em debenture_subscriptions.
      // Deduplicação unificada via utilitário getConsolidatedCaptacoes.
      const rawInvs = (invsRes.data || []) as RawInvestment[]
      const rawSubs = (subsRes.data || []) as RawSubscription[]
      const captacoes = getConsolidatedCaptacoes(rawInvs, rawSubs)

      captacoes.forEach((cap) => {
        rawItems.push({
          id: cap.id,
          date: cap.date,
          sinal: 'entrada',
          categoriaOriginal: 'Aporte de Investidor',
          descricao: `Aporte — ${cap.investorName}`,
          valor: cap.valor,
          origem: cap.source,
        })
      })

      // 3. Despesas pagas (expenses) - Fonte exclusiva da verdade para despesas
      const expenseIdsInCaixa = new Set<string>()
      ;(expsRes.data || []).forEach((exp: any) => {
        if (!exp || exp.status !== 'paid') return
        // Filtro estrito: se for despesa recorrente sem pagamento realizado, não impacta o fluxo de caixa
        if (exp.recurrence_group_id && !exp.payment_date) return
        expenseIdsInCaixa.add(exp.id)
        const sup = Array.isArray(exp.suppliers) ? exp.suppliers[0] : exp.suppliers
        const fornecedor = sup?.company_name
        const cat = fornecedor
          ? `Pagamento Fornecedor — ${fornecedor}`
          : labelCategoriaDfc(exp.category) || 'Despesa Operacional'
        const dataEfetiva = normalizeDate(exp.payment_date || exp.due_date)
        rawItems.push({
          id: `exp-${exp.id}`,
          date: dataEfetiva,
          sinal: 'saida',
          categoriaOriginal: cat,
          descricao:
            exp.description || (fornecedor ? `Fornecedor — ${fornecedor}` : 'Despesa operacional'),
          valor: Number(exp.amount || 0),
          origem: 'expenses',
        })
      })

      // 4. Operações de Crédito (desembolso concedido ao tomador - Investimento)
      ;(credRes.data || []).forEach((op) => {
        if (!op) return
        const st = (op.status || '').toLowerCase()
        if (st !== 'liquidado' && st !== 'pago') return
        if (creditOpIdsNoCaixa.has(op.id)) return

        const calc = Array.isArray(op.operation_calculations)
          ? op.operation_calculations[0]
          : op.operation_calculations
        const valor = Number(calc?.net_value ?? op.requested_value ?? 0)
        if (!valor) return

        rawItems.push({
          id: `cre-${op.id}`,
          date: normalizeDate(op.issue_date),
          sinal: 'saida',
          categoriaOriginal: 'Desembolso de Crédito',
          descricao: `Desembolso de Crédito — ${op.sacado || 'Sacado'}`,
          valor,
          origem: 'credit_operations',
        })
      })

      // 5. Transações de Tesouraria (treasury_transactions) - Prioritária
      const treasuryExternalRefs = new Set<string>()
      ;(tresRes.data || []).forEach((t) => {
        if (!t) return
        const sinal: 'entrada' | 'saida' = t.type === 'out' ? 'saida' : 'entrada'

        // Exclui provisões de IRRF retido sobre resgate: são lançamentos contábeis de
        // imposto a recolher, e NÃO saídas reais de caixa. O imposto só sai do caixa
        // quando a DARF for efetivamente paga (via tabela `expenses`, categoria 'Imposto').
        if (isTaxProvisionTransaction(t)) return

        // Deduplicação: se a saída já foi computada via expenses, ignora
        if (sinal === 'saida' && t.expense_id && expenseIdsInCaixa.has(t.expense_id)) return

        const extRef = t.external_ref ? String(t.external_ref) : null
        if (extRef && movsExternalRefs.has(extRef)) return
        if (extRef && treasuryExternalRefs.has(extRef)) return
        if (extRef) treasuryExternalRefs.add(extRef)

        const catOriginal =
          t.category || (sinal === 'entrada' ? 'Recebimento de Parcelas - CCB' : 'Tesouraria')
        rawItems.push({
          id: `tre-${t.id}`,
          date: normalizeDate(t.date),
          sinal,
          categoriaOriginal: catOriginal,
          descricao: t.description || catOriginal,
          valor: Number(t.amount || 0),
          origem: 'treasury_transactions',
        })
      })

      // 6. Recebíveis CCB (boletos pagos via JSONB de recebiveis_ccb) - Fallback
      ;(recsRes.data || []).forEach((rec: any) => {
        if (!rec) return
        const prof = Array.isArray(rec.profiles) ? rec.profiles[0] : rec.profiles
        const tomador = prof?.pj_company_name || prof?.full_name || 'Desconhecido'

        const boletos = Array.isArray(rec.boletos) ? rec.boletos : []
        boletos.forEach((bol: any, i: number) => {
          if (!bol) return
          const bolStatus = (bol.status || '').toLowerCase()
          if (bolStatus !== 'pago' && bolStatus !== 'liquidado') return

          const dataPgto =
            bol.data_pagamento ||
            bol.payment_date ||
            bol.data_liquidacao ||
            bol.data_vencimento ||
            bol.due_date
          if (!dataPgto) return

          const parcela = i + 1
          const extRef = bol.external_ref
            ? String(bol.external_ref)
            : `ccb-bol-${rec.id}-${parcela}`

          if (treasuryExternalRefs.has(extRef)) return
          treasuryExternalRefs.add(extRef)

          const valor =
            Number(bol.valor || bol.unit_value || 0) +
            Number(bol.interest_applied || 0) +
            Number(bol.penalty_applied || 0)
          if (!valor) return

          rawItems.push({
            id: `ccb-${rec.id}-${parcela}`,
            date: normalizeDate(dataPgto),
            sinal: 'entrada',
            categoriaOriginal: 'Recebimento de Parcelas - CCB',
            descricao: `Recebível liquidado — Boleto ${bol.numero || bol.number || parcela} - Tomador: ${tomador}`,
            valor,
            origem: 'recebiveis_ccb',
          })
        })
      })

      // 6.1 Aquisições de CCB (desembolso/saída - Atividades de Investimento FASB 95)
      // Mesma fonte e valor do Livro Caixa (acq-{id}) e do DRE para garantir conciliação
      ;(recsRes.data || []).forEach((rec: any) => {
        if (!rec) return
        const valAcq = Number(rec.acquisition_value || 0)
        if (valAcq <= 0) return

        const prof = Array.isArray(rec.profiles) ? rec.profiles[0] : rec.profiles
        const tomador = prof?.pj_company_name || prof?.full_name || 'Desconhecido'

        rawItems.push({
          id: `acq-${rec.id}`,
          date: normalizeDate(rec.created_at),
          sinal: 'saida',
          categoriaOriginal: 'Aquisição de CCB',
          descricao: `Aquisição de CCB — ${tomador} — R$ ${valAcq.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          valor: valAcq,
          origem: 'recebiveis_ccb',
        })
      })

      // 7. Resgates de Investidores via tabela investment_redemptions (Financiamento - Saída)
      ;(redsRes.data || []).forEach((red: any) => {
        if (!red) return
        if (red.status === 'paid') {
          if (treasuryExternalRefs.has(`redemption-${red.id}`)) {
            return
          }
          const prof = Array.isArray(red.profiles) ? red.profiles[0] : red.profiles
          const investor = prof?.pj_company_name || prof?.full_name || 'Desconhecido'
          rawItems.push({
            id: `red-${red.id}`,
            date: normalizeDate(red.updated_at || red.created_at),
            sinal: 'saida',
            categoriaOriginal: 'Resgate de Investidor',
            descricao: `Resgate — Investidor: ${investor}`,
            valor: Number(red.net_value || 0),
            origem: 'investment_redemptions',
          })
        }
      })

      // Ordena cronologicamente todos os itens para cálculo de saldo acumulado de caixa
      rawItems.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())

      // Converte itens e classifica FASB 95
      const allClassified: DfcLancamento[] = rawItems.map((item) => {
        const { secao, label } = classificarFasb95(item.categoriaOriginal, item.sinal)
        return {
          id: item.id,
          date: item.date,
          secao,
          sinal: item.sinal,
          categoriaOriginal: item.categoriaOriginal,
          categoria: label,
          descricao: item.descricao,
          valor: item.valor,
          origem: item.origem,
        }
      })

      // Saldos de caixa vêm do MOTOR CONTÁBIL ÚNICO (mesma fonte de Contabilidade e
      // Contas Bancárias): saldo inicial = até o dia anterior ao início; saldo final =
      // até o fim do período; saldo global = atual. Não há mais soma própria aqui.
      const pad2 = (n: number) => String(n).padStart(2, '0')
      const diaAnterior = new Date(inicio + 'T12:00:00')
      diaAnterior.setDate(diaAnterior.getDate() - 1)
      const asOfInicioAnterior = `${diaAnterior.getFullYear()}-${pad2(diaAnterior.getMonth() + 1)}-${pad2(diaAnterior.getDate())}`
      const [ledgerInicial, ledgerFinal, ledgerGlobal] = await Promise.all([
        fetchConsolidatedAccountingLedger({ asOfDate: asOfInicioAnterior }),
        fetchConsolidatedAccountingLedger({ asOfDate: fim }),
        fetchConsolidatedAccountingLedger(),
      ])
      const saldoInicialCaixa = ledgerInicial.totalCashBalance
      const saldoFinalLivroCaixa = ledgerFinal.totalCashBalance
      const saldoAcumulado = ledgerGlobal.totalCashBalance

      // Filtra os lançamentos ESTRITAMENTE do período selecionado: nenhum lançamento fora do período vaza
      const lancamentosPeriodo = allClassified.filter((l) => l.date >= inicio && l.date <= fim)

      // Monta as 3 seções do FASB 95
      const montarSecao = (secao: DfcSecao, titulo: string, descricao: string): DfcSecaoDados => {
        const items = lancamentosPeriodo.filter((l) => l.secao === secao)

        const agrupar = (sinal: 'entrada' | 'saida') => {
          const map = new Map<string, DfcSubcategoria>()
          items
            .filter((l) => l.sinal === sinal)
            .forEach((l) => {
              const existing = map.get(l.categoria)
              if (existing) {
                existing.total += l.valor
                existing.lancamentos.push(l)
              } else {
                map.set(l.categoria, {
                  categoria: l.categoria,
                  sinal,
                  total: l.valor,
                  lancamentos: [l],
                })
              }
            })
          return Array.from(map.values()).sort((a, b) => b.total - a.total)
        }

        const entradas = agrupar('entrada')
        const saidas = agrupar('saida')
        const totalEntradas = entradas.reduce((s, c) => s + c.total, 0)
        const totalSaidas = saidas.reduce((s, c) => s + c.total, 0)

        return {
          secao,
          titulo,
          descricao,
          entradas,
          saidas,
          totalEntradas,
          totalSaidas,
          liquido: totalEntradas - totalSaidas,
        }
      }

      const operacional = montarSecao(
        'operacional',
        'Atividades Operacionais',
        'Recebimentos de clientes e parcelas de CCB, liquidações, juros e pagamentos operacionais/fornecedores.',
      )

      const investimento = montarSecao(
        'investimento',
        'Atividades de Investimento',
        'Desembolsos de crédito concedidos aos tomadores e compras de carteiras/CCBs.',
      )

      const financiamento = montarSecao(
        'financiamento',
        'Atividades de Financiamento',
        'Aportes de investidores (captação via debêntures/mútuos) e resgates pagos aos investidores.',
      )

      const variacaoLiquidaPeriodo =
        operacional.liquido + investimento.liquido + financiamento.liquido

      const saldoFinalCalculado = saldoInicialCaixa + variacaoLiquidaPeriodo
      const divergencia = Math.abs(saldoFinalCalculado - saldoFinalLivroCaixa)
      const temDivergencia = divergencia > 0.01 // tolerância de centavos

      setDados({
        periodoInicio: inicio,
        periodoFim: fim,
        lancamentosPeriodo: lancamentosPeriodo.sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
        ),
        operacional,
        investimento,
        financiamento,
        variacaoLiquidaPeriodo,
        saldoInicialCaixa,
        saldoFinalCalculado,
        saldoFinalLivroCaixa,
        divergencia: saldoFinalCalculado - saldoFinalLivroCaixa,
        temDivergencia,
        saldoGlobalAtual: saldoAcumulado,
      })
    } catch (err: any) {
      console.error(err)
      setError(err.message || 'Erro ao consolidar dados do DFC.')
    } finally {
      setLoading(false)
    }
  }, [])

  return { dados, loading, error, refetch: fetchData }
}
