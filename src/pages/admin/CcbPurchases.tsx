import { useState, useEffect, useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { supabase } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { toast } from 'sonner'
import { CompanyBankAccountSelect } from '@/components/admin/CompanyBankAccountSelect'
import { fetchCreditManagers, CreditManager } from '@/services/credit-managers'
import {
  Plus,
  Trash2,
  Edit,
  Upload,
  FileText,
  List,
  CheckCircle,
  RotateCcw,
  AlertTriangle,
  Loader2,
  CalendarClock,
} from 'lucide-react'
import { formatDate, toISODate } from '@/lib/utils'

export default function CcbPurchases() {
  const { user, profile, activeRole } = useAuth()
  const isAdminOrStaff =
    profile?.is_admin ||
    profile?.role === 'admin' ||
    profile?.is_staff ||
    profile?.role === 'staff' ||
    activeRole === 'admin' ||
    activeRole === 'staff'
  const [purchases, setPurchases] = useState<any[]>([])
  const [ccbs, setCcbs] = useState<any[]>([])
  const [creditManagers, setCreditManagers] = useState<CreditManager[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const [installmentsOpen, setInstallmentsOpen] = useState(false)
  const [selectedPurchase, setSelectedPurchase] = useState<any>(null)

  // Lista de boletos da CCB selecionada, com o índice original preserved e ordenados cronologicamente por vencimento vigente
  const sortedSelectedBoletos = useMemo(() => {
    if (!selectedPurchase?.boletos || !Array.isArray(selectedPurchase.boletos)) {
      return []
    }
    return selectedPurchase.boletos
      .map((b: any, originalIndex: number) => ({
        ...b,
        _originalIndex: originalIndex,
      }))
      .sort((a: any, b: any) => {
        const dateA = a.due_date || a.dueDate || ''
        const dateB = b.due_date || b.dueDate || ''
        if (dateA !== dateB) {
          return dateA.localeCompare(dateB)
        }
        return a._originalIndex - b._originalIndex
      })
  }, [selectedPurchase])

  const [liquidationOpen, setLiquidationOpen] = useState(false)
  const [liquidationForm, setLiquidationForm] = useState({
    idx: -1,
    payment_date: '',
    interest: '',
    penalty: '',
    bank_account_id: '',
  })

  // Reversão de baixa de parcela
  const [revertDialogOpen, setRevertDialogOpen] = useState(false)
  const [revertingInstallment, setRevertingInstallment] = useState<{
    purchaseId: string
    idx: number
    unitValue: number
    paymentDate?: string
    interest?: number
    penalty?: number
  } | null>(null)
  const [revertingLoading, setRevertingLoading] = useState(false)

  // Prorrogação de parcela
  const [extensionOpen, setExtensionOpen] = useState(false)
  const [extensionLoading, setExtensionLoading] = useState(false)
  const [extensionData, setExtensionData] = useState<{
    purchaseId: string
    idx: number
    originalDueDate: string
    originalValue: number
    currentValue: number
    monthlyRate: number
    newDueDate: string
    daysExtended: number
    interest: string
    penalty: string
    reason: string
  } | null>(null)

  const [form, setForm] = useState({
    ccb_id: '',
    acquisition_value: '',
    boleto_count: '',
    boleto_unit_value: '',
    created_at: '',
    ccb_created_at: '',
    manager_id: 'none',
  })
  const [boletos, setBoletos] = useState<any[]>([])

  const fetchPurchases = async () => {
    setLoading(true)

    const { data: p, error: errP } = await supabase
      .from('recebiveis_ccb')
      .select(`
        *,
        credit_managers (
          id,
          full_name,
          commission_ccb_pct
        ),
        ccb_solicitacoes (
          *,
          profiles!ccb_solicitacoes_user_id_fkey (*)
        )
      `)
      .order('created_at', { ascending: false })

    if (errP) {
      console.error('Erro ao buscar recebíveis:', errP)
      toast.error('Erro ao buscar operações: ' + errP.message)
    }

    const { data: cRaw, error: errC } = await supabase
      .from('ccb_solicitacoes')
      .select(`
        *,
        profiles!ccb_solicitacoes_user_id_fkey (*)
      `)
      .order('created_at', { ascending: false })

    if (errC) {
      console.error('Erro ao buscar solicitações:', errC)
      toast.error('Erro ao carregar lista de tomadores: ' + errC.message)
    }

    // Filtro case-insensitive para os status
    const c = (cRaw || []).filter((item) => {
      const statusLower = String(item.status || '').toLowerCase()

      // Excluir expressamente as que já estão como "comprada_bdigital"
      if (statusLower === 'comprada_bdigital') return false

      return (
        statusLower === 'disponível' ||
        statusLower === 'disponivel' ||
        statusLower === 'aprovada' ||
        statusLower === 'aprovado' ||
        statusLower === 'aceite_tomador' ||
        statusLower.includes('aprovad') ||
        statusLower.includes('aceite')
      )
    })

    setPurchases(p || [])
    setCcbs(c || [])

    try {
      const mgrs = await fetchCreditManagers(false)
      setCreditManagers(mgrs)
    } catch (mErr) {
      console.error('Erro ao carregar gerentes:', mErr)
    }

    setLoading(false)
  }

  useEffect(() => {
    fetchPurchases()
  }, [])

  useEffect(() => {
    if (!editingId && open) {
      const count = Number(form.boleto_count) || 0
      const val = Number(form.boleto_unit_value) || 0
      if (count > 0 && val > 0) {
        setBoletos(
          Array.from({ length: count }).map((_, i) => {
            const d = new Date()
            d.setMonth(d.getMonth() + i + 1)
            return { due_date: d.toISOString().split('T')[0], unit_value: val, status: 'Pendente' }
          }),
        )
      } else {
        setBoletos([])
      }
    }
  }, [form.boleto_count, form.boleto_unit_value, editingId, open])

  const calculateMetrics = () => {
    const acq = Number(form.acquisition_value) || 0
    const count = Number(form.boleto_count) || 0
    const val = Number(form.boleto_unit_value) || 0
    const total = count * val
    return {
      acq,
      total,
      profit: total - acq,
      tir: acq > 0 ? ((total - acq) / acq) * 100 : 0,
      prov: total * 0.03,
    }
  }

  const handleSubmit = async () => {
    if (!form.ccb_id || !form.acquisition_value || !form.boleto_count || !form.boleto_unit_value) {
      return toast.error('Preencha todos os campos')
    }

    const selectedCcb = ccbs.find((c) => c.id === form.ccb_id)
    const tomador_id = selectedCcb?.user_id

    const { acq, profit, tir, prov } = calculateMetrics()
    const selectedManager = creditManagers.find((m) => m.id === form.manager_id)
    const historicalRate =
      selectedManager && form.manager_id !== 'none'
        ? Number(selectedManager.commission_ccb_pct || 0)
        : null

    const payload: any = {
      ccb_id: form.ccb_id,
      tomador_id: tomador_id,
      manager_id: form.manager_id && form.manager_id !== 'none' ? form.manager_id : null,
      commission_rate_applied: historicalRate,
      acquisition_value: acq,
      boleto_count: Number(form.boleto_count),
      boleto_unit_value: Number(form.boleto_unit_value),
      gross_profit: profit,
      tir_effective: tir,
      provision_amount: prov,
      boletos,
      status: 'Ativo',
      ...(form.created_at && { created_at: new Date(form.created_at).toISOString() }),
    }

    if (!editingId) {
      const { data: mappedCheck } = await supabase
        .from('mapeamento_movimentacoes')
        .select('id')
        .eq('origem_id', form.ccb_id)
        .maybeSingle()
      if (mappedCheck) {
        return toast.error('Esta operação já foi registrada no caixa')
      }
      const { data: movs } = await supabase.from('movimentacoes_caixa').select('tipo, valor')
      const saldoAtual = (movs || []).reduce((acc, m) => {
        const v = Number(m.valor) || 0
        const norm = (m.tipo || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .trim()
        return norm === 'entrada' ? acc + v : acc - v
      }, 0)
      if (saldoAtual < acq) {
        return toast.error('Saldo insuficiente para esta aquisição')
      }
    }

    if (editingId) {
      const { error } = await supabase.from('recebiveis_ccb').update(payload).eq('id', editingId)
      if (error) return toast.error('Erro: ' + error.message)
      await supabase.from('audit_logs').insert({
        entity_type: 'recebiveis_ccb',
        entity_id: editingId,
        action: 'admin_edited_purchase',
        details: { admin: user?.id },
      })
      toast.success('Editado com sucesso!')
    } else {
      const { data: newPurchase, error } = await supabase
        .from('recebiveis_ccb')
        .insert(payload)
        .select()
        .single()
      if (error) return toast.error('Erro: ' + error.message)

      const tomadorName =
        selectedCcb?.profiles?.full_name || selectedCcb?.profiles?.pj_company_name || 'Desconhecido'

      const { data: mov, error: movErr } = await supabase
        .from('movimentacoes_caixa')
        .insert({
          tipo: 'saída',
          categoria: 'aquisição_ccb',
          descricao: `Aquisição de CCB — ${tomadorName}`,
          valor: acq,
          // Data do evento informada no formulário (Data Aquisição) — pode ser
          // retroativa; é ela que posiciona o lançamento no extrato/saldos.
          event_date: form.created_at || new Date().toISOString().split('T')[0],
          saldo_anterior: 0,
          saldo_novo: 0,
          referencia_id: newPurchase.id,
          referencia_tipo: 'ccb',
          referencia_numero: selectedCcb?.id,
          user_id: user?.id,
        })
        .select()
        .single()

      if (movErr) {
        toast.error(movErr.message)
      } else if (mov) {
        await supabase.from('mapeamento_movimentacoes').insert({
          movimentacao_caixa_id: mov.id,
          origem_tabela: 'ccb',
          origem_id: newPurchase.id,
          sincronizado: true,
          user_id: user?.id,
        })
        toast.success('Aquisição de CCB registrada no caixa')
      }

      await supabase
        .from('ccb_solicitacoes')
        .update({ status: 'comprada_bdigital' })
        .eq('id', form.ccb_id)
      toast.success('Compra registrada com sucesso!')
    }

    if (form.ccb_created_at && form.ccb_id) {
      await supabase
        .from('ccb_solicitacoes')
        .update({ created_at: new Date(form.ccb_created_at).toISOString() })
        .eq('id', form.ccb_id)
    }

    setOpen(false)
    fetchPurchases()
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Deseja realmente excluir esta operação? As parcelas sumirão para o cliente.'))
      return
    await supabase.from('recebiveis_ccb').delete().eq('id', id)
    await supabase.from('audit_logs').insert({
      entity_type: 'recebiveis_ccb',
      entity_id: id,
      action: 'admin_deleted_purchase',
      details: { admin: user?.id },
    })
    toast.success('Excluído')
    fetchPurchases()
  }

  const openCreate = () => {
    setEditingId(null)
    setForm({
      ccb_id: '',
      acquisition_value: '',
      boleto_count: '',
      boleto_unit_value: '',
      created_at: new Date().toISOString().split('T')[0],
      ccb_created_at: new Date().toISOString().split('T')[0],
      manager_id: 'none',
    })
    setBoletos([])
    setOpen(true)
  }

  const openEdit = (p: any) => {
    setEditingId(p.id)
    setForm({
      ccb_id: p.ccb_id,
      acquisition_value: String(p.acquisition_value),
      boleto_count: String(p.boleto_count),
      boleto_unit_value: String(p.boleto_unit_value),
      created_at: toISODate(p.created_at),
      ccb_created_at: toISODate(p.ccb_solicitacoes?.created_at),
      manager_id: p.manager_id || 'none',
    })
    setBoletos(p.boletos || [])
    setOpen(true)
  }

  const openInstallments = (p: any) => {
    setSelectedPurchase(p)
    setInstallmentsOpen(true)
  }

  const handleOpenRevertModal = (purchaseId: string, idx: number, b: any) => {
    setRevertingInstallment({
      purchaseId,
      idx,
      unitValue: Number(b.unit_value || 0),
      paymentDate: b.payment_date || b.data_pagamento,
      interest: Number(b.interest_applied || 0),
      penalty: Number(b.penalty_applied || 0),
    })
    setRevertDialogOpen(true)
  }

  // Obter taxa mensal da operação para cálculo automático de prorrogação
  const getCcbMonthlyRate = (purchase: any): number => {
    if (!purchase) return 2.5
    // 1. Tentar pegar da simulação salva em ccb_solicitacoes
    const sim = purchase.ccb_solicitacoes?.operation_data?.simulation
    if (sim?.interest_rate_monthly != null && Number(sim.interest_rate_monthly) > 0) {
      return Number(sim.interest_rate_monthly)
    }
    // 2. Tentar taxa efetiva TIR / prazo se existir
    if (purchase.tir_effective && purchase.boleto_count && Number(purchase.boleto_count) > 0) {
      const tirMonthly = Number(purchase.tir_effective) / Number(purchase.boleto_count)
      if (tirMonthly > 0) return Number(tirMonthly.toFixed(2))
    }
    return 2.5
  }

  const handleOpenExtensionModal = (purchase: any, idx: number, b: any) => {
    const origDate = b.due_date || new Date().toISOString().split('T')[0]
    // Sugerir +30 dias a partir do vencimento atual
    const baseDate = new Date(origDate + 'T00:00:00')
    const nextDate = new Date(baseDate)
    nextDate.setDate(nextDate.getDate() + 30)
    const nextDateStr = nextDate.toISOString().split('T')[0]

    const origVal =
      b.original_value != null
        ? Number(b.original_value)
        : b.valor_original != null
          ? Number(b.valor_original)
          : Number(b.unit_value || purchase.boleto_unit_value || 0)

    const currVal = Number(b.unit_value || purchase.boleto_unit_value || 0)
    const rate = getCcbMonthlyRate(purchase)

    const diffDays = Math.max(
      1,
      Math.round((nextDate.getTime() - baseDate.getTime()) / (1000 * 60 * 60 * 24)),
    )
    const dailyRate = rate / 100 / 30
    const calculatedInterest = Number((origVal * dailyRate * diffDays).toFixed(2))

    setExtensionData({
      purchaseId: purchase.id,
      idx,
      originalDueDate: origDate,
      originalValue: origVal,
      currentValue: currVal,
      monthlyRate: rate,
      newDueDate: nextDateStr,
      daysExtended: diffDays,
      interest: String(calculatedInterest),
      penalty: '0',
      reason: '',
    })
    setExtensionOpen(true)
  }

  const handleExtensionDateChange = (newDateStr: string) => {
    if (!extensionData) return
    const origTime = new Date(extensionData.originalDueDate + 'T00:00:00').getTime()
    const newTime = new Date(newDateStr + 'T00:00:00').getTime()
    const diffDays = Math.max(0, Math.round((newTime - origTime) / (1000 * 60 * 60 * 24)))

    const dailyRate = extensionData.monthlyRate / 100 / 30
    const calculatedInterest = Number(
      (extensionData.originalValue * dailyRate * diffDays).toFixed(2),
    )

    setExtensionData({
      ...extensionData,
      newDueDate: newDateStr,
      daysExtended: diffDays,
      interest: String(calculatedInterest),
    })
  }

  const handleConfirmExtension = async () => {
    if (!extensionData) return
    if (!extensionData.newDueDate) {
      return toast.error('Informe a nova data de vencimento')
    }
    if (extensionData.newDueDate <= extensionData.originalDueDate) {
      return toast.error('A nova data de vencimento deve ser posterior ao vencimento atual')
    }

    setExtensionLoading(true)
    try {
      const { data, error } = await (supabase.rpc as any)('extend_ccb_installment', {
        p_recebivel_id: extensionData.purchaseId,
        p_installment_idx: extensionData.idx,
        p_new_due_date: extensionData.newDueDate,
        p_interest_calculated: Number(extensionData.interest || 0),
        p_penalty_calculated: Number(extensionData.penalty || 0),
        p_reason: extensionData.reason ? extensionData.reason.trim() : null,
      })

      if (error) {
        throw new Error(error.message)
      }

      if ((data as any)?.boletos && selectedPurchase) {
        setSelectedPurchase({
          ...selectedPurchase,
          boletos: (data as any).boletos,
        })
      }

      toast.success(
        `Parcela ${extensionData.idx + 1} prorrogada com sucesso para ${formatDate(
          extensionData.newDueDate,
        )}!`,
      )
      setExtensionOpen(false)
      setExtensionData(null)
      fetchPurchases()
    } catch (err: any) {
      console.error('Erro ao prorrogar parcela CCB:', err)
      toast.error('Erro ao prorrogar parcela: ' + (err.message || 'Falha na operação'))
    } finally {
      setExtensionLoading(false)
    }
  }

  const handleConfirmReversal = async () => {
    if (!revertingInstallment) return
    setRevertingLoading(true)

    try {
      const { data, error } = await supabase.rpc('revert_ccb_installment_liquidation', {
        p_recebivel_id: revertingInstallment.purchaseId,
        p_installment_idx: revertingInstallment.idx,
      })

      if (error) {
        throw new Error(error.message)
      }

      // Atualizar o selectedPurchase com a nova lista de boletos
      if ((data as any)?.boletos && selectedPurchase) {
        setSelectedPurchase({
          ...selectedPurchase,
          boletos: (data as any).boletos,
        })
      } else if (selectedPurchase) {
        // Fallback local caso retorne sem boletos
        const updatedBoletos = [...selectedPurchase.boletos]
        const targetBoleto = { ...updatedBoletos[revertingInstallment.idx] }
        targetBoleto.status = 'Pendente'
        delete targetBoleto.payment_date
        delete targetBoleto.data_pagamento
        delete targetBoleto.data_liquidacao
        delete targetBoleto.interest_applied
        delete targetBoleto.penalty_applied
        updatedBoletos[revertingInstallment.idx] = targetBoleto
        setSelectedPurchase({
          ...selectedPurchase,
          boletos: updatedBoletos,
        })
      }

      toast.success(
        `Baixa da Parcela ${revertingInstallment.idx + 1} revertida com sucesso! Lançamento de receita estornado do caixa/DRE.`,
      )
      setRevertDialogOpen(false)
      setRevertingInstallment(null)
      fetchPurchases()
    } catch (err: any) {
      console.error('Erro ao reverter baixa:', err)
      toast.error('Erro ao reverter baixa: ' + (err.message || 'Falha na reversão'))
    } finally {
      setRevertingLoading(false)
    }
  }

  const handleBoletoChange = (idx: number, field: string, val: any) => {
    const newB = [...boletos]
    newB[idx] = { ...newB[idx], [field]: val }
    setBoletos(newB)
  }

  const handleUploadBoleto = async (idx: number, e: any) => {
    const file = e.target.files[0]
    if (!file) return
    const toastId = toast.loading('Enviando...')
    const filePath = `boletos/${editingId || 'novo'}/${idx}_${Date.now()}.pdf`
    const { error } = await supabase.storage
      .from('boletos_ccb')
      .upload(filePath, file, { upsert: true })
    if (error) {
      toast.dismiss(toastId)
      return toast.error(`Erro no upload: ${error.message}`)
    }
    const { data } = supabase.storage.from('boletos_ccb').getPublicUrl(filePath)
    handleBoletoChange(idx, 'file_url', data.publicUrl)
    toast.dismiss(toastId)
    toast.success('Anexado com sucesso!')
  }

  const handleViewPdf = async (url: string, e: any) => {
    e.preventDefault()
    try {
      const res = await fetch(url, { method: 'HEAD' })
      if (!res.ok) {
        toast.error('Documento não encontrado (Bucket ou Arquivo inexistente).')
        return
      }
      window.open(url, '_blank')
    } catch (err) {
      window.open(url, '_blank')
    }
  }

  const totalAdquisitions = purchases.reduce((acc, p) => acc + Number(p.acquisition_value || 0), 0)
  const totalReceivable = purchases.reduce(
    (acc, p) => acc + Number(p.boleto_count || 0) * Number(p.boleto_unit_value || 0),
    0,
  )
  const totalProfit = purchases.reduce((acc, p) => acc + Number(p.gross_profit || 0), 0)

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-10">
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Compras CCB BDIGITAL</h1>
          <p className="text-muted-foreground">
            Gestão de aquisição de recebíveis, com isolamento contábil e edição retroativa.
          </p>
        </div>
        <Button onClick={openCreate} className="gap-2">
          <Plus className="w-4 h-4" /> Registrar Compra
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Aquisições
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              R$ {totalAdquisitions.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total a Receber
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-600">
              R$ {totalReceivable.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Lucro Bruto Projetado
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600">
              R$ {totalProfit.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Data</TableHead>
                <TableHead>Tomador / Operação</TableHead>
                <TableHead>Gerente (Indicação)</TableHead>
                <TableHead>Fluxo de Parcelas</TableHead>
                <TableHead>Lucro Bruto</TableHead>
                <TableHead className="text-right pr-4">Ações</TableHead>
              </TableRow>{' '}
            </TableHeader>
            <TableBody>
              {purchases.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="pl-4">
                    {p.created_at ? formatDate(p.created_at) : '-'}
                  </TableCell>
                  <TableCell className="font-medium">
                    {p.ccb_solicitacoes?.profiles?.full_name ||
                      p.ccb_solicitacoes?.profiles?.pj_company_name ||
                      'Desconhecido'}
                  </TableCell>
                  <TableCell className="text-xs">
                    {p.credit_managers?.full_name ? (
                      <span className="font-medium text-primary">
                        {p.credit_managers.full_name}
                      </span>
                    ) : (
                      <span className="italic text-muted-foreground">Sem indicação</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {p.boleto_count}x R$ {p.boleto_unit_value}
                  </TableCell>
                  <TableCell className="text-emerald-600 font-medium">
                    + R$ {Number(p.gross_profit).toLocaleString('pt-BR')}
                  </TableCell>
                  <TableCell className="text-right pr-4 space-x-2">
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => openInstallments(p)}
                      title="Ver Parcelas"
                    >
                      <List className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => openEdit(p)}
                      title="Editar"
                    >
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="destructive"
                      size="icon"
                      onClick={() => handleDelete(p.id)}
                      title="Excluir"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {purchases.length === 0 && !loading && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    Nenhuma compra registrada.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {editingId ? 'Editar Compra e Parcelas' : 'Registrar Compra de Recebíveis'}
            </DialogTitle>
          </DialogHeader>
          <Tabs defaultValue="dados" className="mt-2">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="dados">Dados Operacionais</TabsTrigger>
              <TabsTrigger value="cronograma">Cronograma & Docs</TabsTrigger>
            </TabsList>
            <TabsContent value="dados" className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label>Simulação CCB (Lookup)</Label>
                <Select
                  value={form.ccb_id}
                  onValueChange={(v) => {
                    const selected = ccbs.find((c) => c.id === v)
                    let pmt = ''
                    if (selected) {
                      const sim = selected.operation_data?.simulation
                      if (sim?.installment_value) {
                        pmt = String(sim.installment_value)
                      } else if (selected.requested_value && selected.term_months) {
                        pmt = String((selected.requested_value / selected.term_months).toFixed(2))
                      }
                    }
                    setForm({
                      ...form,
                      ccb_id: v,
                      acquisition_value: selected
                        ? String(selected.requested_value || '')
                        : form.acquisition_value,
                      boleto_count: selected
                        ? String(selected.term_months || '')
                        : form.boleto_count,
                      boleto_unit_value: selected ? pmt : form.boleto_unit_value,
                      ccb_created_at: selected?.created_at
                        ? selected.created_at.split('T')[0]
                        : form.ccb_created_at,
                    })
                  }}
                  disabled={!!editingId}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione a operação..." />
                  </SelectTrigger>
                  <SelectContent className="z-[9999] relative">
                    {ccbs.map((c) => {
                      const tomadorName = c.profiles?.full_name || c.profiles?.pj_company_name
                      const displayName = tomadorName ? tomadorName : `Tomador ID: ${c.user_id}`
                      return (
                        <SelectItem key={c.id} value={c.id}>
                          {displayName} - R${' '}
                          {Number(c.requested_value).toLocaleString('pt-BR', {
                            minimumFractionDigits: 2,
                          })}{' '}
                          ({String(c.status).replace(/_/g, ' ').toUpperCase()})
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
              </div>

              {/* Gerente de Crédito */}
              <div className="space-y-2 p-3 bg-muted/20 border rounded-lg">
                <div className="flex items-center justify-between">
                  <Label htmlFor="ccb-manager" className="text-xs font-medium">
                    Gerente de Crédito (Indicação)
                  </Label>
                  <span className="text-[11px] text-muted-foreground">
                    Comissão sobre deságio da CCB
                  </span>
                </div>
                <Select
                  value={form.manager_id}
                  onValueChange={(val) => setForm({ ...form, manager_id: val })}
                >
                  <SelectTrigger id="ccb-manager" className="bg-background">
                    <SelectValue placeholder="Selecione o gerente responsável..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      Sem indicação de gerente (não paga comissão)
                    </SelectItem>
                    {creditManagers
                      .filter((m) => m.is_active || m.id === form.manager_id)
                      .map((mgr) => (
                        <SelectItem key={mgr.id} value={mgr.id}>
                          {mgr.full_name} ({mgr.commission_ccb_pct}% comissão CCB)
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>

                {/* Exibição clara do % aplicado vigente na data da operação */}
                {form.manager_id && form.manager_id !== 'none' ? (
                  <div className="flex items-center justify-between p-2 rounded bg-primary/5 border border-primary/20 text-xs">
                    <span className="text-muted-foreground">
                      Percentual de comissão vigente (CCB):
                    </span>
                    <span className="font-semibold text-primary">
                      {creditManagers.find((m) => m.id === form.manager_id)?.commission_ccb_pct ??
                        0}
                      %
                      <span className="text-[10px] text-muted-foreground font-normal ml-1">
                        (será gravado nesta operação)
                      </span>
                    </span>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground italic">
                    Nenhuma comissão será gerada para esta operação.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Data Aquisição</Label>
                  <Input
                    type="date"
                    value={form.created_at}
                    onChange={(e) => setForm({ ...form, created_at: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Data Emissão CCB</Label>
                  <Input
                    type="date"
                    value={form.ccb_created_at}
                    onChange={(e) => setForm({ ...form, ccb_created_at: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Valor Aquisição (R$)</Label>
                  <Input
                    type="number"
                    value={form.acquisition_value}
                    onChange={(e) => setForm({ ...form, acquisition_value: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Qtd. Boletos</Label>
                  <Input
                    type="number"
                    value={form.boleto_count}
                    onChange={(e) => setForm({ ...form, boleto_count: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Valor Unit. Boleto</Label>
                  <Input
                    type="number"
                    value={form.boleto_unit_value}
                    onChange={(e) => setForm({ ...form, boleto_unit_value: e.target.value })}
                  />
                </div>
              </div>
            </TabsContent>
            <TabsContent value="cronograma" className="pt-4 max-h-[50vh] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Vencimento</TableHead>
                    <TableHead>Valor</TableHead>
                    <TableHead>Documento</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {boletos.map((b, i) => (
                    <TableRow key={i}>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell>
                        <Input
                          type="date"
                          value={b.due_date}
                          onChange={(e) => handleBoletoChange(i, 'due_date', e.target.value)}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          value={b.unit_value}
                          onChange={(e) =>
                            handleBoletoChange(i, 'unit_value', Number(e.target.value))
                          }
                          className="w-24"
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {b.file_url ? (
                            <a
                              href={b.file_url}
                              onClick={(e) => handleViewPdf(b.file_url, e)}
                              className="text-primary hover:underline text-xs flex items-center cursor-pointer"
                            >
                              <FileText className="w-3 h-3 mr-1" /> Ver PDF
                            </a>
                          ) : (
                            <span className="text-muted-foreground text-xs">Sem anexo</span>
                          )}
                          <Label className="cursor-pointer bg-secondary text-secondary-foreground hover:bg-secondary/80 px-2 py-1 rounded text-xs whitespace-nowrap">
                            <Upload className="w-3 h-3 inline mr-1" /> Enviar
                            <Input
                              type="file"
                              className="hidden"
                              accept=".pdf"
                              onChange={(e) => handleUploadBoleto(i, e)}
                            />
                          </Label>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TabsContent>
          </Tabs>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleSubmit}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Ver Parcelas */}
      <Dialog open={installmentsOpen} onOpenChange={setInstallmentsOpen}>
        <DialogContent className="max-w-3xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>
              Parcelas - CCB #{selectedPurchase?.ccb_id?.substring(0, 8).toUpperCase()}
            </DialogTitle>
          </DialogHeader>
          <div className="overflow-y-auto flex-1">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Valor Nominal</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedSelectedBoletos.map((b: any, displayIdx: number) => {
                  const originalIdx = b._originalIndex ?? displayIdx
                  const effectiveDueDate = b.due_date || b.dueDate
                  return (
                    <TableRow key={originalIdx}>
                      <TableCell>{displayIdx + 1}</TableCell>
                      <TableCell>{formatDate(effectiveDueDate)}</TableCell>
                      <TableCell>
                        R${' '}
                        {Number(b.unit_value).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell>
                        {b.status === 'Pago' ? (
                          <span className="text-emerald-600 font-medium text-sm flex items-center gap-1">
                            <CheckCircle className="w-3 h-3" /> Pago
                          </span>
                        ) : (
                          <span className="text-amber-600 font-medium text-sm">
                            {b.status || 'Pendente'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {b.status === 'Pago' ? (
                          isAdminOrStaff && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-amber-700 border-amber-300 hover:bg-amber-50 hover:text-amber-800 gap-1"
                              onClick={() =>
                                handleOpenRevertModal(selectedPurchase.id, originalIdx, b)
                              }
                              title="Reverter baixa e estornar receita do caixa"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Reverter Baixa
                            </Button>
                          )
                        ) : (
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-primary/30 text-primary hover:bg-primary/10 gap-1"
                              onClick={() =>
                                handleOpenExtensionModal(selectedPurchase, originalIdx, b)
                              }
                              title="Prorrogar vencimento com recálculo de juros"
                            >
                              <CalendarClock className="w-3.5 h-3.5" /> Prorrogar
                            </Button>
                            <Button
                              size="sm"
                              className="bg-emerald-600 hover:bg-emerald-700"
                              onClick={() => {
                                const defaultDate =
                                  effectiveDueDate || new Date().toISOString().split('T')[0]
                                setLiquidationForm({
                                  idx: originalIdx,
                                  payment_date: defaultDate,
                                  interest: '',
                                  penalty: '',
                                  bank_account_id: b.bank_account_id || '',
                                })
                                setLiquidationOpen(true)
                              }}
                            >
                              Dar Baixa
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal Dar Baixa */}
      <Dialog open={liquidationOpen} onOpenChange={setLiquidationOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Liquidar Parcela {liquidationForm.idx + 1}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="bg-muted p-3 rounded text-sm flex justify-between">
              <span>Valor Nominal:</span>
              <span className="font-bold">
                R${' '}
                {Number(
                  selectedPurchase?.boletos?.[liquidationForm.idx]?.unit_value || 0,
                ).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </span>
            </div>

            <div className="space-y-2">
              <Label>Data do Pagamento</Label>
              <Input
                type="date"
                value={liquidationForm.payment_date}
                onChange={(e) =>
                  setLiquidationForm({ ...liquidationForm, payment_date: e.target.value })
                }
              />
            </div>

            <CompanyBankAccountSelect
              value={liquidationForm.bank_account_id}
              onChange={(accId) =>
                setLiquidationForm((prev) => ({ ...prev, bank_account_id: accId }))
              }
              label="Conta Bancária de Recebimento"
              required
            />
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Juros Cobrados (R$)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={liquidationForm.interest}
                  onChange={(e) =>
                    setLiquidationForm({ ...liquidationForm, interest: e.target.value })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Multa Cobrada (R$)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={liquidationForm.penalty}
                  onChange={(e) =>
                    setLiquidationForm({ ...liquidationForm, penalty: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="pt-2 border-t flex justify-between items-center text-lg font-bold">
              <span>Total Recebido:</span>
              <span className="text-emerald-600">
                R${' '}
                {(
                  Number(selectedPurchase?.boletos?.[liquidationForm.idx]?.unit_value || 0) +
                  Number(liquidationForm.interest || 0) +
                  Number(liquidationForm.penalty || 0)
                ).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLiquidationOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={async () => {
                const boletos = [...selectedPurchase.boletos]
                const b = boletos[liquidationForm.idx]
                const effectivePaymentDate =
                  liquidationForm.payment_date ||
                  b.due_date ||
                  new Date().toISOString().split('T')[0]
                b.status = 'Pago'
                b.payment_date = effectivePaymentDate
                b.data_pagamento = effectivePaymentDate
                b.interest_applied = Number(liquidationForm.interest || 0)
                b.penalty_applied = Number(liquidationForm.penalty || 0)
                if (liquidationForm.bank_account_id) {
                  b.bank_account_id = liquidationForm.bank_account_id
                }

                const { error } = await supabase
                  .from('recebiveis_ccb')
                  .update({ boletos })
                  .eq('id', selectedPurchase.id)
                if (error) return toast.error('Erro ao baixar parcela: ' + error.message)

                if (b.interest_applied > 0 || b.penalty_applied > 0) {
                  await supabase.from('audit_logs').insert({
                    entity_type: 'recebiveis_ccb',
                    entity_id: selectedPurchase.id,
                    action: 'admin_liquidated_installment',
                    details: {
                      message: `Juros ajustados para R$ ${b.interest_applied} e Multa para R$ ${b.penalty_applied} por ${user?.email} em ${new Date().toLocaleString('pt-BR')}`,
                      admin: user?.id,
                      installment_idx: liquidationForm.idx,
                    },
                  })
                }

                toast.success('Parcela liquidada!')
                setLiquidationOpen(false)
                setSelectedPurchase({ ...selectedPurchase, boletos })
                fetchPurchases()
              }}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              Confirmar Recebimento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo de Confirmação de Reversão de Baixa */}
      <Dialog
        open={revertDialogOpen}
        onOpenChange={(openState) => {
          if (!revertingLoading) {
            setRevertDialogOpen(openState)
            if (!openState) setRevertingInstallment(null)
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              Reverter Baixa da Parcela {(revertingInstallment?.idx ?? 0) + 1}?
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3 py-2 text-sm text-foreground">
            <p>
              Você está prestes a reverter a liquidação da{' '}
              <strong>Parcela {(revertingInstallment?.idx ?? 0) + 1}</strong> desta CCB.
            </p>

            <div className="bg-amber-50 border border-amber-200 rounded p-3 space-y-1.5 text-xs text-amber-900">
              <div className="flex justify-between">
                <span>Valor Nominal:</span>
                <span className="font-semibold">
                  R${' '}
                  {Number(revertingInstallment?.unitValue || 0).toLocaleString('pt-BR', {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
              {revertingInstallment?.paymentDate && (
                <div className="flex justify-between">
                  <span>Data de Pagamento Registrada:</span>
                  <span className="font-semibold">
                    {formatDate(revertingInstallment.paymentDate)}
                  </span>
                </div>
              )}
              {((revertingInstallment?.interest || 0) > 0 ||
                (revertingInstallment?.penalty || 0) > 0) && (
                <div className="flex justify-between">
                  <span>Juros / Multa aplicados:</span>
                  <span className="font-semibold">
                    + R${' '}
                    {(
                      Number(revertingInstallment?.interest || 0) +
                      Number(revertingInstallment?.penalty || 0)
                    ).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              )}
            </div>

            <div className="rounded bg-muted p-3 text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">O que esta ação faz:</p>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  Restaura o status da parcela para <strong>Pendente</strong>.
                </li>
                <li>Remove a data de pagamento e os valores de juros/multa aplicados.</li>
                <li>
                  <strong>Remove o lançamento de receita correspondente</strong> da Tesouraria
                  (Caixa, DRE e Contabilidade), evitando duplicidade ou valores incorretos.
                </li>
                <li>
                  Permite que a parcela seja liquidada novamente a qualquer momento com nova data e
                  valores.
                </li>
              </ul>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => {
                setRevertDialogOpen(false)
                setRevertingInstallment(null)
              }}
              disabled={revertingLoading}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              className="bg-amber-600 hover:bg-amber-700 text-white"
              onClick={handleConfirmReversal}
              disabled={revertingLoading}
            >
              {revertingLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Revertendo...
                </>
              ) : (
                'Confirmar Reversão'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo de Prorrogação de Parcela */}
      <Dialog
        open={extensionOpen}
        onOpenChange={(openState) => {
          if (!extensionLoading) {
            setExtensionOpen(openState)
            if (!openState) setExtensionData(null)
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-primary" />
              Prorrogar Parcela {(extensionData?.idx ?? 0) + 1}
            </DialogTitle>
          </DialogHeader>

          {extensionData && (
            <div className="space-y-4 py-2">
              <div className="bg-muted/60 border rounded-lg p-3 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Vencimento Atual:</span>
                  <span className="font-semibold">{formatDate(extensionData.originalDueDate)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Valor Atual da Parcela:</span>
                  <span className="font-semibold">
                    R${' '}
                    {extensionData.originalValue.toLocaleString('pt-BR', {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Taxa da Operação CCB:</span>
                  <span className="font-semibold text-primary">
                    {extensionData.monthlyRate.toFixed(2)}% a.m. (
                    {(extensionData.monthlyRate / 30).toFixed(4)}% ao dia)
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ext-new-due-date">Novo Vencimento</Label>
                <Input
                  id="ext-new-due-date"
                  type="date"
                  min={extensionData.originalDueDate}
                  value={extensionData.newDueDate}
                  onChange={(e) => handleExtensionDateChange(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">
                  Dias de prorrogação:{' '}
                  <span className="font-semibold text-foreground">
                    {extensionData.daysExtended} dia(s)
                  </span>
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="ext-interest">Juros Pro Rata (R$)</Label>
                  <Input
                    id="ext-interest"
                    type="number"
                    min="0"
                    step="0.01"
                    value={extensionData.interest}
                    onChange={(e) =>
                      setExtensionData({ ...extensionData, interest: e.target.value })
                    }
                  />
                  <span className="text-[10px] text-muted-foreground">
                    Calculado automaticamente
                  </span>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ext-penalty">Multa / Encargos (R$)</Label>
                  <Input
                    id="ext-penalty"
                    type="number"
                    min="0"
                    step="0.01"
                    value={extensionData.penalty}
                    onChange={(e) =>
                      setExtensionData({ ...extensionData, penalty: e.target.value })
                    }
                  />
                  <span className="text-[10px] text-muted-foreground">Opcional</span>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ext-reason">Motivo / Justificativa</Label>
                <Input
                  id="ext-reason"
                  placeholder="Ex: Solicitação do tomador para ajuste de fluxo"
                  value={extensionData.reason}
                  onChange={(e) => setExtensionData({ ...extensionData, reason: e.target.value })}
                />
              </div>

              <div className="p-3 bg-primary/10 border border-primary/20 rounded-lg flex justify-between items-center text-sm">
                <div>
                  <span className="font-medium text-foreground block">Novo Valor da Parcela:</span>
                  <span className="text-[11px] text-muted-foreground">
                    (Valor original + Juros prorrogados)
                  </span>
                </div>
                <span className="text-lg font-bold text-primary">
                  R${' '}
                  {(
                    extensionData.originalValue +
                    Number(extensionData.interest || 0) +
                    Number(extensionData.penalty || 0)
                  ).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => {
                setExtensionOpen(false)
                setExtensionData(null)
              }}
              disabled={extensionLoading}
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmExtension}
              disabled={extensionLoading}
              className="gap-1.5"
            >
              {extensionLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-1 animate-spin" /> Prorrogando...
                </>
              ) : (
                <>
                  <CalendarClock className="w-4 h-4" /> Confirmar Prorrogação
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
