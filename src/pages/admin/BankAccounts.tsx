import { useEffect, useState, useMemo, useCallback } from 'react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Landmark,
  Loader2,
  Plus,
  CheckCircle2,
  ArrowRightLeft,
  FileSpreadsheet,
} from 'lucide-react'
import { supabase } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { useAuth } from '@/hooks/use-auth'
import { useAccounting } from '@/hooks/use-accounting'
import { BankTransferModal } from '@/components/admin/BankTransferModal'
import { BankAccountStatement } from '@/components/admin/BankAccountStatement'
import { fetchConsolidatedAccountingLedger } from '@/lib/accounting-ledger'
import type { CompanyBankAccount } from '@/hooks/use-company-bank-accounts'

export default function BankAccounts() {
  const { user, profile, activeRole } = useAuth()
  const [accounts, setAccounts] = useState<CompanyBankAccount[]>([])
  const [balances, setBalances] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<'extrato' | 'cadastros'>('extrato')

  // Livro Caixa unificado
  const {
    data: accountingTransactions,
    loading: loadingAccounting,
    refetch: refetchAccounting,
    runningBalances: accountingRunningBalances,
  } = useAccounting()

  // Saldos oficiais por conta + consolidado, vindos do motor contábil único
  // (fetchConsolidatedAccountingLedger) — mesma fonte do Livro Caixa, DRE, DFC
  // e do Fluxo de Caixa Projetado.
  const [ledgerBalances, setLedgerBalances] = useState<Record<string, number>>({})
  const [ledgerUnassignedNet, setLedgerUnassignedNet] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    fetchConsolidatedAccountingLedger()
      .then((result) => {
        if (!alive) return
        setLedgerBalances(result.balancesByAccount || {})
        setLedgerUnassignedNet(result.unassignedNet ?? null)
      })
      .catch(() => {
        /* diagnostico/saldos são best-effort — fallback para o cálculo local */
      })
    return () => {
      alive = false
    }
  }, [accounts, accountingTransactions])

  // Permissão de escrita (apenas admins e equipe autorizada; não accountant somente-leitura)
  const canWrite = useMemo(() => {
    const isSuperAdmin = profile?.email === 'andersonleandro28@gmail.com'
    const isAdmin =
      profile?.is_admin || profile?.role === 'admin' || activeRole === 'admin' || isSuperAdmin
    const isStaff = profile?.is_staff || profile?.role === 'staff' || activeRole === 'staff'
    const isAccountantOnly =
      (profile?.is_accountant || profile?.role === 'accountant' || activeRole === 'accountant') &&
      !isAdmin
    return (isAdmin || isStaff) && !isAccountantOnly
  }, [profile, activeRole])

  const [formData, setFormData] = useState({
    id: '',
    bank_code: '',
    bank_name: '',
    branch: '',
    account_number: '',
    pix_key: '',
    pix_fee_pf: '0.00',
    pix_fee_pj: '0.00',
    owner_name: '',
    owner_document: '',
    notes: '',
  })

  // Carrega contas cadastradas da securitizadora
  const fetchAccounts = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await supabase
        .from('company_bank_accounts')
        .select('*')
        .order('created_at', { ascending: false })

      if (data) {
        setAccounts(data as CompanyBankAccount[])
      }
    } catch (err) {
      console.error('Erro ao buscar contas:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  // Saldos de cada conta bancária: usam o cálculo do motor contábil único
  // (ledgerBalances) quando disponível. Sem fallback para a conta ativa: os
  // saldos oficiais já cobrem todas as contas cadastradas.
  useEffect(() => {
    if (!accounts.length) {
      setBalances({})
      return
    }
    if (Object.keys(ledgerBalances).length > 0) {
      setBalances({ ...ledgerBalances })
    }
  }, [accounts, ledgerBalances])

  // Diagnóstico do saldo (console do navegador): decomposição COMPLETA do saldo
  // por conta × FONTE (tesouraria por tipo de referência, movimentações de caixa,
  // boletos CCB, despesas, operações, resgates, aquisições, captações) + líquido
  // NÃO atribuído a conta alguma (créditos manuais de tesouraria sem conta).
  // NÃO altera saldo algum — serve para conferir em números a regra que reproduz
  // o caixa real de cada conta (BNK Digital: R$ 10.650,77).
  useEffect(() => {
    if (!accounts.length || loadingAccounting) return
    fetchConsolidatedAccountingLedger()
      .then((result) => {
        console.log(
          '[bank-accounts][diagnóstico] líquido por conta × fonte completa:',
          JSON.stringify(result.netByAccountAndRefType, null, 2),
        )
        console.log(
          '[bank-accounts][diagnóstico] saldos por conta:',
          JSON.stringify(result.accountSummaries, null, 2),
        )
        console.log(
          '[bank-accounts][diagnóstico] espelhos automáticos por conta:',
          JSON.stringify(result.bankMirrorNetByAccount, null, 2),
        )
        console.log(
          '[bank-accounts][diagnóstico] líquido sem conta atribuída (não soma em conta alguma):',
          result.unassignedNet,
        )
      })
      .catch(() => {
        /* diagnóstico é best-effort */
      })
  }, [accounts, loadingAccounting])

  useEffect(() => {
    fetchAccounts()
    refetchAccounting()
  }, [fetchAccounts, refetchAccounting])

  const handleRefreshAll = () => {
    fetchAccounts()
    refetchAccounting()
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        ...formData,
        pix_fee_pf: parseFloat(String(formData.pix_fee_pf).replace(',', '.')) || 0,
        pix_fee_pj: parseFloat(String(formData.pix_fee_pj).replace(',', '.')) || 0,
        updated_by: user?.id,
        updated_at: new Date().toISOString(),
      }
      if (formData.id) {
        await supabase
          .from('company_bank_accounts')
          .update(payload as any)
          .eq('id', formData.id)
      } else {
        await supabase.from('company_bank_accounts').insert({ ...payload, id: undefined } as any)
      }
      toast.success('Conta bancária salva com sucesso.')
      setOpen(false)
      handleRefreshAll()
    } catch (err: any) {
      toast.error(err.message || 'Erro ao salvar.')
    } finally {
      setSaving(false)
    }
  }

  const handleSetActive = async (id: string) => {
    try {
      await (supabase.rpc as any)('set_active_bank_account', { p_account_id: id })
      toast.success('Conta ativada com sucesso.')
      handleRefreshAll()
    } catch {
      toast.error('Erro ao ativar conta.')
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto animate-fade-in-up pb-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">
            Painel Admin &gt; Tesouraria
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Contas Bancárias</h1>
          <p className="text-muted-foreground">
            Extratos individuais por conta bancária, saldos em tempo real e transferências internas.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <Button
              onClick={() => setTransferOpen(true)}
              variant="default"
              className="gap-2 bg-primary hover:bg-primary/90"
              disabled={accounts.length < 2}
              title={
                accounts.length < 2
                  ? 'É necessário ter pelo menos 2 contas cadastradas'
                  : 'Transferir saldo entre contas'
              }
            >
              <ArrowRightLeft className="h-4 w-4" /> Nova Transferência
            </Button>
          )}

          {canWrite && (
            <Button
              onClick={() => {
                setFormData({
                  id: '',
                  bank_code: '',
                  bank_name: '',
                  branch: '',
                  account_number: '',
                  pix_key: '',
                  pix_fee_pf: '0.00',
                  pix_fee_pj: '0.00',
                  owner_name: '',
                  owner_document: '',
                  notes: '',
                })
                setOpen(true)
              }}
              variant="outline"
              className="gap-2"
            >
              <Plus className="h-4 w-4" /> Nova Conta
            </Button>
          )}
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as any)}
        className="space-y-4"
      >
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="extrato" className="gap-2">
            <FileSpreadsheet className="w-4 h-4" /> Extrato por Conta
          </TabsTrigger>
          <TabsTrigger value="cadastros" className="gap-2">
            <Landmark className="w-4 h-4" /> Contas Cadastradas ({accounts.length})
          </TabsTrigger>
        </TabsList>

        {/* ABA 1: EXTRATO POR CONTA BANCÁRIA */}
        <TabsContent value="extrato" className="space-y-4">
          <BankAccountStatement
            transactions={accountingTransactions}
            accounts={accounts}
            balances={balances}
            runningBalances={accountingRunningBalances}
            loading={loading || loadingAccounting}
            canWrite={canWrite}
            onRefresh={handleRefreshAll}
          />
        </TabsContent>

        {/* ABA 2: GERENCIAMENTO DE CONTAS CADASTRADAS */}
        <TabsContent value="cadastros" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Landmark className="h-5 w-5 text-primary" /> Contas Cadastradas da Securitizadora
              </CardTitle>
              <CardDescription>
                Apenas uma conta fica definida como principal para recebimentos automáticos dos
                investidores.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Banco</TableHead>
                    <TableHead>Agência / Conta</TableHead>
                    <TableHead>Saldo em Caixa</TableHead>
                    <TableHead>Chave PIX</TableHead>
                    <TableHead>Titularidade</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    {canWrite && <TableHead className="text-right">Ações</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8">
                        <Loader2 className="h-6 w-6 animate-spin mx-auto text-muted-foreground" />
                      </TableCell>
                    </TableRow>
                  ) : accounts.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                        Nenhuma conta cadastrada.
                      </TableCell>
                    </TableRow>
                  ) : (
                    accounts.map((acc) => {
                      const bal = balances[acc.id] ?? 0
                      return (
                        <TableRow key={acc.id}>
                          <TableCell className="font-medium">
                            {acc.bank_code && (
                              <span className="text-muted-foreground mr-2 font-mono text-xs bg-muted px-1.5 py-0.5 rounded">
                                {String(acc.bank_code).padStart(3, '0')}
                              </span>
                            )}
                            {acc.bank_name}
                          </TableCell>
                          <TableCell>
                            {acc.branch || 'S/A'} / {acc.account_number}
                          </TableCell>
                          <TableCell className="font-mono font-semibold">
                            <span className={bal >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                              {new Intl.NumberFormat('pt-BR', {
                                style: 'currency',
                                currency: 'BRL',
                              }).format(bal)}
                            </span>
                          </TableCell>
                          <TableCell>{acc.pix_key || '-'}</TableCell>
                          <TableCell>
                            <div className="text-sm font-medium">{acc.owner_name}</div>
                            <div className="text-xs text-muted-foreground">
                              {acc.owner_document}
                            </div>
                          </TableCell>
                          <TableCell className="text-center">
                            {acc.is_active ? (
                              <Badge className="bg-emerald-500 hover:bg-emerald-600 gap-1">
                                <CheckCircle2 className="h-3 w-3" /> Principal
                              </Badge>
                            ) : (
                              <Badge variant="outline">Secundária</Badge>
                            )}
                          </TableCell>
                          {canWrite && (
                            <TableCell className="text-right space-x-2">
                              {!acc.is_active && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleSetActive(acc.id)}
                                >
                                  Tornar Principal
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setFormData({
                                    ...acc,
                                    bank_code: acc.bank_code || '',
                                    branch: acc.branch || '',
                                    account_number: acc.account_number || '',
                                    pix_key: acc.pix_key || '',
                                    pix_fee_pf: Number(acc.pix_fee_pf ?? 0).toFixed(2),
                                    pix_fee_pj: Number(acc.pix_fee_pj ?? 0).toFixed(2),
                                    owner_name: acc.owner_name || '',
                                    owner_document: acc.owner_document || '',
                                    notes: acc.notes || '',
                                  })
                                  setOpen(true)
                                }}
                              >
                                Editar
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <form onSubmit={handleSave}>
            <DialogHeader>
              <DialogTitle>{formData.id ? 'Editar Conta' : 'Nova Conta Bancária'}</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-4 py-4">
              <div className="space-y-2 col-span-2">
                <Label>Código do Banco (COMPE/FEBRABAN)</Label>
                <Input
                  required
                  type="number"
                  min="1"
                  max="999"
                  placeholder="Ex: 001 (BB), 104 (Caixa), 547 (BNK Digital)"
                  value={formData.bank_code}
                  onChange={(e) => setFormData({ ...formData, bank_code: e.target.value })}
                />
              </div>
              <div className="space-y-2 col-span-2">
                <Label>Instituição Financeira (Banco)</Label>
                <Input
                  required
                  value={formData.bank_name}
                  onChange={(e) => setFormData({ ...formData, bank_name: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Agência</Label>
                <Input
                  value={formData.branch}
                  onChange={(e) => setFormData({ ...formData, branch: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Conta Corrente</Label>
                <Input
                  value={formData.account_number}
                  onChange={(e) => setFormData({ ...formData, account_number: e.target.value })}
                />
              </div>
              <div className="space-y-2 col-span-2">
                <Label>Chave PIX</Label>
                <Input
                  value={formData.pix_key}
                  onChange={(e) => setFormData({ ...formData, pix_key: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Tarifa PIX — Destinatário PF (CPF)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={formData.pix_fee_pf}
                  onChange={(e) => setFormData({ ...formData, pix_fee_pf: e.target.value })}
                />
                <p className="text-[11px] text-muted-foreground">0,00 (não lança tarifa)</p>
              </div>
              <div className="space-y-2">
                <Label>Tarifa PIX — Destinatário PJ (CNPJ)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={formData.pix_fee_pj}
                  onChange={(e) => setFormData({ ...formData, pix_fee_pj: e.target.value })}
                />
                <p className="text-[11px] text-muted-foreground">0,00 (não lança tarifa)</p>
              </div>
              <div className="space-y-2 col-span-2">
                <Label>Nome do Titular</Label>
                <Input
                  required
                  value={formData.owner_name}
                  onChange={(e) => setFormData({ ...formData, owner_name: e.target.value })}
                />
              </div>
              <div className="space-y-2 col-span-2">
                <Label>CNPJ/CPF do Titular</Label>
                <Input
                  required
                  value={formData.owner_document}
                  onChange={(e) => setFormData({ ...formData, owner_document: e.target.value })}
                />
              </div>
              <div className="space-y-2 col-span-2">
                <Label>Observações de Transferência</Label>
                <Input
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Ex: Transferências apenas via TED ou PIX"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Salvar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL DE TRANSFERÊNCIA ENTRE CONTAS BANCÁRIAS */}
      <BankTransferModal
        open={transferOpen}
        onClose={setTransferOpen}
        accounts={accounts}
        balances={balances}
        onSuccess={handleRefreshAll}
      />
    </div>
  )
}
