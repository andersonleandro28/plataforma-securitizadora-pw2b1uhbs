import { useState, useEffect } from 'react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { supabase } from '@/lib/supabase/client'
import { toast } from 'sonner'
import {
  Loader2,
  Plus,
  Receipt,
  Users,
  FileUp,
  CheckCircle,
  Pencil,
  Trash2,
  AlertTriangle,
  Repeat,
  Calendar,
  Layers,
  Filter,
  Search,
} from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { generateRecurringInstallments } from '@/lib/recurring-expenses'
import { useAuth } from '@/hooks/use-auth'
import { cn, formatDate } from '@/lib/utils'
import { onlyDigits, maskCpf, maskCnpj, validateCpf, validateCnpj } from '@/lib/cpf-cnpj'
import { CompanyBankAccountSelect } from '@/components/admin/CompanyBankAccountSelect'
import { useCompanyBankAccounts } from '@/hooks/use-company-bank-accounts'
import { normalizeText } from '@/hooks/use-sacado-suggestions'

export default function Expenses() {
  const { activeRole } = useAuth()
  const isReadOnly = activeRole === 'accountant'
  const isAdmin = activeRole === 'admin'
  const { activeAccount, accounts } = useCompanyBankAccounts()

  const [loading, setLoading] = useState(true)
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [expenses, setExpenses] = useState<any[]>([])

  const [supplierOpen, setSupplierOpen] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [expenseToDelete, setExpenseToDelete] = useState<any>(null)
  const [saving, setSaving] = useState(false)

  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null)
  const [supForm, setSupForm] = useState({
    company_name: '',
    document_number: '',
    contact_name: '',
    email: '',
    phone: '',
    category: '',
  })
  const [expForm, setExpForm] = useState({
    id: '',
    supplier_id: '',
    description: '',
    category: '',
    amount: '',
    due_date: '',
    payment_date: '',
    status: 'pending',
    bank_account_id: '',
    // Campos de despesa recorrente
    is_recurring: false,
    installments_count: '12',
    amount_mode: 'per_installment' as 'per_installment' | 'total',
  })
  const [file, setFile] = useState<File | null>(null)
  const [categoryHighlight, setCategoryHighlight] = useState(false)
  const [recurrenceFilter, setRecurrenceFilter] = useState<'all' | 'recurring' | 'single'>('all')
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>('all')
  const [supplierSearch, setSupplierSearch] = useState('')

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    setLoading(true)
    const [supRes, expRes] = await Promise.all([
      supabase.from('suppliers').select('*').order('company_name', { ascending: true }),
      supabase
        .from('expenses')
        .select(
          '*, suppliers(company_name), company_bank_accounts(id, bank_name, branch, account_number, is_active)',
        ),
    ])

    console.log('Fornecedores retornados da API:', supRes.data)
    if (supRes.error) {
      console.error('Erro ao buscar fornecedores:', supRes.error)
    }

    if (supRes.data) setSuppliers(supRes.data)
    if (expRes.data) {
      const sortedExpenses = [...expRes.data].sort((a, b) => {
        // Registros com payment_date têm prioridade e são ordenados decrescente pela data de pagamento
        const hasPaymentA = !!a.payment_date
        const hasPaymentB = !!b.payment_date

        if (hasPaymentA && hasPaymentB) {
          const dateA = new Date(a.payment_date).getTime()
          const dateB = new Date(b.payment_date).getTime()
          if (dateB !== dateA) return dateB - dateA
          return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        }

        if (hasPaymentA && !hasPaymentB) return -1
        if (!hasPaymentA && hasPaymentB) return 1

        // Registros sem payment_date caem ao final, ordenados decrescente pela data de vencimento (due_date)
        const dueA = a.due_date ? new Date(a.due_date).getTime() : 0
        const dueB = b.due_date ? new Date(b.due_date).getTime() : 0
        if (dueB !== dueA) return dueB - dueA
        return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      })
      setExpenses(sortedExpenses)
    }
    setLoading(false)
  }

  const handleNewSupplier = () => {
    setEditingSupplierId(null)
    setSupForm({
      company_name: '',
      document_number: '',
      contact_name: '',
      email: '',
      phone: '',
      category: '',
    })
    setSupplierOpen(true)
  }

  const handleEditSupplier = (s: any) => {
    if (isReadOnly) return
    setEditingSupplierId(s.id)
    setSupForm({
      company_name: s.company_name || '',
      document_number: s.document_number || '',
      contact_name: s.contact_name || '',
      email: s.email || '',
      phone: s.phone || '',
      category: s.category || '',
    })
    setSupplierOpen(true)
  }

  const handleSaveSupplier = async () => {
    if (!supForm.company_name?.trim()) {
      toast.error('Informe a Razão Social do fornecedor.')
      return
    }

    const docDigits = onlyDigits(supForm.document_number)
    if (docDigits.length > 0 && docDigits.length !== 11 && docDigits.length !== 14) {
      toast.error('Documento deve ser um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.')
      return
    }
    if (docDigits.length === 11 && !validateCpf(docDigits)) {
      toast.error('CPF inválido. Verifique os dígitos.')
      return
    }
    if (docDigits.length === 14 && !validateCnpj(docDigits)) {
      toast.error('CNPJ inválido. Verifique os dígitos.')
      return
    }

    setSaving(true)
    if (editingSupplierId) {
      const { error } = await supabase
        .from('suppliers')
        .update({
          company_name: supForm.company_name.trim(),
          document_number: supForm.document_number.trim(),
          contact_name: supForm.contact_name?.trim() || null,
          email: supForm.email?.trim() || null,
          phone: supForm.phone?.trim() || null,
          category: supForm.category?.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editingSupplierId)

      if (error) {
        if (error.code === '23505') {
          toast.error('Já existe um fornecedor cadastrado com este documento.')
        } else {
          toast.error('Erro ao atualizar fornecedor: ' + error.message)
        }
      } else {
        toast.success('Fornecedor atualizado com sucesso.')
        setSupplierOpen(false)
        setEditingSupplierId(null)
        fetchData()
      }
    } else {
      const { error } = await supabase.from('suppliers').insert({
        company_name: supForm.company_name.trim(),
        document_number: supForm.document_number.trim(),
        contact_name: supForm.contact_name?.trim() || null,
        email: supForm.email?.trim() || null,
        phone: supForm.phone?.trim() || null,
        category: supForm.category?.trim() || null,
      })

      if (error) {
        if (error.code === '23505') {
          toast.error('Já existe um fornecedor cadastrado com este documento.')
        } else {
          toast.error('Erro ao cadastrar fornecedor: ' + error.message)
        }
      } else {
        toast.success('Fornecedor cadastrado com sucesso.')
        setSupplierOpen(false)
        fetchData()
      }
    }
    setSaving(false)
  }

  const handleNewExpense = () => {
    setExpForm({
      id: '',
      supplier_id: '',
      description: '',
      category: '',
      amount: '',
      due_date: '',
      payment_date: '',
      status: 'pending',
      bank_account_id: activeAccount?.id || '',
      is_recurring: false,
      installments_count: '12',
      amount_mode: 'per_installment',
    })
    setFile(null)
    setCategoryHighlight(false)
    setExpenseOpen(true)
  }

  const handleEditExpense = (e: any) => {
    if (isReadOnly) return
    setExpForm({
      id: e.id,
      supplier_id: e.supplier_id || '',
      description: e.description || '',
      category: e.category || '',
      amount: e.amount?.toString() || '',
      due_date: e.due_date || '',
      payment_date: e.payment_date || '',
      status: e.status || 'pending',
      bank_account_id: e.bank_account_id || activeAccount?.id || '',
      is_recurring: Boolean(e.recurrence_group_id),
      installments_count: e.total_installments ? String(e.total_installments) : '12',
      amount_mode: 'per_installment',
    })
    setFile(null)
    setCategoryHighlight(false)
    setExpenseOpen(true)
  }

  const handleSupplierChange = (supplierId: string) => {
    const selectedSupplier = suppliers.find((s) => s.id === supplierId)
    const newCategory = selectedSupplier?.category || ''

    setExpForm((prev) => ({
      ...prev,
      supplier_id: supplierId,
      category: newCategory,
    }))

    if (newCategory) {
      setCategoryHighlight(true)
      setTimeout(() => setCategoryHighlight(false), 1500)
    }
  }

  const confirmDelete = (expense: any) => {
    setExpenseToDelete(expense)
    setDeleteOpen(true)
  }

  const handleDeleteExpense = async () => {
    if (!expenseToDelete) return
    setSaving(true)
    const { error } = await supabase.from('expenses').delete().eq('id', expenseToDelete.id)
    if (error) toast.error(error.message)
    else {
      toast.success('Despesa excluída com sucesso.')
      setDeleteOpen(false)
      setExpenseToDelete(null)
      fetchData()
    }
    setSaving(false)
  }

  const registerTreasuryOutflow = async (expense: any, isNew: boolean = false) => {
    const userResp = await supabase.auth.getUser()
    const userId = userResp.data.user?.id

    const { data: mapped } = await supabase
      .from('mapeamento_movimentacoes')
      .select('id')
      .eq('origem_id', expense.id)
      .maybeSingle()

    if (mapped) {
      if (!isNew) toast.error('Esta operação já foi registrada no caixa')
      return false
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
    if (saldoAtual < Number(expense.amount)) {
      toast.error('Saldo insuficiente para este pagamento')
      return false
    }

    // Garantia estrita: só registra saída no caixa se a despesa estiver efetivamente com status 'paid'
    if (expense.status !== 'paid') {
      return false
    }

    const isSupplier = !!expense.supplier_id
    const supplierName =
      suppliers.find((s) => s.id === expense.supplier_id)?.company_name || 'Desconhecido'

    const resolvedBankId = expense.bank_account_id || activeAccount?.id || null

    const { data: mov, error: movErr } = await supabase
      .from('movimentacoes_caixa')
      .insert({
        tipo: 'saída',
        categoria: isSupplier ? 'fornecedor' : 'despesa',
        descricao: isSupplier
          ? `Pagamento a fornecedor — ${supplierName}`
          : `Despesa — ${expense.description}`,
        valor: Number(expense.amount),
        event_date: expense.payment_date || new Date().toISOString().split('T')[0],
        saldo_anterior: 0,
        saldo_novo: 0,
        referencia_id: isSupplier ? expense.supplier_id : expense.id,
        referencia_tipo: isSupplier ? 'fornecedor' : 'despesa',
        referencia_numero: expense.invoice_file_path ? 'NF' : null,
        user_id: userId,
        bank_account_id: resolvedBankId,
      })
      .select()
      .single()

    if (movErr) {
      toast.error(movErr.message)
      return false
    }

    await supabase.from('mapeamento_movimentacoes').insert({
      movimentacao_caixa_id: mov.id,
      origem_tabela: isSupplier ? 'fornecedores' : 'despesas',
      origem_id: expense.id,
      sincronizado: true,
      user_id: userId,
    })

    toast.success('Pagamento registrado no caixa')
    return true
  }

  // TROCA DE CONTA DE DESPESA = MIGRAÇÃO (nunca duplicação): atualiza a conta
  // dos lançamentos JÁ derivados dessa despesa — espelho contábil de tesouraria
  // (criado pela trigger on_expense_paid, que casa por expense_id) e espelho de
  // caixa (movimentacoes_caixa via mapeamento_movimentacoes). Nenhum lançamento
  // novo é criado: apenas a conta do lançamento existente migra.
  const migrateExpenseBankEntries = async (expenseId: string, newBankAccountId: string | null) => {
    try {
      await (supabase.from('treasury_transactions') as any)
        .update({ bank_account_id: newBankAccountId })
        .eq('expense_id', expenseId)
        .is('deleted_at', null)

      const { data: mappedRows } = await supabase
        .from('mapeamento_movimentacoes')
        .select('movimentacao_caixa_id')
        .eq('origem_id', expenseId)
        .in('origem_tabela', ['despesas', 'fornecedores'])

      const movIds = (mappedRows || []).map((m: any) => m.movimentacao_caixa_id)
      if (movIds.length > 0) {
        await (supabase.from('movimentacoes_caixa') as any)
          .update({ bank_account_id: newBankAccountId })
          .in('id', movIds)
      }
    } catch (err) {
      console.warn('Falha ao migrar conta dos lançamentos da despesa:', err)
    }
  }

  const handleSaveExpense = async () => {
    if (expForm.status === 'paid' && !expForm.id) {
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
      if (saldoAtual < Number(expForm.amount)) {
        return toast.error('Saldo insuficiente para esta despesa')
      }
    }

    setSaving(true)
    let filePath = null

    if (file) {
      const ext = file.name.split('.').pop()
      const fileName = `${Date.now()}.${ext}`
      const { data, error } = await supabase.storage
        .from('operation-docs')
        .upload(`expenses/${fileName}`, file)
      if (error) {
        toast.error('Erro no upload: ' + error.message)
        setSaving(false)
        return
      }
      filePath = data.path
    }

    const finalBankAccountId = expForm.bank_account_id || activeAccount?.id || null

    const payload: any = {
      supplier_id: expForm.supplier_id,
      description: expForm.description,
      category: expForm.category,
      amount: Number(expForm.amount),
      due_date: expForm.due_date,
      status: expForm.status,
      bank_account_id: finalBankAccountId,
    }

    if (expForm.status === 'paid') {
      // A data informada no formulário é SEMPRE a gravada — sem fallback silencioso
      // para hoje (causa de lançamentos registrados no DRE na data de criação).
      // Fallback: vencimento informado (a data que o usuário digitou), por último hoje.
      payload.payment_date =
        expForm.payment_date || expForm.due_date || new Date().toISOString().split('T')[0]
    } else {
      payload.payment_date = null
    }

    if (filePath) {
      payload.invoice_file_path = filePath
    }

    if (expForm.id) {
      const contaAnterior = expenses.find((e) => e.id === expForm.id)?.bank_account_id || null
      const { error } = await supabase.from('expenses').update(payload).eq('id', expForm.id)
      if (error) toast.error(error.message)
      else {
        // A conta mudou? Migra os lançamentos derivados para a nova conta em vez
        // de deixá-los na antiga (que era lido como "lançamento novo na BNK" +
        // "lançamento antigo na Principal" — a duplicação relatada).
        if ((contaAnterior || null) !== (finalBankAccountId || null)) {
          await migrateExpenseBankEntries(expForm.id, finalBankAccountId)
        }
        if (expForm.status === 'paid') {
          const expense = {
            ...expForm,
            id: expForm.id,
            amount: Number(expForm.amount),
            bank_account_id: finalBankAccountId,
          }
          await registerTreasuryOutflow(expense, false)
        }
        toast.success('Despesa atualizada com sucesso.')
        setExpenseOpen(false)
        fetchData()
      }
    } else if (expForm.is_recurring) {
      // LANÇAMENTO DE DESPESA RECORRENTE
      const numInstallments = parseInt(expForm.installments_count, 10)
      if (isNaN(numInstallments) || numInstallments < 2 || numInstallments > 60) {
        toast.error('Informe uma quantidade de parcelas válida (entre 2 e 60).')
        setSaving(false)
        return
      }

      const rawAmount = Number(expForm.amount)
      if (isNaN(rawAmount) || rawAmount <= 0) {
        toast.error('Informe um valor válido.')
        setSaving(false)
        return
      }

      const recurrenceGroupId = crypto.randomUUID()
      const schedule = generateRecurringInstallments({
        baseDescription: expForm.description,
        startDate: expForm.due_date,
        installmentsCount: numInstallments,
        amountMode: expForm.amount_mode,
        amount: rawAmount,
      })

      const todayISOString = new Date().toISOString().split('T')[0]
      const rowsToInsert = schedule.map((item) => {
        const isFirst = item.installmentNumber === 1
        // A 1ª parcela só herda 'paid' se foi marcada paga E o vencimento for hoje ou passado.
        // Se a data programada for futura, a parcela recorrente nasce 'pending' com payment_date = null.
        const shouldBePaid = isFirst && expForm.status === 'paid' && item.dueDate <= todayISOString
        const row: any = {
          supplier_id: expForm.supplier_id,
          description: item.fullDescription,
          category: expForm.category,
          amount: item.amount,
          due_date: item.dueDate,
          status: shouldBePaid ? 'paid' : 'pending',
          bank_account_id: finalBankAccountId,
          recurrence_group_id: recurrenceGroupId,
          installment_number: item.installmentNumber,
          total_installments: item.totalInstallments,
        }

        if (shouldBePaid) {
          row.payment_date = expForm.payment_date || item.dueDate || todayISOString
        } else {
          row.payment_date = null
        }

        if (filePath && item.installmentNumber === 1) {
          row.invoice_file_path = filePath
        }

        return row
      })

      const { data: insertedRows, error: insertError } = await supabase
        .from('expenses')
        .insert(rowsToInsert)
        .select('*, suppliers(company_name)')

      if (insertError) {
        toast.error('Erro ao lançar grupo recorrente: ' + insertError.message)
      } else {
        // Se a 1ª parcela foi efetivamente gravada como paga (vencimento hoje ou passado), registra o outflow no Livro Caixa
        if (insertedRows && insertedRows.length > 0) {
          const firstRow =
            insertedRows.find((r: any) => r.installment_number === 1) || insertedRows[0]
          if (firstRow && firstRow.status === 'paid') {
            await registerTreasuryOutflow(firstRow, true)
          }
        }

        // Registrar trilha de auditoria para o lançamento do grupo recorrente
        try {
          const userResp = await supabase.auth.getUser()
          const totalCalculated = schedule.reduce((sum, s) => sum + s.amount, 0)
          await (supabase.from('audit_logs') as any).insert({
            user_id: userResp.data.user?.id || null,
            action: 'CREATE_RECURRING_EXPENSE_GROUP',
            entity_type: 'expenses',
            entity_id: recurrenceGroupId,
            details: {
              recurrence_group_id: recurrenceGroupId,
              supplier_id: expForm.supplier_id,
              supplier_name:
                suppliers.find((s) => s.id === expForm.supplier_id)?.company_name || 'Desconhecido',
              description: expForm.description,
              category: expForm.category,
              installments_count: numInstallments,
              amount_mode: expForm.amount_mode,
              input_amount: rawAmount,
              total_group_amount: Number(totalCalculated.toFixed(2)),
              first_due_date: expForm.due_date,
              last_due_date: schedule[schedule.length - 1]?.dueDate,
              first_installment_paid: expForm.status === 'paid',
            },
          })
        } catch (auditErr) {
          console.warn('Falha ao gravar audit_log de despesa recorrente:', auditErr)
        }

        toast.success(
          `Despesa recorrente lançada com sucesso (${numInstallments} parcelas geradas).`,
        )
        setExpenseOpen(false)
        fetchData()
      }
    } else {
      const { data: newExp, error } = await supabase
        .from('expenses')
        .insert(payload)
        .select(
          '*, suppliers(company_name), company_bank_accounts(id, bank_name, branch, account_number, is_active)',
        )
        .single()
      if (error) toast.error(error.message)
      else {
        if (expForm.status === 'paid' && newExp) {
          await registerTreasuryOutflow(newExp, true)
        }
        toast.success('Despesa cadastrada com sucesso.')
        setExpenseOpen(false)
        fetchData()
      }
    }
    setSaving(false)
  }

  const handleMarkPaid = async (id: string) => {
    if (isReadOnly) return
    const expense = expenses.find((e) => e.id === id)
    if (!expense) return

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
    if (saldoAtual < expense.amount) {
      return toast.error('Saldo insuficiente para este pagamento')
    }

    const { data: mapped } = await supabase
      .from('mapeamento_movimentacoes')
      .select('id')
      .eq('origem_id', id)
      .maybeSingle()
    if (mapped) {
      return toast.error('Esta operação já foi registrada no caixa')
    }

    const resolvedBankId = expense.bank_account_id || activeAccount?.id || null
    const { error } = await supabase
      .from('expenses')
      .update({
        status: 'paid',
        payment_date: new Date().toISOString().split('T')[0],
        bank_account_id: resolvedBankId,
      })
      .eq('id', id)

    if (error) {
      toast.error(error.message)
    } else {
      await registerTreasuryOutflow({ ...expense, bank_account_id: resolvedBankId }, false)
      toast.success('Despesa marcada como paga.')
      fetchData()
    }
  }

  if (loading)
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )

  return (
    <div className="space-y-6 max-w-6xl mx-auto animate-fade-in-up pb-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Gestão de Fornecedores e Despesas</h1>
        <p className="text-muted-foreground">
          Cadastre fornecedores e lance notas fiscais para o contas a pagar.
        </p>
      </div>

      <Tabs defaultValue="expenses" className="w-full">
        <TabsList className="mb-6 grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="expenses" className="flex items-center gap-2">
            <Receipt className="w-4 h-4" /> Despesas & NFs
          </TabsTrigger>
          <TabsTrigger value="suppliers" className="flex items-center gap-2">
            <Users className="w-4 h-4" /> Fornecedores
          </TabsTrigger>
        </TabsList>

        <TabsContent value="expenses">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <CardTitle>Lançamentos (Contas a Pagar)</CardTitle>
                <p className="text-xs text-muted-foreground mt-1">
                  Despesas simples e parcelas de despesas recorrentes agendadas no contas a pagar.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isReadOnly && (
                  <Button onClick={handleNewExpense}>
                    <Plus className="w-4 h-4 mr-2" /> Nova Despesa
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Filtros rápidos: Todas, Apenas Recorrentes, Apenas Simples */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-muted/40 rounded-lg border text-sm">
                <div className="flex items-center gap-2">
                  <Filter className="w-4 h-4 text-muted-foreground" />
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Filtro por Tipo:
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant={recurrenceFilter === 'all' ? 'default' : 'outline'}
                      size="sm"
                      className="h-7 text-xs px-2.5"
                      onClick={() => {
                        setRecurrenceFilter('all')
                        setSelectedGroupFilter('all')
                      }}
                    >
                      Todas ({expenses.length})
                    </Button>
                    <Button
                      variant={recurrenceFilter === 'recurring' ? 'default' : 'outline'}
                      size="sm"
                      className="h-7 text-xs px-2.5 flex items-center gap-1"
                      onClick={() => setRecurrenceFilter('recurring')}
                    >
                      <Repeat className="w-3 h-3 text-indigo-500" />
                      Recorrentes ({expenses.filter((e) => Boolean(e.recurrence_group_id)).length})
                    </Button>
                    <Button
                      variant={recurrenceFilter === 'single' ? 'default' : 'outline'}
                      size="sm"
                      className="h-7 text-xs px-2.5"
                      onClick={() => {
                        setRecurrenceFilter('single')
                        setSelectedGroupFilter('all')
                      }}
                    >
                      Avulsas ({expenses.filter((e) => !e.recurrence_group_id).length})
                    </Button>
                  </div>
                </div>

                {/* Busca por fornecedor (combina com os filtros acima) */}
                <div className="relative w-full sm:w-[240px]">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Buscar por fornecedor..."
                    value={supplierSearch}
                    onChange={(e) => setSupplierSearch(e.target.value)}
                    className="pl-8"
                  />
                </div>

                {/* Filtro por grupo recorrente se houver grupos */}
                {recurrenceFilter === 'recurring' && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-muted-foreground">Grupo:</span>
                    <Select value={selectedGroupFilter} onValueChange={setSelectedGroupFilter}>
                      <SelectTrigger className="h-7 text-xs w-[220px]">
                        <SelectValue placeholder="Todos os grupos" />
                      </SelectTrigger>
                      <SelectContent className="z-[9999]">
                        <SelectItem value="all">Todos os grupos recorrentes</SelectItem>
                        {Array.from(
                          new Set(
                            expenses
                              .filter((e) => Boolean(e.recurrence_group_id))
                              .map((e) => e.recurrence_group_id),
                          ),
                        ).map((gid) => {
                          const sample = expenses.find((e) => e.recurrence_group_id === gid)
                          const baseTitle =
                            sample?.description?.split(' — Parcela')[0] || 'Despesa Recorrente'
                          return (
                            <SelectItem key={gid} value={gid}>
                              {baseTitle} ({sample?.total_installments || '?'}x)
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {/* Tabela de despesas */}
              {(() => {
                const displayedExpenses = expenses.filter((e) => {
                  if (recurrenceFilter === 'recurring') {
                    if (!e.recurrence_group_id) return false
                    if (
                      selectedGroupFilter !== 'all' &&
                      e.recurrence_group_id !== selectedGroupFilter
                    ) {
                      return false
                    }
                    return true
                  }
                  if (recurrenceFilter === 'single') {
                    return !e.recurrence_group_id
                  }
                  // Busca por fornecedor: case-insensitive e sem acentos,
                  // com null guard (fornecedor pode vir nulo na despesa)
                  if (supplierSearch.trim()) {
                    const b = normalizeText(supplierSearch)
                    const supplierName = e.suppliers?.company_name ?? ''
                    if (!normalizeText(supplierName).includes(b)) return false
                  }
                  return true
                })

                return (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Descrição</TableHead>
                        <TableHead>Fornecedor</TableHead>
                        <TableHead>Conta Bancária</TableHead>
                        <TableHead>Categoria</TableHead>
                        <TableHead>Vencimento</TableHead>
                        <TableHead>Valor</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {displayedExpenses.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="font-medium">
                            <div className="flex flex-col gap-1">
                              <span className="text-foreground">{e.description}</span>
                              {e.recurrence_group_id && (
                                <div className="flex items-center gap-1.5">
                                  <Badge
                                    variant="outline"
                                    className="w-fit text-[10px] px-1.5 py-0 bg-indigo-50 text-indigo-700 border-indigo-200 flex items-center gap-1 font-medium"
                                  >
                                    <Repeat className="w-2.5 h-2.5" />
                                    {e.installment_number && e.total_installments
                                      ? `Recorrente: ${e.installment_number}/${e.total_installments}`
                                      : 'Recorrente'}
                                  </Badge>
                                  {recurrenceFilter !== 'recurring' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRecurrenceFilter('recurring')
                                        setSelectedGroupFilter(e.recurrence_group_id)
                                      }}
                                      className="text-[10px] text-muted-foreground hover:text-indigo-600 underline"
                                      title="Filtrar todas as parcelas deste grupo"
                                    >
                                      ver grupo
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>{e.suppliers?.company_name}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {e.company_bank_accounts ? (
                              <div className="flex flex-col">
                                <span className="font-medium text-foreground">
                                  {e.company_bank_accounts.bank_name}
                                </span>
                                <span className="text-[11px] text-muted-foreground font-mono">
                                  {e.company_bank_accounts.branch
                                    ? `${e.company_bank_accounts.branch} / `
                                    : ''}
                                  {e.company_bank_accounts.account_number}
                                  {e.company_bank_accounts.is_active && (
                                    <span className="ml-1 text-[10px] text-emerald-600 font-semibold">
                                      (Principal)
                                    </span>
                                  )}
                                </span>
                              </div>
                            ) : (
                              <span className="text-muted-foreground italic text-xs">
                                Conta Principal
                              </span>
                            )}
                          </TableCell>
                          <TableCell>{e.category}</TableCell>
                          <TableCell>{formatDate(e.due_date)}</TableCell>
                          <TableCell>
                            R${' '}
                            {Number(e.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell>
                            <span
                              className={`px-2 py-1 rounded text-xs ${e.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}
                            >
                              {e.status === 'paid' ? 'Pago' : 'Pendente'}
                            </span>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              {e.status === 'pending' && !isReadOnly && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleMarkPaid(e.id)}
                                  className="text-emerald-600 px-2"
                                  title="Baixar esta parcela"
                                >
                                  <CheckCircle className="w-4 h-4" />
                                </Button>
                              )}
                              {e.invoice_file_path && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    window.open(
                                      `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/operation-docs/${e.invoice_file_path}`,
                                      '_blank',
                                    )
                                  }
                                  className="px-2"
                                  title="Ver Anexo"
                                >
                                  <FileUp className="w-4 h-4" />
                                </Button>
                              )}
                              {!isReadOnly && (isAdmin || e.status === 'pending') && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleEditExpense(e)}
                                    className="px-2 text-blue-600 hover:text-blue-700"
                                    title="Editar"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => confirmDelete(e)}
                                    className="px-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                                    title="Excluir"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                      {displayedExpenses.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                            Nenhuma despesa encontrada para o filtro selecionado.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                )
              })()}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="suppliers">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Fornecedores Homologados</CardTitle>
              {!isReadOnly && (
                <Button onClick={handleNewSupplier}>
                  <Plus className="w-4 h-4 mr-2" /> Novo Fornecedor
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Razão Social</TableHead>
                    <TableHead>CNPJ / CPF</TableHead>
                    <TableHead>Categoria</TableHead>
                    <TableHead>Contato</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Telefone</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suppliers.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium">{s.company_name}</TableCell>
                      <TableCell>
                        {(() => {
                          const doc = onlyDigits(s.document_number)
                          if (doc.length === 11) return maskCpf(doc)
                          if (doc.length === 14) return maskCnpj(doc)
                          return s.document_number || '-'
                        })()}
                      </TableCell>
                      <TableCell>{s.category || '-'}</TableCell>
                      <TableCell>{s.contact_name || '-'}</TableCell>
                      <TableCell>{s.email || '-'}</TableCell>
                      <TableCell>{s.phone || '-'}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          {!isReadOnly && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleEditSupplier(s)}
                              className="px-2 text-blue-600 hover:text-blue-700"
                              title="Editar Fornecedor"
                            >
                              <Pencil className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {suppliers.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                        Nenhum fornecedor cadastrado.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog
        open={supplierOpen}
        onOpenChange={(open) => {
          setSupplierOpen(open)
          if (!open) setEditingSupplierId(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingSupplierId ? 'Editar Fornecedor' : 'Cadastrar Fornecedor'}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label>Razão Social *</Label>
              <Input
                value={supForm.company_name}
                onChange={(e) => setSupForm({ ...supForm, company_name: e.target.value })}
                placeholder="Nome da empresa ou fornecedor"
              />
            </div>
            <div className="space-y-2">
              <Label>CNPJ / CPF</Label>
              <Input
                value={supForm.document_number}
                onChange={(e) => {
                  const val = e.target.value
                  const digits = onlyDigits(val)
                  let formatted = val
                  if (digits.length <= 11) {
                    formatted = maskCpf(digits)
                  } else {
                    formatted = maskCnpj(digits)
                  }
                  setSupForm({ ...supForm, document_number: formatted })
                }}
                onBlur={() => {
                  const docDigits = onlyDigits(supForm.document_number)
                  if (!docDigits) return
                  if (docDigits.length === 11 && !validateCpf(docDigits)) {
                    toast.error('CPF inválido. Verifique os dígitos verificadores.')
                  } else if (docDigits.length === 14 && !validateCnpj(docDigits)) {
                    toast.error('CNPJ inválido. Verifique os dígitos verificadores.')
                  } else if (docDigits.length !== 11 && docDigits.length !== 14) {
                    toast.error(
                      'Documento incompleto (deve ter 11 dígitos para CPF ou 14 para CNPJ).',
                    )
                  }
                }}
                placeholder="00.000.000/0000-00 ou 000.000.000-00"
              />
            </div>
            <div className="space-y-2">
              <Label>Contato / Responsável</Label>
              <Input
                placeholder="Nome do contato ou responsável"
                value={supForm.contact_name}
                onChange={(e) => setSupForm({ ...supForm, contact_name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label>Categoria Principal</Label>
              <Input
                placeholder="Ex: Tecnologia, Jurídico..."
                value={supForm.category}
                onChange={(e) => setSupForm({ ...supForm, category: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Email</Label>
                <Input
                  type="email"
                  value={supForm.email}
                  onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                  placeholder="contato@empresa.com"
                />
              </div>
              <div className="space-y-2">
                <Label>Telefone</Label>
                <Input
                  value={supForm.phone}
                  onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
                  placeholder="(00) 00000-0000"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setSupplierOpen(false)
                setEditingSupplierId(null)
              }}
            >
              Cancelar
            </Button>
            <Button onClick={handleSaveSupplier} disabled={saving}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {editingSupplierId ? 'Salvar Alterações' : 'Salvar Fornecedor'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={expenseOpen} onOpenChange={setExpenseOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {expForm.id
                ? 'Editar Despesa'
                : expForm.is_recurring
                  ? 'Lançar Despesa Recorrente'
                  : 'Lançar Despesa / NF'}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-3">
            {/* Opção de Despesa Recorrente (visível apenas em novos lançamentos) */}
            {!expForm.id && (
              <div className="flex items-center justify-between p-3 rounded-lg border bg-muted/30">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center">
                    <Repeat className="w-4 h-4" />
                  </div>
                  <div>
                    <Label
                      htmlFor="is-recurring-switch"
                      className="text-sm font-semibold cursor-pointer"
                    >
                      Despesa recorrente
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Repete no mesmo dia dos meses subsequentes com N parcelas mensais.
                    </p>
                  </div>
                </div>
                <Switch
                  id="is-recurring-switch"
                  checked={expForm.is_recurring}
                  onCheckedChange={(checked) =>
                    setExpForm((prev) => ({ ...prev, is_recurring: checked }))
                  }
                />
              </div>
            )}

            <div className="space-y-2">
              <Label>Fornecedor *</Label>
              <Select value={expForm.supplier_id || undefined} onValueChange={handleSupplierChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o fornecedor" />
                </SelectTrigger>
                <SelectContent className="z-[9999] relative" side="bottom">
                  {suppliers?.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.company_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Descrição Base *</Label>
              <Input
                value={expForm.description}
                onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
                placeholder={
                  expForm.is_recurring
                    ? 'Ex.: Licença de Software / Aluguel do Escritório'
                    : 'Ex.: Serviço de TI'
                }
              />
              {expForm.is_recurring && (
                <p className="text-[11px] text-muted-foreground">
                  Cada parcela receberá automaticamente o sufixo: &ldquo;— Parcela X/
                  {expForm.installments_count}&rdquo;.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2 relative">
                <Label>Categoria</Label>
                <Input
                  value={expForm.category}
                  onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                  placeholder="Ex.: Tecnologia, Administrativo..."
                  className={cn(
                    'transition-all duration-500',
                    categoryHighlight
                      ? 'ring-2 ring-primary ring-offset-1 bg-primary/5 border-primary'
                      : '',
                  )}
                />
                {categoryHighlight && (
                  <span className="absolute right-2 top-[34px] flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-primary"></span>
                  </span>
                )}
              </div>

              <div className="space-y-2">
                <Label>Vencimento da 1ª Parcela *</Label>
                <Input
                  type="date"
                  value={expForm.due_date}
                  onChange={(e) => setExpForm({ ...expForm, due_date: e.target.value })}
                />
              </div>
            </div>

            {/* Configurações específicas de recorrência */}
            {expForm.is_recurring && !expForm.id && (
              <div className="p-3.5 rounded-lg border border-indigo-100 bg-indigo-50/40 space-y-3">
                <div className="flex items-center gap-2 text-indigo-950 font-medium text-xs">
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  Configuração das Parcelas Recorrentes
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Quantidade de Parcelas (Meses) *</Label>
                    <Input
                      type="number"
                      min="2"
                      max="60"
                      value={expForm.installments_count}
                      onChange={(e) =>
                        setExpForm((prev) => ({ ...prev, installments_count: e.target.value }))
                      }
                      placeholder="Ex: 12"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Como deseja informar o valor?</Label>
                    <Select
                      value={expForm.amount_mode}
                      onValueChange={(v: 'per_installment' | 'total') =>
                        setExpForm((prev) => ({ ...prev, amount_mode: v }))
                      }
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-[9999]">
                        <SelectItem value="per_installment">Valor por Parcela (R$/mês)</SelectItem>
                        <SelectItem value="total">
                          Valor Total do Contrato (Dividir em N)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">
                    {expForm.amount_mode === 'per_installment'
                      ? 'Valor de Cada Parcela (R$) *'
                      : 'Valor Total do Grupo (R$) *'}
                  </Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={expForm.amount}
                    onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                    placeholder="0,00"
                  />
                </div>

                {/* Resumo/Demonstrativo em tempo real */}
                {(() => {
                  const n = parseInt(expForm.installments_count, 10)
                  const v = Number(expForm.amount)
                  if (!n || n <= 0 || !v || v <= 0 || !expForm.due_date) {
                    return (
                      <p className="text-[11px] text-muted-foreground italic">
                        Preencha a data de vencimento, parcelas e valor para visualizar o
                        cronograma.
                      </p>
                    )
                  }

                  const preview = generateRecurringInstallments({
                    baseDescription: expForm.description || 'Despesa',
                    startDate: expForm.due_date,
                    installmentsCount: n,
                    amountMode: expForm.amount_mode,
                    amount: v,
                  })

                  const totalSum = preview.reduce((acc, p) => acc + p.amount, 0)
                  const samplePerInstallment = preview[0]?.amount || 0

                  return (
                    <div className="space-y-2 pt-2 border-t border-indigo-200/60">
                      <div className="flex flex-wrap items-center justify-between text-xs gap-2">
                        <div>
                          <span className="text-muted-foreground">Valor por parcela: </span>
                          <strong className="text-indigo-900">
                            R${' '}
                            {samplePerInstallment.toLocaleString('pt-BR', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </strong>
                        </div>
                        <div>
                          <span className="text-muted-foreground">Total das {n} parcelas: </span>
                          <strong className="text-indigo-900">
                            R${' '}
                            {totalSum.toLocaleString('pt-BR', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </strong>
                        </div>
                      </div>

                      {/* Lista resumida de datas das parcelas */}
                      <div className="rounded border bg-background/80 p-2 text-[11px] max-h-36 overflow-y-auto space-y-1">
                        <div className="font-semibold text-muted-foreground mb-1 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-indigo-500" />
                          Cronograma Previsto (mesmo dia ou último dia de cada mês):
                        </div>
                        {preview.slice(0, 6).map((item) => (
                          <div key={item.installmentNumber} className="flex justify-between py-0.5">
                            <span className="text-foreground">
                              {item.installmentNumber}ª: {formatDate(item.dueDate)}
                            </span>
                            <span className="font-mono text-muted-foreground">
                              R${' '}
                              {item.amount.toLocaleString('pt-BR', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                        ))}
                        {preview.length > 6 && (
                          <div className="text-muted-foreground text-center py-0.5 italic">
                            ... e mais {preview.length - 6} parcelas subsequentes até{' '}
                            {formatDate(preview[preview.length - 1].dueDate)}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })()}
              </div>
            )}

            {/* Campo de valor caso NÃO seja recorrente */}
            {(!expForm.is_recurring || expForm.id) && (
              <div className="space-y-2">
                <Label>Valor (R$) *</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={expForm.amount}
                  onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                  placeholder="0,00"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{expForm.is_recurring ? 'Status da 1ª Parcela' : 'Status'}</Label>
                <Select
                  value={expForm.status}
                  onValueChange={(v) =>
                    setExpForm((prev) => ({
                      ...prev,
                      status: v,
                      // Ao marcar como Pago, se o usuário ainda não informou a data
                      // de pagamento, sugere o vencimento (evita nascer vazia e cair
                      // no fallback para hoje no save).
                      payment_date:
                        v === 'paid' && !prev.payment_date
                          ? prev.due_date || prev.payment_date
                          : prev.payment_date,
                    }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="z-[9999] relative" side="bottom">
                    <SelectItem value="pending">Pendente</SelectItem>
                    <SelectItem value="paid">Pago</SelectItem>
                  </SelectContent>
                </Select>
                {expForm.is_recurring && (
                  <p className="text-[11px] text-muted-foreground">
                    As parcelas 2 em diante serão criadas como &ldquo;Pendente&rdquo; para baixa
                    mensal futura.
                  </p>
                )}
              </div>

              {expForm.status === 'paid' && (
                <div className="space-y-2 animate-fade-in">
                  <Label htmlFor="expense-payment-date">
                    {expForm.is_recurring ? 'Data de Pagamento (1ª parcela)' : 'Data do Pagamento'}
                  </Label>
                  <Input
                    id="expense-payment-date"
                    type="date"
                    value={expForm.payment_date}
                    onChange={(e) => setExpForm({ ...expForm, payment_date: e.target.value })}
                    required
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Data real do pagamento — pode ser retroativa (ex.: pagamento antigo registrado
                    hoje). O extrato de caixa e os saldos mensais posicionam o lançamento nessa
                    data.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Anexar Nota Fiscal / Contrato (PDF/XML)</Label>
              <Input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </div>

            <CompanyBankAccountSelect
              value={expForm.bank_account_id}
              onChange={(bankId) => setExpForm((prev) => ({ ...prev, bank_account_id: bankId }))}
              label="Conta Bancária de Saída"
              required={accounts.length > 0}
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setExpenseOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleSaveExpense}
              disabled={saving || !expForm.supplier_id || !expForm.amount || !expForm.due_date}
            >
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {expForm.id
                ? 'Salvar Alterações'
                : expForm.is_recurring
                  ? `Gerar ${expForm.installments_count || ''} Parcelas Recorrentes`
                  : 'Salvar Despesa'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excluir Despesa</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p>
              Tem certeza que deseja excluir a despesa{' '}
              <strong>{expenseToDelete?.description}</strong>?
            </p>
            {expenseToDelete?.status === 'paid' ? (
              <div className="mt-4 p-3 bg-amber-50 text-amber-900 border border-amber-200 rounded-md flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-semibold mb-1">Impacto na Tesouraria</p>
                  <p>
                    Esta despesa já está paga. A exclusão removerá o lançamento correspondente na
                    Tesouraria (via estorno automático),{' '}
                    <strong>
                      aumentando o saldo atual em R${' '}
                      {Number(expenseToDelete?.amount).toLocaleString('pt-BR', {
                        minimumFractionDigits: 2,
                      })}
                    </strong>
                    .
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-4 text-sm text-muted-foreground">
                Esta despesa está pendente. Não haverá impacto no saldo da tesouraria.
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleDeleteExpense} disabled={saving}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Confirmar Exclusão
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
