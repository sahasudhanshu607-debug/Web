/** Settings — shop profile, alerts & providers, storage, backups, account. */

import { h, svgIcon, num, dateTimeLabel, relativeTime, money } from '../core/dom.js';
import { api, downloadFromApi } from '../core/api.js';
import { state, setState, emitDataChanged } from '../core/store.js';
import { setPageChrome } from '../core/layout.js';
import {
  emptyState,
  errorText,
  notifyError,
  notifySuccess,
  confirmDialog,
  openModal,
  pageHeader,
} from '../core/ui.js';

const CHANNEL_HINTS = {
  msg91: {
    title: 'MSG91 · SMS (recommended for India)',
    fields: [
      { key: 'MSG91_AUTH_KEY', label: 'Auth key', secret: true, placeholder: 'From MSG91 dashboard → Settings → API keys' },
      { key: 'MSG91_SENDER_ID', label: 'Sender ID (optional)', placeholder: 'e.g. STKRM' },
      { key: 'MSG91_TEMPLATE_ID', label: 'DLT template ID (optional)', placeholder: 'Required for DLT-approved SMS in India' },
    ],
    hint: 'Create an account at msg91.com, add a DLT-approved SMS template with variables for product and stock, then paste the keys here. Without a template ID the plain message is sent through MSG91’s transactional endpoint.',
  },
  msg91wa: {
    title: 'MSG91 · WhatsApp Business',
    fields: [
      { key: 'MSG91_AUTH_KEY', label: 'Auth key', secret: true },
      { key: 'MSG91_WHATSAPP_NUMBER', label: 'Integrated WhatsApp number', placeholder: 'Number connected in MSG91' },
      { key: 'MSG91_WHATSAPP_TEMPLATE', label: 'Template name (optional)', placeholder: 'Low-stock template approved in MSG91' },
    ],
    hint: 'MSG91 WhatsApp supports sending the product photo. Approval of a WhatsApp template is required by Meta before business-initiated messages can be delivered.',
  },
  twilio: {
    title: 'Twilio · Programmable SMS',
    fields: [
      { key: 'TWILIO_ACCOUNT_SID', label: 'Account SID', secret: true, placeholder: 'ACxxxxxxxx' },
      { key: 'TWILIO_AUTH_TOKEN', label: 'Auth token', secret: true },
      { key: 'TWILIO_FROM', label: 'From number', placeholder: '+1xxxxxxxxxx or alphanumeric sender ID' },
    ],
    hint: 'Twilio can send to Indian numbers when your account has an approved sender. Images are not supported on plain SMS.',
  },
  twiliowa: {
    title: 'Twilio · WhatsApp (with photo)',
    fields: [
      { key: 'TWILIO_ACCOUNT_SID', label: 'Account SID', secret: true },
      { key: 'TWILIO_AUTH_TOKEN', label: 'Auth token', secret: true },
      { key: 'TWILIO_WHATSAPP_FROM', label: 'WhatsApp sender', placeholder: 'whatsapp:+14155238886' },
    ],
    hint: 'This is the only channel that attaches the product photo by default (MediaUrl). The photo must be reachable at a public HTTPS URL — set PUBLIC_BASE_URL when hosting so the link resolves.',
  },
  test: {
    title: 'Simulator',
    fields: [],
    hint: 'Nothing is sent. Every attempt is logged as “failed/simulated” so the dashboard never pretends a message was delivered.',
  },
};

