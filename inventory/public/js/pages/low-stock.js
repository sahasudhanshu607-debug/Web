/** Low Stock Alerts — live watchlist, notification configuration status, delivery log. */

import {
  h,
  svgIcon,
  num,
  money,
  relativeTime,
  dateTimeLabel,
  statusBadge,
} from '../core/dom.js';
import { api } from '../core/api.js';
import { state, emitDataChanged, onDataChanged } from '../core/store.js';
import { setPageChrome, updateLowBadge } from '../core/layout.js';
import {
  emptyState,
  errorText,
  notifyError,
  notifySuccess,
  openModal,
  pageHeader,
  productThumb,
  statTile,
} from '../core/ui.js';

export async function lowStockView({ outlet }) {
  setPageChrome({ title: 'Low Stock Alerts', subtitle: 'Automatic notification status' });

  let data = null;
  const watchHost = h('div', { 'aria-live': 'polite' });
  const configHost = h('div');
  const logHost = h('div');
  const totalsHost = h('div');
  const restockedHost = h('div', { class: 'chips' });

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: 'Low Stock Alerts',
      subtitle: 'Alerts fire automatically when stock drops below a product’s minimum. One message per low-stock episode.',
      actions: [
        h(
          'button',
          { class: 'btn', type: 'button', on: { click: openTestModal } },
          svgIcon('send', 16),
          'Send test message',
        ),
        h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            on: {
              click: async (event) => {
                const button = event.currentTarget;
                button.classList.add('is-loading');
                button.disabled = true;
                try {
                  const result = await api.recheckAlerts();
                  const sent = result.results.filter((r) => r.sent).length;
                  notifySuccess(`Checked ${result.checked} low-stock products · ${sent} new alert${sent === 1 ? '' : 's'} attempted.`, 'Recheck complete');
                  emitDataChanged({ type: 'alerts' });
                  await load();
                } catch (error) {
                  notifyError(errorText(error), 'Recheck failed');
                } finally {
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          svgIcon('refresh', 16),
          'Recheck stock',
        ),
      ],
    }),
    totalsHost,
    h(
      'div',
      { class: 'two-col' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Products below minimum' })), watchHost),
      h('div', { class: 'stack' }, configHost, h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Recently restocked' })), h('div', { class: 'card-body' }, restockedHost))),
    ),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Notification delivery log' }), h('a', { class: 'link-btn small', href: '#/settings' }, 'Configure →')), logHost),
  );

  outlet.replaceChildren(page);

  async function load({ quiet = false } = {}) {
    if (!quiet) watchHost.replaceChildren(h('div', { class: 'card-body' }, Array.from({ length: 3 }, () => h('div', { class: 'skeleton skeleton-line', style: { height: '48px' } }))));
    try {
      data = await api.alerts();
      paint();
      updateLowBadge(data.totals.low);
    } catch (error) {
      watchHost.replaceChildren(emptyState({ icon: 'wifiOff', title: 'Could not load alerts', message: errorText(error), action: h('button', { class: 'btn', on: { click: () => load() } }, 'Retry') }));
    }
  }

  function paint() {
    const { totals, alertSettings } = data;
    totalsHost.replaceChildren(
      h('div', { class: 'stat-grid' },
      statTile({
        label: 'Below minimum',
        value: num(totals.low),
        icon: 'alert',
        tone: totals.low ? 'warn' : 'good',
        foot: h('span', null, totals.pending ? `${totals.pending} pending first alert` : 'All alerts dispatched'),
      }),
      statTile({ label: 'Alerts sent', value: num(totals.sent), icon: 'send', foot: h('span', null, 'Confirmed by provider') }),
      statTile({ label: 'Failed sends', value: num(totals.failed), icon: 'wifiOff', tone: totals.failed ? 'warn' : '', foot: h('span', null, 'Shown below with reason') }),
      statTile({
        label: 'Message channel',
        value: alertSettings.channelLabel.split(' · ')[0],
        icon: 'message',
        foot: h('span', null, alertSettings.configured ? 'Provider configured' : 'Provider not configured'),
      })),
    );

    /* watchlist */
    if (!data.lowStock.length) {
      watchHost.replaceChildren(
        emptyState({
          icon: 'shield',
          title: 'Every product is above its minimum',
          message: 'When stock falls below the minimum, the message is sent to the configured number and appears in this list.',
        }),
      );
    } else {
      watchHost.replaceChildren(
        h(
          'div',
          { class: 'alert-list', style: { padding: '12px' } },
          data.lowStock.map((product) =>
            h(
              'div',
              { class: 'alert-card' },
              h(
                'div',
                { class: 'alert-card-head' },
                productThumb(product, 46),
                h(
                  'div',
                  { style: { 'min-width': '0', flex: '1' } },
                  h('div', { style: { 'font-weight': '600', 'font-size': '14px' }, class: 'truncate', text: product.name }),
                  h('div', { class: 'small muted', text: `${product.producer || 'No producer'} · min ${product.minStock} pcs` }),
                  h('div', { class: 'small', style: { 'margin-top': '2px' } }, h('strong', { style: { color: 'var(--red-700)' }, text: `${product.stock} remaining` }), h('span', { class: 'muted', text: ` · short by ${Math.max(0, product.minStock - product.stock)}` })),
                ),
                statusBadge(product),
              ),
              h(
                'div',
                { class: 'row', style: { 'justify-content': 'space-between' } },
                h(
                  'span',
                  { class: `badge badge--${product.alertActive ? 'amber' : 'neutral'} badge--dotless` },
                  product.alertActive ? 'Alert sent for this episode' : 'Waiting to send / last attempt failed',
                ),
                h(
                  'div',
                  { class: 'row', style: { gap: '6px' } },
                  h('a', { class: 'btn btn--sm', href: `#/product/${product.id}` }, 'Open'),
                  h(
                    'button',
                    {
                      class: 'btn btn--sm',
                      type: 'button',
                      on: { click: () => resendAlert(product) },
                    },
                    svgIcon('send', 14),
                    'Send again',
                  ),
                  h(
                    'button',
                    {
                      class: 'btn btn--sm btn--primary',
                      type: 'button',
                      on: { click: () => restockProduct(product) },
                    },
                    svgIcon('truck', 14),
                    'Restock',
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }

    /* configuration status */
    const channelConfigured = alertSettings.configured && alertSettings.channel !== 'test';
    configHost.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', { text: 'Notification setup' }), h('a', { class: 'link-btn small', href: '#/settings' }, 'Change')),
        h(
          'div',
          { class: 'card-body', style: { display: 'grid', gap: '10px' } },
          channelConfigured
            ? h('div', { class: 'notice notice--success' }, svgIcon('check', 16), h('div', null, h('strong', { text: `${alertSettings.channelLabel} is active. ` }), `Alerts go to ${alertSettings.recipients.join(', ')}.`))
            : h(
                'div',
                { class: 'notice notice--warn' },
                svgIcon('alert', 16),
                h(
                  'div',
                  null,
                  h('strong', { text: 'SMS provider not configured yet. ' }),
                  'Alerts are still recorded (as failed, never as sent). Add an MSG91 or Twilio key in Settings to deliver real messages.',
                ),
              ),
          h(
            'dl',
            { class: 'meta-grid' },
            h('div', null, h('dt', { text: 'Channel' }), h('dd', { text: alertSettings.channelLabel })),
            h('div', null, h('dt', { text: 'Alert number' }), h('dd', { text: alertSettings.recipients.join(', ') })),
            h('div', null, h('dt', { text: 'Alerts enabled' }), h('dd', { text: alertSettings.enabled ? 'Yes' : 'No' })),
            h('div', null, h('dt', { text: 'Default threshold' }), h('dd', { text: `${alertSettings.thresholdDefault} pcs` })),
          ),
          h(
            'div',
            { class: 'field' },
            h('div', { class: 'field-label', text: 'Message that is sent' }),
            h(
              'div',
              { class: 'alert-preview' },
              `LOW STOCK ALERT!\nProduct: ${data.lowStock[0]?.name || '[Product Name]'}\nProducer: ${data.lowStock[0]?.producer || '[Producer Name]'}\nRemaining Stock: ${data.lowStock[0]?.stock ?? 8} Pieces.\nThreshold: ${data.lowStock[0]?.minStock ?? 12} pieces.\nPlease restock this product.\n— ${state.shopName}`,
            ),
            data.lowStock[0]?.photo
              ? h('div', { class: 'row small muted' }, svgIcon('camera', 14), 'WhatsApp channels attach this product photo: ', h('a', { href: data.lowStock[0].photo, target: '_blank', rel: 'noopener' }, 'view photo'))
              : null,
          ),
        ),
      ),
    );

    /* recently restocked */
    restockedHost.replaceChildren(
      data.recentlyRestocked.length
        ? h(
            'div',
            { class: 'stack stack--sm' },
            data.recentlyRestocked.map((product) =>
              h(
                'a',
                { href: `#/product/${product.id}`, class: 'chip', style: { 'justify-content': 'space-between', width: '100%', 'text-decoration': 'none' } },
                h('span', { class: 'truncate', text: product.name }),
                h('span', { class: 'badge badge--ok badge--dotless' }, `${product.stock} pcs`),
              ),
            ),
          )
        : h('p', { class: 'small muted', text: 'Restocked products appear here — their alert cycle resets and can fire again if stock drops.' }),
    );

    /* delivery log */
    if (!data.alerts.length) {
      logHost.replaceChildren(
        emptyState({
          icon: 'bell',
          title: 'No alerts logged yet',
          message: 'Every alert attempt is stored here with channel, recipient, status and the provider’s response — nothing is shown as sent unless it really was.',
        }),
      );
      return;
    }

    logHost.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', { text: 'When' }),
              h('th', { text: 'Product' }),
              h('th', { text: 'Recipient' }),
              h('th', { text: 'Channel' }),
              h('th', { text: 'Status' }),
              h('th', { text: 'Detail' }),
            ),
          ),
          h(
            'tbody',
            null,
            data.alerts.map((alert) =>
              h(
                'tr',
                null,
                h(
                  'td',
                  { class: 'nowrap' },
                  h('div', { class: 'small', text: dateTimeLabel(alert.created_at) }),
                  h('div', { class: 'small muted', text: relativeTime(alert.created_at) }),
                ),
                h(
                  'td',
                  null,
                  h('div', { style: { 'font-weight': '550' }, text: alert.product_name }),
                  h('div', { class: 'small muted', text: `${alert.remaining_stock} left · min ${alert.threshold}${alert.is_test ? ' · test' : ''}` }),
                ),
                h('td', { class: 'mono small', text: alert.phone }),
                h('td', { class: 'small', text: alert.channel }),
                h('td', null, h('span', { class: `alert-status alert-status--${alert.status}` }, alert.status === 'sent' ? 'Sent' : alert.status === 'failed' ? 'Failed' : alert.status === 'simulated' ? 'Simulated' : alert.status)),
                h('td', { class: 'small muted', style: { 'max-width': '300px' }, text: alert.error || alert.provider_message_id || '—' }),
              ),
            ),
          ),
        ),
      ),
    );
  }

  async function resendAlert(product) {
    try {
      const result = await api.resendAlert(product.id);
      const sent = result.attempts?.filter((a) => a.status === 'sent') || [];
      if (sent.length) {
        notifySuccess(`Alert sent to ${sent.map((a) => a.to).join(', ')}.`, 'Delivered');
      } else {
        const reason = result.attempts?.[0]?.error || 'Provider did not confirm delivery.';
        notifyError(reason, 'Message not sent');
      }
      await load({ quiet: true });
    } catch (error) {
      notifyError(errorText(error), 'Message not sent');
    }
  }

  function restockProduct(product) {
    const qty = h('input', { class: 'input', type: 'number', min: '1', value: String(Math.max(product.minStock - product.stock + 10, 10)), 'aria-label': 'Quantity to add' });
    const note = h('input', { class: 'input', placeholder: 'Supplier / bill note', 'aria-label': 'Note' });
    const modal = openModal({
      title: `Restock ${product.name}`,
      subtitle: `Now ${product.stock} pcs · minimum ${product.minStock}`,
      body: h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', { text: 'Quantity received' }), qty), h('div', { class: 'field' }, h('label', { text: 'Note' }), note)),
      footer: [
        h('button', { class: 'btn', type: 'button', on: { click: () => modal.close() } }, 'Cancel'),
        h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            on: {
              click: async (event) => {
                const button = event.currentTarget;
                button.classList.add('is-loading');
                button.disabled = true;
                try {
                  await api.addStock(product.id, { action: 'add', quantity: Number(qty.value), note: note.value });
                  modal.close();
                  notifySuccess(`${product.name} restocked. Alert cycle reset.`, 'Stock updated');
                  emitDataChanged({ type: 'stock', productId: product.id });
                  await load({ quiet: true });
                } catch (error) {
                  notifyError(errorText(error), 'Could not restock');
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          'Add stock',
        ),
      ],
    });
  }

  function openTestModal() {
    const phone = h('input', { class: 'input', value: data?.alertSettings?.recipients?.[0] || '', 'aria-label': 'Test recipient number' });
    const channelSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Channel' },
      [
        { id: 'msg91', label: 'MSG91 · SMS' },
        { id: 'msg91wa', label: 'MSG91 · WhatsApp' },
        { id: 'twilio', label: 'Twilio · SMS' },
        { id: 'twiliowa', label: 'Twilio · WhatsApp' },
        { id: 'test', label: 'Simulator (no provider)' },
      ].map((c) => h('option', { value: c.id, text: c.label, selected: c.id === data?.alertSettings?.channel })),
    );
    const resultBox = h('div', { hidden: true });
    const modal = openModal({
      title: 'Send a test message',
      subtitle: 'Uses the exact low-stock template with sample data',
      body: h(
        'div',
        { class: 'stack' },
        h('div', { class: 'form-grid form-grid--2' }, h('div', { class: 'field' }, h('label', { text: 'Send to' }), phone), h('div', { class: 'field' }, h('label', { text: 'Channel' }), channelSelect)),
        h(
          'div',
          { class: 'alert-preview' },
          `LOW STOCK ALERT!\nProduct: Sample Product (test message)\nProducer: StockRoom test\nRemaining Stock: 8 Pieces.\nThreshold: 12 pieces.\nPlease restock this product.`,
        ),
        resultBox,
        h('p', { class: 'small muted', text: 'If the provider is not configured or the API rejects the message, the result is shown as failed — it is never reported as sent.' }),
      ),
      footer: [
        h('button', { class: 'btn', type: 'button', on: { click: () => modal.close() } }, 'Close'),
        h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            on: {
              click: async (event) => {
                const button = event.currentTarget;
                button.classList.add('is-loading');
                button.disabled = true;
                try {
                  const result = await api.testAlert({ to: phone.value, channel: channelSelect.value });
                  resultBox.hidden = false;
                  resultBox.replaceChildren(
                    h(
                      'div',
                      { class: `notice notice--${result.ok ? 'success' : 'danger'}` },
                      svgIcon(result.ok ? 'check' : 'alert', 16),
                      h('div', null, h('strong', { text: result.ok ? 'Provider accepted the message. ' : 'Message was not sent. ' }), result.error || `Status: ${result.status}`),
                    ),
                  );
                  if (result.ok) notifySuccess('Test message accepted by the provider.', 'Sent');
                  else notifyError(result.error || 'Provider rejected the message.', 'Not sent');
                  await load({ quiet: true });
                } catch (error) {
                  resultBox.hidden = false;
                  resultBox.replaceChildren(h('div', { class: 'notice notice--danger' }, svgIcon('alert', 16), h('div', { text: errorText(error) })));
                  notifyError(errorText(error), 'Not sent');
                } finally {
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          svgIcon('send', 16),
          'Send test message',
        ),
      ],
    });
  }

  const unsubscribe = onDataChanged((detail) => {
    if (['stock', 'sale', 'alerts'].includes(detail?.type)) load({ quiet: true });
  });

  await load();
  return () => unsubscribe();
}
