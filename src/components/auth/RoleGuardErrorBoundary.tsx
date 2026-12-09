import React from 'react'
import { Button } from '@/components/ui/button'
import { AlertTriangle } from 'lucide-react'

interface Props {
  children: React.ReactNode
  /** Nome da rota/tela protegida — exibido na mensagem de erro. */
  label?: string
}

interface State {
  hasError: boolean
  message: string | null
}

/**
 * ErrorBoundary local do RoleGuard: um crash de render na árvore protegida
 * (ex.: valor undefined vindo do motor contábil em /admin/bank-accounts) não
 * derruba o app inteiro nem deixa o guard em spinner eterno — o React
 * desmontaria a árvore e o relatório de runtime mostraria só "RoleGuard".
 * Aqui o erro é capturado, registrado no console (causa real visível) e
 * exibido com opção de tentar novamente. Não altera cálculo nem dados.
 */
export class RoleGuardErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, message: null }

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    // Causa real no console — antes o crash era silencioso e a tela travada
    // no loader do guard.
    console.error(
      `[RoleGuard] Erro de render em ${this.props.label || 'rota protegida'}:`,
      error,
      info.componentStack,
    )
  }

  handleRetry = () => {
    this.setState({ hasError: false, message: null })
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[50vh] w-full items-center justify-center p-6">
          <div className="max-w-md w-full rounded-lg border border-amber-200 bg-amber-50/60 p-6 text-center space-y-3">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" />
            <h2 className="text-lg font-semibold">
              Erro ao renderizar {this.props.label || 'esta tela'}
            </h2>
            <p className="text-sm text-muted-foreground break-words">
              {this.state.message || 'Ocorreu um erro inesperado.'}
            </p>
            <Button variant="outline" onClick={this.handleRetry}>
              Tentar novamente
            </Button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