export async function settingsView({ outlet }) {
  setPageChrome({ title: 'Settings', subtitle: 'Shop, alerts, storage and backups' });

  let settings;
  try {
    settings = await api.settings();
  } catch (error) {
    outlet.replaceChildren(h('div', { class: 'page' }, emptyState({ icon: 'wifiOff', title: 'Could not load settings', message: errorText(error) })));
    return;
  }

  const tabs = [
    { id: 'shop', label: 'Shop profile', icon: 'user' },
    { id: 'alerts', label: 'Alerts & SMS', icon: 'bell' },
    { id: 'storage', label: 'Photo storage', icon: 'cloud' },
    { id: 'backups', label: 'Backups & export', icon: 'db' },
    { id: 'account', label: 'Account & security', icon: 'lock' },
  ];
  let activeTab = 'shop';

  const tabsBar = h('div', { class: 'tabs', role: 'tablist' });
  const panel = h('div', { id: 'settings-panel', role: 'tabpanel' });

  const tabButtons = tabs.map((tab) =>
    h(
      'button',
      {
        type: 'button',
        role: 'tab',
        'aria-selected': String(tab.id === activeTab),
        class: tab.id === activeTab ? 'is-active' : '',
        on: {
          click: () => {
            activeTab = tab.id;
            for (const btn of tabButtons) {
              const isActive = btn.dataset.tab === activeTab;
              btn.classList.toggle('is-active', isActive);
              btn.setAttribute('aria-selected', String(isActive));
            }
            paintPanel();
          },
        },
      },
      svgIcon(tab.icon, 16),
      tab.label,
    ),
  );
  tabButtons.forEach((btn, index) => {
    btn.dataset.tab = tabs[index].id;
    tabsBar.appendChild(btn);
  });

  outlet.replaceChildren(
    h(
      'div',
      { class: 'page' },
      pageHeader({ title: 'Settings', subtitle: 'Everything here is saved in the shop database immediately.' }),
      h('div', { class: 'card' }, tabsBar, panel),
      h('div', { class: 'card-body small muted', style: { 'text-align': 'center' } }, `StockRoom · ${settings.environment.database} · ${settings.environment.node} · data directory ${settings.environment.dataDir}`),
    ),
  );
  paintPanel();

  async function refresh() {
    settings = await api.settings();
    setState({ settings, currency: settings.shop.currency, shopName: settings.shop.name });
    paintPanel();
  }

  function paintPanel() {
    if (activeTab === 'shop') panel.replaceChildren(shopPanel());
    else if (activeTab === 'alerts') panel.replaceChildren(alertsPanel());
    else if (activeTab === 'storage') panel.replaceChildren(storagePanel());
    else if (activeTab === 'backups') panel.replaceChildren(backupsPanel());
    else panel.replaceChildren(accountPanel());
  }

  /* ------------------------------ shop profile ---------------------------- */
  function shopPanel() {
    const shop = settings.shop || {};
    const name = textField('Shop name', shop.name, 'Shown in the sidebar and on alert messages');
    const owner = textField('Owner / manager', shop.owner, '');
    const phone = textField('Shop phone', shop.phone, 'Also used as the default alert recipient');
    const address = h('textarea', { class: 'textarea', value: shop.address, 'aria-label': 'Address' });
    const timezone = h(
      'select',
      { class: 'select' },
      ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Kathmandu', 'Asia/Dhaka', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'].map(
        (tz) => h('option', { value: tz, text: tz, selected: tz === shop.timezone }),
      ),
    );
    const currency = h(
      'select',
      { class: 'select' },
      ['INR', 'USD', 'EUR', 'GBP', 'AED', 'NPR', 'BDT'].map((code) => h('option', { value: code, text: code, selected: code === shop.currency })),
    );
    const defaultMin = h('input', { class: 'input', type: 'number', min: '0', value: String(shop.default_min_stock), 'aria-label': 'Default minimum stock' });

    const form = h(
      'form',
      { class: 'form-section' },
      h('h4', { text: 'Shop details' }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        name.wrap,
        owner.wrap,
        phone.wrap,
        h('div', { class: 'field' }, h('label', { text: 'Time zone' }), timezone, h('span', { class: 'hint', text: '“Today” and report dates follow this time zone.' })),
        h('div', { class: 'field' }, h('label', { text: 'Currency' }), currency),
        h('div', { class: 'field' }, h('label', { text: 'Default minimum stock alert' }), defaultMin, h('span', { class: 'hint', text: 'Applied to new products. The default is 12 pieces.' })),
        h('div', { class: 'field field--full' }, h('label', { text: 'Address' }), address),
        h(
          'div',
          { class: 'field--full' },
          h('button', { class: 'btn btn--primary', type: 'submit' }, svgIcon('save', 16), 'Save shop profile'),
        ),
      ),
    );

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.classList.add('is-loading');
      button.disabled = true;
      try {
        await api.saveShop({
          name: name.input.value,
          owner: owner.input.value,
          phone: phone.input.value,
          address: address.value,
          timezone: timezone.value,
          currency: currency.value,
          defaultMinStock: Number(defaultMin.value),
        });
        notifySuccess('Shop profile saved.', 'Saved');
        await refresh();
        emitDataChanged({ type: 'settings' });
      } catch (error) {
        notifyError(errorText(error), 'Could not save');
      } finally {
        button.classList.remove('is-loading');
        button.disabled = false;
      }
    });

    return h(
      'div',
      null,
      form,
      h(
        'div',
        { class: 'form-section' },
        h('h4', { text: 'Environment' }),
        h(
          'dl',
          { class: 'meta-grid' },
          meta('Database', `${settings.environment.database}`),
          meta('Data directory', settings.environment.dataDir),
          meta('Photo storage', settings.storageStatus.location),
          meta('Server time zone', settings.environment.timezone),
          meta('Max photo size', `${settings.environment.maxPhotoMb} MB`),
          meta('Public base URL', settings.environment.publicBaseUrl || 'not set (photos use relative URLs)'),
        ),
      ),
    );
  }

  /* -------------------------------- alerts -------------------------------- */
  function alertsPanel() {
    const alerts = settings.alerts || {};
    const enabled = h('input', { type: 'checkbox', checked: alerts.enabled !== false });
    const recipients = h('input', {
      class: 'input',
      value: (alerts.recipients || []).join(', ') || alerts.phone || '8900381647',
      placeholder: '8900381647',
      'aria-label': 'Alert recipients',
    });
    const channel = h(
      'select',
      { class: 'select' },
      settings.channels.map((c) => h('option', { value: c.id, text: `${c.label}${c.configured ? ' ✓ configured' : ''}`, selected: c.id === alerts.channel })),
    );

    const channelHost = h('div', { class: 'form-section' });
    // Guard against a settings payload that arrived without channels (e.g. a
    // stale tab hitting a restarted server).
    if (!settings.channels) settings.channels = [{ id: 'test', label: 'Simulator', configured: true }];
    const renderChannelFields = () => {
      const hint = CHANNEL_HINTS[channel.value] || CHANNEL_HINTS.test;
      channelHost.replaceChildren(
        h('h4', { text: hint.title }),
        hint.fields.length
          ? h(
              'div',
              { class: 'form-grid form-grid--2' },
              hint.fields.map((field) => {
                const current = settings.integrations[field.key] || '';
                const masked = String(current).includes('••••');
                const input = h('input', {
                  class: 'input',
                  type: field.secret ? 'password' : 'text',
                  value: current,
                  placeholder: field.placeholder || '',
                  autocomplete: 'off',
                  'data-integration-key': field.key,
                });
                if (masked) {
                  input.addEventListener('focus', () => {
                    if (input.value.includes('••••')) input.value = '';
                  });
                }
                return h(
                  'div',
                  { class: 'field field--full' },
                  h('label', null, field.label, masked ? h('span', { class: 'badge badge--ok badge--sm' }, 'saved') : null),
                  input,
                );
              }),
            )
          : null,
        h('p', { class: 'hint', text: hint.hint }),
        h(
          'div',
          { class: 'row' },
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
                  const payload = {};
                  for (const input of channelHost.querySelectorAll('[data-integration-key]')) {
                    payload[input.dataset.integrationKey] = input.value;
                  }
                  try {
                    await api.saveIntegrations(payload);
                    notifySuccess('Provider credentials saved (stored server-side, never shown in full again).', 'Saved');
                    await refresh();
                  } catch (error) {
                    notifyError(errorText(error), 'Could not save credentials');
                  } finally {
                    button.classList.remove('is-loading');
                    button.disabled = false;
                  }
                },
              },
            },
            svgIcon('save', 16),
            'Save credentials',
          ),
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              on: {
                click: async (event) => {
                  const button = event.currentTarget;
                  button.classList.add('is-loading');
                  button.disabled = true;
                  try {
                    const result = await api.testAlert({ channel: channel.value, to: recipients.value.split(/[,\s;]+/)[0] });
                    if (result.ok) notifySuccess(`Provider accepted the message to ${result.to}.`, 'Test sent');
                    else notifyError(result.error || 'Provider rejected the message.', 'Test not sent');
                    await refresh();
                  } catch (error) {
                    notifyError(errorText(error), 'Test failed');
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
        ),
      );
    };
    channel.addEventListener('change', renderChannelFields);
    renderChannelFields();

    const form = h(
      'form',
      { class: 'form-section' },
      h('h4', { text: 'Delivery settings' }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        h('div', { class: 'field field--full' }, h('label', { class: 'check' }, enabled, h('span', null, h('strong', { text: 'Send low-stock alerts automatically' }), h('div', { class: 'hint', text: 'One message per low-stock episode. A new alert requires restocking above the threshold first.' })))),
        h('div', { class: 'field' }, h('label', { text: 'Alert mobile numbers' }), recipients, h('span', { class: 'hint', text: 'Comma-separated. Default: 8900381647' })),
        h('div', { class: 'field' }, h('label', { text: 'Channel' }), channel),
        h(
          'div',
          { class: 'field field--full' },
          h('button', { class: 'btn btn--primary', type: 'submit' }, svgIcon('save', 16), 'Save alert settings'),
        ),
      ),
      h(
        'div',
        { class: 'notice notice--info', style: { 'margin-top': '4px' } },
        svgIcon('info', 16),
        h('div', null, 'Low stock means stock < minimum for that product (default 12). Alerts are triggered after every sale, stock change, product edit and daily recheck. Duplicate suppression is stored per product, so refreshing or restarting never resends the same alert.'),
      ),
    );

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.classList.add('is-loading');
      button.disabled = true;
      try {
        await api.saveAlerts({
          enabled: enabled.checked,
          channel: channel.value,
          recipients: recipients.value,
          phone: recipients.value.split(/[,\s;]+/)[0],
        });
        notifySuccess('Alert settings saved.', 'Saved');
        await refresh();
      } catch (error) {
        notifyError(errorText(error), 'Could not save');
      } finally {
        button.classList.remove('is-loading');
        button.disabled = false;
      }
    });

    return h('div', null, form, channelHost);
  }

  /* -------------------------------- storage ------------------------------- */
  function storagePanel() {
    const cfg = settings.storage || {};
    const status = settings.storageStatus || { location: 'not detected', localFiles: 0 };
    const driver = h(
      'select',
      { class: 'select' },
      [
        { id: 'local', label: 'Local disk (data/uploads) — works instantly' },
        { id: 'supabase', label: 'Supabase Storage (cloud, survives redeploys)' },
      ].map((option) => h('option', { value: option.id, text: option.label, selected: option.id === (cfg.driver || 'local') })),
    );
    const url = h('input', { class: 'input', value: cfg.supabaseUrl || '', placeholder: 'https://your-project.supabase.co', autocomplete: 'off' });
    const key = h('input', { class: 'input', type: 'password', value: cfg.supabaseKey || '', placeholder: 'service_role key (server-side only)', autocomplete: 'off' });
    const bucket = h('input', { class: 'input', value: cfg.bucket || 'product-photos' });
    const resultBox = h('div');

    const cloudFields = h(
      'div',
      { class: 'form-grid form-grid--2' },
      h('div', { class: 'field field--full' }, h('label', { text: 'Project URL' }), url),
      h('div', { class: 'field field--full' }, h('label', { text: 'Service role key' }), key, h('span', { class: 'hint', text: 'Stored in the shop database on the server and never returned to the browser in full.' })),
      h('div', { class: 'field' }, h('label', { text: 'Bucket' }), bucket, h('span', { class: 'hint', text: 'Created automatically as a public bucket if missing.' })),
    );
    const toggle = () => {
      cloudFields.hidden = driver.value !== 'supabase';
    };
    driver.addEventListener('change', toggle);
    toggle();

    const form = h(
      'form',
      { class: 'form-section' },
      h('h4', { text: 'Where product photos are stored' }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        h('div', { class: 'field field--full' }, h('label', { text: 'Storage driver' }), driver),
        h('div', { class: 'field--full' }, cloudFields),
        h(
          'div',
          { class: 'field--full row' },
          h('button', { class: 'btn btn--primary', type: 'submit' }, svgIcon('save', 16), 'Save storage settings'),
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              on: {
                click: async (event) => {
                  const button = event.currentTarget;
                  button.classList.add('is-loading');
                  button.disabled = true;
                  resultBox.replaceChildren();
                  try {
                    const result = await api.testStorage({ supabaseUrl: url.value, supabaseKey: key.value, bucket: bucket.value });
                    resultBox.replaceChildren(
                      h('div', { class: `notice notice--${result.ok ? 'success' : 'danger'}` }, svgIcon(result.ok ? 'check' : 'alert', 16), h('div', { text: result.message })),
                    );
                  } catch (error) {
                    resultBox.replaceChildren(h('div', { class: 'notice notice--danger' }, svgIcon('alert', 16), h('div', { text: errorText(error) })));
                  } finally {
                    button.classList.remove('is-loading');
                    button.disabled = false;
                  }
                },
              },
            },
            'Test connection',
          ),
        ),
        resultBox,
      ),
      h(
        'div',
        { class: 'notice notice--info' },
        svgIcon('cloud', 16),
        h('div', null, h('strong', { text: `Current storage: ${status.location}. ` }), `${num(status.localFiles)} file(s) on local disk. Photos already saved keep working when you switch drivers; new uploads use the selected driver.`),
      ),
    );

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.classList.add('is-loading');
      button.disabled = true;
      try {
        const result = await api.saveStorage({ driver: driver.value, supabaseUrl: url.value, supabaseKey: key.value, bucket: bucket.value });
        if (result.test) {
          resultBox.replaceChildren(h('div', { class: `notice notice--${result.test.ok ? 'success' : 'danger'}` }, h('div', { text: result.test.message })));
        }
        notifySuccess('Storage settings saved.', 'Saved');
        await refresh();
      } catch (error) {
        notifyError(errorText(error), 'Could not save storage settings');
      } finally {
        button.classList.remove('is-loading');
        button.disabled = false;
      }
    });

    return h(
      'div',
      null,
      form,
      h(
        'div',
        { class: 'form-section' },
        h('h4', { text: 'Photo usage' }),
        h('dl', { class: 'meta-grid' }, meta('Photos stored', num(settings.storageUsage.photos)), meta('Total size', `${(settings.storageUsage.totalBytes / 1024 / 1024).toFixed(2)} MB`), meta('Max photos per product', '8'), meta('Upload limit', `${settings.environment.maxPhotoMb} MB per photo`)),
      ),
    );
  }

  /* -------------------------------- backups ------------------------------- */
  function backupsPanel() {
    const host = h('div');
    const statusHost = h('div');
    const backupCfg = settings.backup || {};

    const includeImages = h('input', { type: 'checkbox', checked: Boolean(backupCfg.includeImages) });
    const autoDaily = h('input', { type: 'checkbox', checked: backupCfg.autoDaily !== false });

    const loadBackups = async () => {
      host.replaceChildren(h('div', { class: 'card-body' }, h('div', { class: 'skeleton skeleton-line', style: { width: '60%' } })));
      try {
        const data = await api.backups();
        statusHost.replaceChildren(
          h(
            'div',
            { class: 'notice notice--info' },
            svgIcon('db', 16),
            h(
              'div',
              null,
              h('strong', { text: 'Automatic nightly backups ' }),
              data.status.enabled ? 'are enabled' : 'are disabled',
              data.status.lastAuto ? ` · last automatic snapshot ${relativeTime(data.status.lastAuto)}.` : ' · no automatic snapshot yet.',
              ' Backups are consistent SQLite snapshots and are kept for 14 days.',
            ),
          ),
        );
        if (!data.items.length) {
          host.replaceChildren(emptyState({ icon: 'db', title: 'No backups yet', message: 'Create your first snapshot now — it includes products, sales, stock history and alert logs.' }));
          return;
        }
        host.replaceChildren(
          h(
            'div',
            { class: 'table-wrap' },
            h(
              'table',
              { class: 'data' },
              h('thead', null, h('tr', null, h('th', { text: 'File' }), h('th', { text: 'Created' }), h('th', { class: 'num', text: 'Size' }), h('th', { class: 'actions-cell', text: 'Actions' }))),
              h(
                'tbody',
                null,
                data.items.map((item) =>
                  h(
                    'tr',
                    null,
                    h('td', { class: 'mono small', text: item.name }),
                    h('td', { class: 'small', text: dateTimeLabel(item.at) }),
                    h('td', { class: 'num small', text: `${(item.size / 1024).toFixed(0)} KB` }),
                    h(
                      'td',
                      { class: 'actions-cell' },
                      h('a', { class: 'btn btn--sm', href: `/api/backups/${encodeURIComponent(item.name)}/download` }, svgIcon('download', 14), 'Download'),
                      h(
                        'button',
                        {
                          class: 'btn btn--sm btn--danger-ghost',
                          type: 'button',
                          on: {
                            click: async () => {
                              const ok = await confirmDialog({ title: `Delete ${item.name}?`, message: 'The backup file is removed from the server.', confirmLabel: 'Delete backup' });
                              if (!ok) return;
                              try {
                                await api.deleteBackup(item.name);
                                notifySuccess('Backup deleted.', 'Deleted');
                                loadBackups();
                              } catch (error) {
                                notifyError(errorText(error));
                              }
                            },
                          },
                        },
                        svgIcon('trash', 14),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      } catch (error) {
        host.replaceChildren(emptyState({ icon: 'wifiOff', title: 'Could not load backups', message: errorText(error) }));
      }
    };

    const createBtn = h(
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
              const result = await api.createBackup(includeImages.checked);
              notifySuccess(`Snapshot created (${(result.size / 1024).toFixed(0)} KB).`, 'Backup ready');
              loadBackups();
            } catch (error) {
              notifyError(errorText(error), 'Backup failed');
            } finally {
              button.classList.remove('is-loading');
              button.disabled = false;
            }
          },
        },
      },
      svgIcon('db', 16),
      'Create backup now',
    );

    const panel = h(
      'div',
      null,
      h(
        'div',
        { class: 'form-section' },
        h('h4', { text: 'Database backups' }),
        statusHost,
        h(
          'div',
          { class: 'form-grid form-grid--2' },
          h('div', { class: 'field' }, h('label', { class: 'check' }, autoDaily, h('span', null, h('strong', { text: 'Automatic daily backup' }), h('div', { class: 'hint', text: 'Runs on server start and every few hours when due. Keeps the last 14 snapshots.' })))),
          h('div', { class: 'field' }, h('label', { class: 'check' }, includeImages, h('span', null, h('strong', { text: 'Include product photos' }), h('div', { class: 'hint', text: 'Creates a .tar.gz with the database and the uploads folder (larger files).' })))),
        ),
        h(
          'div',
          { class: 'row' },
          createBtn,
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              on: {
                click: async () => {
                  try {
                    await downloadFromApi('/backups/snapshot', 'stockroom-snapshot.json');
                    notifySuccess('Full JSON snapshot downloaded.', 'Export ready');
                  } catch (error) {
                    notifyError(errorText(error), 'Export failed');
                  }
                },
              },
            },
            svgIcon('file', 16),
            'Download JSON snapshot',
          ),
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              on: {
                click: async () => {
                  try {
                    await downloadFromApi('/backups/database', 'inventory.db');
                    notifySuccess('SQLite database downloaded. Open it with any SQLite tool.', 'Export ready');
                  } catch (error) {
                    notifyError(errorText(error), 'Export failed');
                  }
                },
              },
            },
            svgIcon('download', 16),
            'Download database (.db)',
          ),
        ),
        h(
          'div',
          { class: 'field', style: { 'margin-top': '10px' } },
          h(
            'button',
            {
              class: 'btn btn--sm',
              type: 'button',
              on: {
                click: async (event) => {
                  const button = event.currentTarget;
                  button.classList.add('is-loading');
                  try {
                    await api.saveBackupSettings({ autoDaily: autoDaily.checked, includeImages: includeImages.checked });
                    notifySuccess('Backup preferences saved.', 'Saved');
                  } catch (error) {
                    notifyError(errorText(error));
                  } finally {
                    button.classList.remove('is-loading');
                  }
                },
              },
            },
            'Save backup preferences',
          ),
        ),
      ),
      h('div', { class: 'form-section' }, h('h4', { text: 'Existing backups' }), host),
      h(
        'div',
        { class: 'form-section' },
        h('h4', { text: 'Restore from a JSON snapshot' }),
        h(
          'p',
          { class: 'hint' },
          'Upload a stockroom-snapshot.json file created above. “Replace” wipes the current catalogue and sales first — use it to migrate to a new server. “Merge” keeps existing rows and adds new ones by id.',
        ),
        h(RestoreForm),
      ),
    );

    loadBackups();
    return panel;
  }

  /* -------------------------------- account ------------------------------- */
  function accountPanel() {
    const user = settings.user || { username: 'admin' };
    const current = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Current password' });
    const next = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: '6', 'aria-label': 'New password' });
    const confirm = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: '6', 'aria-label': 'Confirm new password' });

    const form = h(
      'form',
      { class: 'form-section' },
      h('h4', { text: 'Change password' }),
      h('p', { class: 'hint', text: `Signed in as ${user.username}. Other sessions are signed out when the password changes.` }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        h('div', { class: 'field field--full' }, h('label', { text: 'Current password' }), current),
        h('div', { class: 'field' }, h('label', { text: 'New password' }), next),
        h('div', { class: 'field' }, h('label', { text: 'Confirm new password' }), confirm),
        h('div', { class: 'field--full' }, h('button', { class: 'btn btn--primary', type: 'submit' }, svgIcon('lock', 16), 'Update password')),
      ),
    );
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (next.value !== confirm.value) {
        notifyError('The two new passwords do not match.', 'Not saved');
        return;
      }
      const button = form.querySelector('button[type=submit]');
      button.classList.add('is-loading');
      button.disabled = true;
      try {
        await api.changePassword({ currentPassword: current.value, newPassword: next.value });
        notifySuccess('Password updated. Other devices were signed out.', 'Saved');
        current.value = next.value = confirm.value = '';
      } catch (error) {
        notifyError(errorText(error), 'Could not change password');
      } finally {
        button.classList.remove('is-loading');
        button.disabled = false;
      }
    });

    return h(
      'div',
      null,
      form,
      h(
        'div',
        { class: 'form-section' },
        h('h4', { text: 'Session' }),
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              class: 'btn btn--danger-ghost',
              type: 'button',
              on: {
                click: async () => {
                  const ok = await confirmDialog({ title: 'Sign out of StockRoom?', message: 'Your data stays saved in the database.', confirmLabel: 'Sign out', tone: 'primary' });
                  if (!ok) return;
                  await api.logout();
                  window.location.reload();
                },
              },
            },
            svgIcon('logout', 16),
            'Sign out',
          ),
        ),
      ),
    );
  }

  function RestoreForm() {
    const file = h('input', { type: 'file', accept: 'application/json', class: 'input' });
    const mode = h('select', { class: 'select', style: { 'max-width': '200px' } }, [
      h('option', { value: 'replace', text: 'Replace existing data' }),
      h('option', { value: 'merge', text: 'Merge with existing data' }),
    ]);
    return h(
      'div',
      { class: 'stack' },
      h('div', { class: 'form-grid form-grid--2' }, h('div', { class: 'field field--full' }, h('label', { text: 'Snapshot file' }), file), h('div', { class: 'field' }, h('label', { text: 'Mode' }), mode)),
      h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { 'justify-self': 'start' },
          on: {
            click: async () => {
              if (!file.files[0]) {
                notifyError('Choose a snapshot JSON file first.', 'No file selected');
                return;
              }
              const ok = await confirmDialog({
                title: 'Restore this snapshot?',
                message: mode.value === 'replace' ? 'All current products, sales and history will be replaced by the snapshot.' : 'Rows from the snapshot are added to the current data.',
                confirmLabel: 'Restore snapshot',
              });
              if (!ok) return;
              try {
                const text = await file.files[0].text();
                const snapshot = JSON.parse(text);
                const result = await api.importSnapshot({ snapshot, mode: mode.value });
                notifySuccess(`Restored ${Object.entries(result.counts).map(([t, n]) => `${n} ${t}`).join(', ')}.`, 'Restore complete');
                emitDataChanged({ type: 'restore' });
                await refresh();
              } catch (error) {
                notifyError(errorText(error), 'Restore failed');
              }
            },
          },
        },
        'Restore snapshot',
      ),
    );
  }
}

/* ------------------------------- helpers ---------------------------------- */

function textField(label, value, hint) {
  const id = `settings-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  const input = h('input', { class: 'input', id, value: value || '', autocomplete: 'off' });
  const wrap = h('div', { class: 'field' }, h('label', { for: id, text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
  return { wrap, input };
}

function meta(label, value) {
  return h('div', null, h('dt', { text: label }), h('dd', { text: value }));
}
