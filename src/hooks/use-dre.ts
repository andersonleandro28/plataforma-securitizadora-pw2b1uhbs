import { useState, useCallback } from 'react'
import { supabase } from '@/lib/supabase/client'
import {
  classifyMovimentacaoCaixaDre,
  isTaxProvisionTransaction,
} from '@/lib/financial-classification'
import {
  getConsolidatedCaptacoes,
  normalizeDateOnly,
  type RawInvestment,
  type RawSubscription,
} from '@/lib/captacoes-service'

export type DreTipo = 'receita' | 'despesa'

export type DreLancamento = {
  id: string
  date: string // YYYY-MM-DD
  tipo: DreTipo
  categoriaOriginal: string
  categoria: string // rótulo exibido
  descricao: string
  valor: number
  origem: string // tabela/origem do dado
}

export type DreCategoria = {
  categoria: string
  tipo: DreTipo
  total: number
  lancamentos: DreLancamento[]
}

export type DreDados = {
  lancamentos: DreLancamento[]
  receitasPorCategoria: DreCategoria[]
  despesasPorCategoria: DreCategoria[]
  totalReceitas: number
  totalDespesas: number
  resultado: number
}

/**
 * Normaliza datas para YYYY-MM-DD evitando deslocamento de fuso (mesma
 * abordagem adotada em use-accounting.ts).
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

/** Traduz categorias brutas de `movimentacoes_caixa` para rótulos legíveis. */
const CATEGORIA_LABEL: Record<string, string> = {
  liquidação_recebível: 'Liquidação de Recebíveis',
  liquidacao_recebivel: 'Liquidação de Recebíveis',
  juros_entrada: 'Juros Recebidos',
  fornecedor: 'Pagamento Fornecedor',
  despesa: 'Despesa Operacional',
  'resgate de investidor': 'Resgate de Investidor',
  resgate_investimento: 'Resgate de Investidor',
  'resgates e rendimentos': 'Resgate de Investidor',
  'subscrição de debênture': 'Subscrição de Debêntures',
  subscricao_debenture: 'Subscrição de Debêntures',
  'desembolso de crédito': 'Desembolso de Crédito',
  desembolso_credito: 'Desembolso de Crédito',
  'aquisição de ccb': 'Aquisição de CCB',
  aquisicao_ccb: 'Aquisição de CCB',
  'compra de ccb': 'Aquisição de CCB',
  'recebimento de parcelas - ccb': 'Recebimento de Parcelas - CCB',
}

function labelCategoria(categoria: string | null | undefined): string {
  if (!categoria) return 'Outros'
  return CATEGORIA_LABEL[categoria.toLowerCase()] || categoria
}

/**
 * Hook que consolida os dados da DRE (Demonstração do Resultado do Exercício).
 * Busca receitas e despesas do Livro Caixa (movimentacoes_caixa), aportes de
 * investidores (debenture_subscriptions), despesas operacionais (expenses),
 * transações de tesouraria (treasury_transactions — ex.: recebimento de
 * parcelas de CCB) e desembolsos de crédito (credit_operations), com sua
 * própria lógica de agrupamento e totais.
 */
