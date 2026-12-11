import { useCallback, useEffect, useState } from 'react'
import { ArrowUpRight, CreditCard, RefreshCw, ShieldCheck } from 'lucide-react'
import type { BillingInvoice } from '../../contracts/billing'
import { checkoutBilling, fetchBilling, openBillingPortal, reconcileBilling } from './billing'
import { useFlow } from './context'
import { Button, DataTable, DefinitionList, Metric, Notice, PageHeader, Panel, Pill } from './ui'
import type { BillingWorkspaceView } from '../../contracts/billing'

function invoiceAmount(invoice: BillingInvoice) {
  try {
    const formatter = new Intl.NumberFormat('en', { style: 'currency', currency: invoice.currency.toUpperCase() })
    const minorUnitDivisor = 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2)
    return formatter.format(invoice.amountDue / minorUnitDivisor)
  } catch { return `${invoice.amountDue} minor units ${invoice.currency.toUpperCase()}` }
}
function dateLabel(value: string | null) { return value ? new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(value)) : 'Not observed' }

export function BillingPage() {
  const { notify } = useFlow()
  const [billing, setBilling] = useState<BillingWorkspaceView | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try { setBilling(await fetchBilling()); setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Billing evidence is unavailable') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const redirect = async (kind: 'portal' | `checkout:${string}`) => {
    setWorking(kind)
    try {
      const result = kind === 'portal' ? await openBillingPortal() : await checkoutBilling(kind.slice('checkout:'.length))
      window.location.assign(result.url)
    } catch (reason) { notify(reason instanceof Error ? reason.message : 'Provider session could not be created'); setWorking('') }
  }
  const reconcile = async () => {
    setWorking('reconcile')
    try { setBilling(await reconcileBilling()); notify('Independent provider readback completed for observed subscriptions') }
    catch (reason) { notify(reason instanceof Error ? reason.message : 'Provider reconciliation is unavailable') }
    finally { setWorking('') }
  }

  const subscription = billing?.subscriptions[0]
  const paid = billing?.invoices.filter(invoice => invoice.collectionState === 'paid').length ?? 0
  const failed = billing?.invoices.filter(invoice => invoice.collectionState === 'payment_failed').length ?? 0
  const reconciled = billing?.subscriptions.filter(item => item.reconciliationState === 'matched').length ?? 0
  const pageState = billing?.state === 'not_configured' ? 'required' : billing?.state === 'unavailable' ? 'unavailable' : billing?.state === 'pending' ? 'declared' : 'observed'

  return <div className="flow-page">
    <PageHeader eyebrow="Billing and usage" title="Payment evidence, separated from access" description="Provider-hosted subscription management with signed events, tenant-scoped projections, and independent provider readback." actions={<><Button onClick={() => void load()} disabled={loading}><RefreshCw size={14} />Refresh evidence</Button>{billing?.configuration.readback && <Button variant="primary" onClick={() => void reconcile()} disabled={working === 'reconcile' || !billing.subscriptions.length}><ShieldCheck size={14} />{working === 'reconcile' ? 'Reading provider' : 'Reconcile provider'}</Button>}</>} />
    <Notice title="Checkout is not entitlement" tone={billing?.entitlement.state === 'active' || billing?.entitlement.state === 'trialing' ? 'info' : 'warning'}>A browser return, checkout response, or AI proposal never grants access. Entitlement follows verified provider evidence and subscription readback. Payment does not unlock unsupported product capabilities.</Notice>
    {error && <Notice tone="denied" title="Billing evidence unavailable">{error}. No sample subscription or invoice is substituted.</Notice>}
    {loading && !billing ? <Panel title="Observing billing state" state="declared"><p>Reading authoritative workspace billing records…</p></Panel> : billing && <>
      {billing.state === 'not_configured' && <Notice tone="warning" title="Configuration required">{billing.notice}</Notice>}
      <div className="metric-grid">
        <Metric label="Subscription" value={subscription?.status ?? 'Not observed'} note={subscription?.planKey ?? 'No configured plan observed'} source="Verified provider events" />
        <Metric label="Entitlement" value={billing.entitlement.state} note={billing.entitlement.reason} source="Tenant-scoped projection" />
        <Metric label="Collection" value={billing.invoices.length ? `${paid} paid · ${failed} failed` : 'Not observed'} note="Invoice state is not subscription state" source="Signed invoice events" />
        <Metric label="Reconciliation" value={billing.subscriptions.length ? `${reconciled}/${billing.subscriptions.length} matched` : 'Not observed'} note="Independent subscription readback" source="Provider API evidence" />
      </div>
      <Panel title="Workspace subscription" meta={`${billing.provider} · ${billing.persistence} persistence`} state={pageState}>
        <DefinitionList items={[
          ['Provider customer', billing.customer?.externalCustomerId ?? 'Not observed'],
          ['Plan key', subscription?.planKey ?? 'Not observed'],
          ['Subscription status', <Pill>{subscription?.status ?? 'not observed'}</Pill>],
          ['Current period', subscription ? `${dateLabel(subscription.currentPeriodStart)} → ${dateLabel(subscription.currentPeriodEnd)}` : 'Not observed'],
          ['Entitlement', <Pill>{billing.entitlement.state}</Pill>],
          ['Readback', <Pill>{subscription?.reconciliationState ?? 'not observed'}</Pill>],
        ]} />
        <div className="button-row">
          {billing.configuration.planKeys.map(planKey => <Button key={planKey} variant="primary" disabled={!billing.configuration.checkout || Boolean(working)} onClick={() => void redirect(`checkout:${planKey}`)}><CreditCard size={14} />{working === `checkout:${planKey}` ? 'Creating checkout' : `Checkout · ${planKey}`}</Button>)}
          {billing.provider === 'stripe' && <Button disabled={!billing.configuration.portal || !billing.customer || Boolean(working)} onClick={() => void redirect('portal')}>{working === 'portal' ? 'Opening portal' : 'Manage payment and invoices'}<ArrowUpRight size={14} /></Button>}
        </div>
        {!billing.configuration.planKeys.length && <p>No server-approved plan-to-provider-plan mapping is configured. No public price is inferred.</p>}
        {billing.provider === 'razorpay' && <p>Razorpay hosted subscription links handle mandate authentication. A customer billing portal is not declared for this provider route.</p>}
      </Panel>
      <Panel title="Invoices and collection" meta={`${billing.invoices.length} provider invoices observed`} state={billing.invoices.length ? 'observed' : 'required'}>
        {billing.invoices.length ? <DataTable headers={['Invoice', 'Period', 'Amount', 'Invoice state', 'Collection', 'Evidence']} rows={billing.invoices.map(invoice => [
          invoice.hostedInvoiceUrl ? <a href={invoice.hostedInvoiceUrl} target="_blank" rel="noreferrer">{invoice.externalInvoiceId}<ArrowUpRight size={12} /></a> : invoice.externalInvoiceId,
          `${dateLabel(invoice.periodStart)} → ${dateLabel(invoice.periodEnd)}`,
          invoiceAmount(invoice),
          invoice.status,
          <Pill>{invoice.collectionState}</Pill>,
          'Signed provider event',
        ])} /> : <Notice>No invoice or collection event has been observed for this workspace.</Notice>}
      </Panel>
      <Panel title="Billing audit evidence" meta="Checkout, signed events, collection, entitlement, and readback remain distinct" state={billing.audit.length ? 'observed' : 'required'}>
        {billing.audit.length ? <DataTable headers={['Observed at', 'Action', 'State', 'Actor', 'Correlation']} rows={billing.audit.map(event => [dateLabel(event.createdAt), event.action, <Pill>{event.state}</Pill>, event.actor, <code>{event.correlationId}</code>])} /> : <Notice>No billing audit event has been recorded for this workspace.</Notice>}
      </Panel>
    </>}
  </div>
}