export function useDre() {
  const [dados, setDados] = useState<DreDados | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async (inicio: string, fim: string) => {
    try {
      setLoading(true)
      setError(null)

      const inicioTs = `${inicio}T00:00:00`
      const fimTs = `${fim}T23:59:59`

      // Busca todas as despesas pagas (e mapeamentos) para ter a data real de pagamento/vencimento
      // e evitar que despesas de outros meses criadas no caixa caiam no período errado.
      const [
        movsRes,
        subsRes,
        invsRes,
        expsRes,
        tresRes,
        credRes,
        ccbRes,
        mapRes,
        allPaidExpsRes,
        allRedemptionsRes,
      ] = await Promise.all([
        supabase
          .from('movimentacoes_caixa')
          .select(
            'id, tipo, categoria, descricao, valor, created_at, event_date, referencia_tipo, referencia_id, referencia_numero',
          )
          .is('deleted_at', null),
        supabase
          .from('debenture_subscriptions')
          .select(
            'id, investor_name, document_number, total_amount, unit_price, quantity, subscription_date, created_at, status, deleted_at, investment_id, investments(quotas, redeemed_quotas, unit_price, transfer_value, transfer_date, status)',
          )
          .is('deleted_at', null),
        supabase
          .from('investments')
          .select(
            'id, user_id, quotas, redeemed_quotas, unit_price, total_value, transfer_value, transfer_date, status, created_at, profiles!investments_user_id_fkey(id, full_name, document_number, pj_company_name), debenture_subscriptions(id, total_amount, subscription_date, status)',
          ),
        supabase
          .from('expenses')
          .select(
            'id, amount, description, payment_date, due_date, status, category, recurrence_group_id, supplier_id, suppliers(company_name)',
          )
          .or(
            `and(payment_date.gte.${inicio},payment_date.lte.${fim}),and(payment_date.is.null,and(due_date.gte.${inicio},due_date.lte.${fim}))`,
          ),
        supabase
          .from('treasury_transactions')
          .select(
            'id, type, category, amount, description, date, external_ref, expense_id, reference_id, status',
          )
          .is('deleted_at', null)
          .or('status.eq.Confirmado,status.is.null')
          .gte('date', inicio)
          .lte('date', fim),
        supabase
          .from('credit_operations')
          .select(
            'id, status, issue_date, sacado, requested_value, face_value, operation_calculations(net_value)',
          )
          .gte('issue_date', inicio)
          .lte('issue_date', fim),
        // 6. Recebíveis CCB (aquisições de CCB e boletos pagos via JSONB).
        // Traz as aquisições de CCB (desembolso/saída) e boletos pagos como fallback
        // caso não sincronizados na tesouraria.
        supabase
          .from('recebiveis_ccb')
          .select(
            'id, ccb_id, acquisition_value, created_at, boletos, status, tomador_id, profiles!recebiveis_ccb_tomador_id_fkey(full_name, pj_company_name)',
          ),
        // Mapeamentos de movimentações para correlacionar despesas/fornecedores entre tabelas
        supabase
          .from('mapeamento_movimentacoes')
          .select('movimentacao_caixa_id, origem_tabela, origem_id')
          .in('origem_tabela', ['fornecedores', 'despesas', 'investment_redemptions']),
        // Catálogo global de despesas para consultar data efetiva de pagamento/vencimento
        supabase
          .from('expenses')
          .select('id, payment_date, due_date, status, supplier_id, amount, created_at'),
        // Catálogo de resgates para consultar data efetiva do resgate
        supabase.from('investment_redemptions').select('id, updated_at, created_at, status'),
      ])

      const lancamentos: DreLancamento[] = []

      // Dicionário de todas as despesas (para saber a data efetiva de competência/pagamento)
      const expenseMap = new Map<
        string,
        { payment_date: string | null; due_date: string | null; status: string }
      >()
      ;(allPaidExpsRes.data || []).forEach((e: any) => {
        expenseMap.set(e.id, {
          payment_date: e.payment_date,
          due_date: e.due_date,
          status: e.status,
        })
      })

      // Dicionário de resgates para saber data efetiva
      const redemptionMap = new Map<
        string,
        { updated_at: string; created_at: string; status: string }
      >()
      ;(allRedemptionsRes.data || []).forEach((r: any) => {
        redemptionMap.set(r.id, {
          updated_at: r.updated_at,
          created_at: r.created_at,
          status: r.status,
        })
      })

      // Mapeamento de movimentacoes_caixa para despesas oficiais (expenses) e resgates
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

      // Rede fornecedor+valor das despesas PAGAS (mesma rede de dedup
      // fornecedor+valor do ledger, passo 8): usada APENAS para derivar a DATA
      // DE EXIBIÇÃO de movimentações de caixa de pagamento a fornecedor gravadas
      // sem event_date (formulário anterior à v0.0.1250). Desempate pela despesa
      // criada por último — pagamentos antigos registrados hoje têm created_at
      // de hoje e são a origem da movimentação. NÃO altera dedup, supressão,
      // valores nem classificação.
      const paidExpenseDateBySupplierValue = new Map<
        string,
        { paymentDate: string | null; createdAt: string }
      >()
      ;(allPaidExpsRes.data || []).forEach((e: any) => {
        if (e.status !== 'paid' || !e.supplier_id) return
        const key = `${String(e.supplier_id)}|${Number(e.amount || 0).toFixed(2)}`
        const prev = paidExpenseDateBySupplierValue.get(key)
        if (!prev || String(e.created_at || '') > prev.createdAt) {
          paidExpenseDateBySupplierValue.set(key, {
            paymentDate: e.payment_date || e.due_date || null,
            createdAt: String(e.created_at || ''),
          })
        }
      })

      // 1. Movimentações de Caixa (Livro Caixa)
      // DEDUPLICAÇÃO DE FORNECEDORES E DESPESAS:
      // Se um pagamento de fornecedor ou despesa já consta no Livro Caixa E também
      // na tabela de despesas pagas (expenses), a tabela `expenses` é a fonte oficial.
      // Para as movimentações vinculadas a despesas:
      //  - Se a despesa for paga ('paid'), sua data real é payment_date (ou due_date).
      //    Se essa data real NÃO estiver no período [inicio, fim], a despesa NÃO pertence ao mês atual!
      //  - Se estiver no período atual, ela será computada pela fonte oficial `expenses` (passo 3).
      //  - Em AMBOS os casos, suprimimos a movimentação duplicada do caixa para que ela NUNCA
      //    vaze para outro mês por causa do `created_at`.
      const creditOpIdsNoCaixa = new Set<string>()
      const movsExternalRefs = new Set<string>()
      const movsExpenseIdsLinked = new Set<string>()

      ;(movsRes.data || []).forEach((mov: any) => {
        const tipo: DreTipo = classifyMovimentacaoCaixaDre(mov.tipo)
        const catOriginal = mov.categoria || 'Outros'
        const refTipo = (mov.referencia_tipo || '').toLowerCase()

        if (
          tipo === 'despesa' &&
          (refTipo === 'recebível' || refTipo === 'recebivel') &&
          mov.referencia_id
        ) {
          creditOpIdsNoCaixa.add(mov.referencia_id)
        }
        if (mov.referencia_id) {
          movsExternalRefs.add(`op-liq-${mov.referencia_id}`)
          movsExternalRefs.add(`redemption-${mov.referencia_id}`)
          // Quitação de CCB: a movimentação espelho carrega referencia_numero
          // = ccb-quit-{ccb_id}, a mesma external_ref da transação de tesouraria.
          if ((mov.referencia_tipo || '').toLowerCase() === 'ccb_quitacao') {
            movsExternalRefs.add(`ccb-quit-${mov.referencia_id}`)
          }
          if (mov.referencia_numero) {
            movsExternalRefs.add(`op-bol-${mov.referencia_id}-${mov.referencia_numero}`)
            movsExternalRefs.add(String(mov.referencia_numero))
          }
        }

        // Se esta movimentação de caixa está vinculada a uma despesa (via mapeamento_movimentacoes ou referencia_id)
        const linkedExpenseId =
          movIdToExpenseId.get(mov.id) || (refTipo === 'despesa' ? mov.referencia_id : null)
        if (linkedExpenseId) {
          movsExpenseIdsLinked.add(linkedExpenseId)
        }

        // Se está vinculada a uma despesa em `expenses`:
        // A fonte oficial `expenses` já é lida no passo 3 com a data correta (payment_date / due_date).
        // Logo, suprimimos da fonte de movimentações de caixa para evitar duplicação ou vazamento de data.
        if (linkedExpenseId && expenseMap.has(linkedExpenseId)) {
          return
        }

        // REGRA DE OURO: Transferências entre contas bancárias da empresa NÃO impactam o resultado (DRE).
        // Não constituem receita (mesmo com tipo 'entrada' no destino) nem despesa (saída na origem).
        if (
          refTipo === 'transferencia_entre_contas' ||
          (mov.categoria || '').toLowerCase().includes('transferência entre contas') ||
          (mov.categoria || '').toLowerCase().includes('transferencia entre contas') ||
          Boolean(mov.transfer_pair_id)
        ) {
          return
        }

        // Determina a data efetiva de competência/realização da movimentação:
        // a DATA DO EVENTO (event_date, informada no registro manual) tem
        // precedência; created_at é fallback — lançamentos sem data do evento
        // continuam exatamente como estavam.
        let effectiveDate = mov.event_date
          ? normalizeDate(mov.event_date)
          : normalizeDate(mov.created_at)

        // Pagamento a fornecedor gravado SEM event_date (registro anterior à
        // v0.0.1250): a data de exibição vem da payment_date da despesa paga
        // correspondente (rede fornecedor+valor). Aplica-se SOMENTE quando não
        // há event_date — a data informada pelo usuário nunca é sobrescrita.
        if (!mov.event_date && refTipo === 'fornecedor' && mov.referencia_id) {
          const infoDespesa = paidExpenseDateBySupplierValue.get(
            `${String(mov.referencia_id)}|${Number(mov.valor || 0).toFixed(2)}`,
          )
          if (infoDespesa?.paymentDate) {
            effectiveDate = normalizeDate(infoDespesa.paymentDate)
          }
        }

        // Se for resgate de investimento, verifica a data de liquidação em investment_redemptions
        if (
          refTipo === 'resgate_investimento' &&
          mov.referencia_id &&
          redemptionMap.has(mov.referencia_id)
        ) {
          const red = redemptionMap.get(mov.referencia_id)!
          effectiveDate = normalizeDate(red.updated_at || red.created_at)
        }

        // Aplica o filtro estrito do período [inicio, fim] sobre a data efetiva
        if (effectiveDate < inicio || effectiveDate > fim) {
          return
        }

        lancamentos.push({
          id: `mov-${mov.id}`,
          date: effectiveDate,
          tipo,
          categoriaOriginal: catOriginal,
          categoria: labelCategoria(catOriginal),
          descricao: mov.descricao || labelCategoria(catOriginal),
          valor: Number(mov.valor || 0),
          origem: 'movimentacoes_caixa',
        })
      })

      // 2. Captações de Investidores (Aportes e Subscrições)
      // Fonte primária: tabela `investments` (a mesma da Carteira de Investidores),
      // garantindo que NENHUM aporte resgatado (como Helton Cordeiro ou Amilton Cardozo)
      // desapareça por não ter registro em debenture_subscriptions.
      // Deduplicação unificada via utilitário getConsolidatedCaptacoes.
      const rawInvs = (invsRes.data || []) as RawInvestment[]
      const rawSubs = (subsRes.data || []) as RawSubscription[]
      const captacoes = getConsolidatedCaptacoes(rawInvs, rawSubs)

      captacoes.forEach((cap) => {
        // Filtro estrito do período
        if (cap.date < inicio || cap.date > fim) return

        lancamentos.push({
          id: cap.id,
          date: cap.date,
          tipo: 'receita',
          categoriaOriginal: 'aporte_investidor',
          categoria: 'Aporte de Investidor',
          descricao: `Aporte — ${cap.investorName}`,
          valor: cap.valor,
          origem: cap.source,
        })
      })

      // 3. Despesas operacionais (expenses) pagas no período.
      // Considera despesas com status "paid" (pagas); usa payment_date quando
      // houver, senão due_date. Despesas recorrentes futuras sem pagamento não são computadas.
      const expenseIdsInDre = new Set<string>()
      ;(expsRes.data || []).forEach((exp) => {
        if (exp.status !== 'paid') return
        // Filtro estrito: se for recorrente e não possuir payment_date com vencimento futuro, não computa
        if (exp.recurrence_group_id && !exp.payment_date) return
        expenseIdsInDre.add(exp.id)
        const sup = Array.isArray(exp.suppliers) ? exp.suppliers[0] : exp.suppliers
        const fornecedor = sup?.company_name
        const dataLanc = normalizeDate(exp.payment_date || exp.due_date)
        lancamentos.push({
          id: `exp-${exp.id}`,
          date: dataLanc,
          tipo: 'despesa',
          categoriaOriginal: exp.category || 'despesa',
          categoria: fornecedor
            ? `Pagamento Fornecedor — ${fornecedor}`
            : labelCategoria(exp.category) || 'Despesa Operacional',
          descricao:
            exp.description || (fornecedor ? `Fornecedor — ${fornecedor}` : 'Despesa operacional'),
          valor: Number(exp.amount || 0),
          origem: 'expenses',
        })
      })

      // 5. Operações de Crédito (credit_operations).
      // Operações liquidadas ou pagas geram um desembolso (saída do dinheiro
      // emprestado ao cliente). Considera os status 'liquidado' e 'pago'.
      // Usa issue_date como data e net_value (via operation_calculations)
      // como valor. Deduplica contra lançamentos já existentes no caixa
      // vinculados via referencia_tipo = 'recebível'.
      ;(credRes.data || []).forEach((op) => {
        const st = (op.status || '').toLowerCase()
        if (st !== 'liquidado' && st !== 'pago') return
        // Deduplicação: desembolso já refletido no Livro Caixa.
        if (creditOpIdsNoCaixa.has(op.id)) return

        const calc = Array.isArray(op.operation_calculations)
          ? op.operation_calculations[0]
          : op.operation_calculations
        const valor = Number(calc?.net_value || op.requested_value || 0)
        if (!valor) return

        lancamentos.push({
          id: `cre-${op.id}`,
          date: normalizeDate(op.issue_date),
          tipo: 'despesa',
          categoriaOriginal: 'desembolso_credito',
          categoria: 'Desembolso de Crédito',
          descricao: `Desembolso de Crédito — ${op.sacado || 'Sacado'}`,
          valor,
          origem: 'credit_operations',
        })
      })

      // 4. Transações de Tesouraria (treasury_transactions).
      // Entradas (type='in') entram como receita (ex.: recebimento de parcelas
      // de CCB). Saídas (type='out') entram como despesa, mas são deduplicadas
      // contra o expenses quando vinculadas via expense_id, para evitar dupla
      // contagem.
      // Também deduplica contra lançamentos de caixa já existentes usando movsExternalRefs
      // (ex.: op-liq-{id} ou op-bol-{id}-{numero}).
      // Coleta os `external_ref` já processados para deduplicar contra os
      // boletos pagos do `recebiveis_ccb` (fonte 6) — o trigger que popula a
      // tesouraria usa o formato `ccb-bol-{recebivel_id}-{parcela}`.
      const treasuryExternalRefs = new Set<string>()
      ;(tresRes.data || []).forEach((t) => {
        // Exclui provisões de IRRF retido sobre resgates de investidores:
        // São provisões de passivo (imposto a recolher), e não despesas da empresa.
        // O recolhimento de DARF entra oficialmente via `expenses` (categoria 'Imposto').
        if (isTaxProvisionTransaction(t)) return

        const tipo: DreTipo = t.type === 'out' ? 'despesa' : 'receita'
        // Deduplicação: se a saída já está refletida em expenses, ignora.
        if (tipo === 'despesa' && t.expense_id && expenseIdsInDre.has(t.expense_id)) return

        const extRef = t.external_ref ? String(t.external_ref) : null
        // Deduplicação: se o evento já foi lançado em movimentacoes_caixa, ignora.
        if (extRef && movsExternalRefs.has(extRef)) return

        if (extRef) treasuryExternalRefs.add(extRef)

        const catOriginal =
          t.category || (tipo === 'receita' ? 'Recebimento de Parcelas - CCB' : 'Tesouraria')
        lancamentos.push({
          id: `tre-${t.id}`,
          date: normalizeDate(t.date),
          tipo,
          categoriaOriginal: catOriginal,
          categoria: catOriginal,
          descricao: t.description || catOriginal,
          valor: Number(t.amount || 0),
          origem: 'treasury_transactions',
        })
      })

      // 6. Recebíveis CCB (boletos pagos via JSONB).
      // Alguns boletos pagos no JSONB `recebiveis_ccb.boletos` não foram
      // sincronizados para `treasury_transactions` (o trigger falhou para eles),
      // mas precisam constar no DRE. Itera sobre os boletos de cada CCB, filtra
      // os pagos cuja data de pagamento cai no período e os converte em
      // entradas `type: 'in'`. Pula qualquer boleto já processado pela
      // tesouraria (mesmo `external_ref`).
      ;(ccbRes.data || []).forEach((rec: any) => {
        const prof = Array.isArray(rec.profiles) ? rec.profiles[0] : rec.profiles
        const tomador = prof?.pj_company_name || prof?.full_name || 'Desconhecido'

        const boletos = Array.isArray(rec.boletos) ? rec.boletos : []
        boletos.forEach((bol: any, i: number) => {
          const bolStatus = (bol.status || '').toLowerCase()
          if (bolStatus !== 'pago' && bolStatus !== 'liquidado') return

          const dataPgto =
            bol.data_pagamento ||
            bol.payment_date ||
            bol.data_liquidacao ||
            bol.data_vencimento ||
            bol.due_date
          if (!dataPgto) return

          const dataLanc = normalizeDate(dataPgto)
          // Filtra o período em memória (a data vive dentro do JSONB).
          if (dataLanc < inicio || dataLanc > fim) return

          // Deduplicação: external_ref no mesmo formato do trigger da tesouraria
          // (`ccb-bol-{recebivel_id}-{parcela}`, parcela = índice 1-based).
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

          lancamentos.push({
            id: `ccb-${rec.id}-${parcela}`,
            date: dataLanc,
            tipo: 'receita',
            categoriaOriginal: 'Recebimento de Parcelas - CCB',
            categoria: 'Recebimento de Parcelas - CCB',
            descricao: `Recebível liquidado — Boleto ${bol.numero || bol.number || parcela} - Tomador: ${tomador}`,
            valor,
            origem: 'recebiveis_ccb',
          })
        })
      })

      // 7. Aquisições de CCB (compras de CCB / desembolso de capital - Despesa de Investimento)
      // Mesma fonte e regra do Livro Caixa (use-accounting.ts) para perfeita conciliação.
      ;(ccbRes.data || []).forEach((rec: any) => {
        const valAcq = Number(rec.acquisition_value || 0)
        if (valAcq <= 0) return

        const prof = Array.isArray(rec.profiles) ? rec.profiles[0] : rec.profiles
        const tomador = prof?.pj_company_name || prof?.full_name || 'Desconhecido'
        const dataAcq = normalizeDate(rec.created_at)

        // Filtra estritamente pelo período
        if (dataAcq < inicio || dataAcq > fim) return

        lancamentos.push({
          id: `acq-${rec.id}`,
          date: dataAcq,
          tipo: 'despesa',
          categoriaOriginal: 'Aquisição de CCB',
          categoria: 'Aquisição de CCB',
          descricao: `Aquisição de CCB — ${tomador} — R$ ${valAcq.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          valor: valAcq,
          origem: 'recebiveis_ccb',
        })
      })

      // Garantia final estrita: nenhum lançamento fora do período [inicio, fim] permanece no DRE
      const lancamentosFiltrados = lancamentos.filter((l) => l.date >= inicio && l.date <= fim)

      // Agrupamento por categoria sobre os lançamentos estritamente do período
      const groupBy = (tipo: DreTipo) => {
        const map = new Map<string, DreCategoria>()
        lancamentosFiltrados
          .filter((l) => l.tipo === tipo)
          .forEach((l) => {
            const existing = map.get(l.categoria)
            if (existing) {
              existing.total += l.valor
              existing.lancamentos.push(l)
            } else {
              map.set(l.categoria, {
                categoria: l.categoria,
                tipo,
                total: l.valor,
                lancamentos: [l],
              })
            }
          })
        return Array.from(map.values()).sort((a, b) => b.total - a.total)
      }

      const receitasPorCategoria = groupBy('receita')
      const despesasPorCategoria = groupBy('despesa')

      const totalReceitas = receitasPorCategoria.reduce((s, c) => s + c.total, 0)
      const totalDespesas = despesasPorCategoria.reduce((s, c) => s + c.total, 0)
      setDados({
        lancamentos: lancamentosFiltrados.sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
        ),
        receitasPorCategoria,
        despesasPorCategoria,
        totalReceitas,
        totalDespesas,
        resultado: totalReceitas - totalDespesas,
      })
    } catch (err: any) {
      console.error(err)
      setError(err.message || 'Erro ao consolidar dados da DRE.')
    } finally {
      setLoading(false)
    }
  }, [])

  return { dados, loading, error, refetch: fetchData }
}
