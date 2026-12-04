/** Sign-in / first-run account creation screen. */

import { h, svgIcon } from '../core/dom.js';
import { api } from '../core/api.js';
import { state, setState } from '../core/store.js';
import { notifyError, notifySuccess } from '../core/ui.js';

const POINTS = [
  'Every product photo stored permanently with the item record',
  'One-tap selling with live stock deduction and daily totals',
  'Automatic low-stock alerts by SMS or WhatsApp',
  'Daily sales register, stock history and CSV exports',
];

export function renderAuth({ hasUsers = true } = {}) {
  const app = document.getElementById('app');
  const boot = document.getElementById('boot');
  if (boot) boot.hidden = true;
  app.hidden = false;
  app.replaceChildren();

  const showingRegister = !hasUsers;
  const mode = { current: showingRegister ? 'register' : 'login' };

  const errorBox = h('div', { class: 'form-error', hidden: true, role: 'alert' });
  const tabs = hasUsers
    ? h(
        'div',
        { class: 'auth-tabs', role: 'tablist', 'aria-label': 'Sign in or create account' },
        h(
          'button',
          {
            type: 'button',
            class: 'is-active',
            role: 'tab',
            'aria-selected': 'true',
            on: { click: (event) => switchMode('login', event.currentTarget) },
          },
          'Sign in',
        ),
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': 'false',
            on: { click: (event) => switchMode('register', event.currentTarget) },
          },
          'Create account',
        ),
      )
    : null;

  const heading = h('h1', { text: hasUsers ? 'Welcome back' : 'Set up your shop' });
  const intro = h('p', {
    text: hasUsers
      ? 'Sign in to manage inventory, sales and stock alerts.'
      : 'Create the first account. Everything you add stays permanently in the shop database.',
  });

  const nameField = field('Your name', h('input', { class: 'input', id: 'auth-name', name: 'name', autocomplete: 'name', placeholder: 'e.g. Sudhanshu Saha' }));
  const userField = field(
    'Username',
    h('input', {
      class: 'input',
      id: 'auth-username',
      name: 'username',
      autocomplete: 'username',
      required: true,
      placeholder: 'e.g. shopadmin',
      value: hasUsers ? '' : 'storeadmin',
    }),
  );
  const passField = field(
    'Password',
    h('input', {
      class: 'input',
      id: 'auth-password',
      name: 'password',
      type: 'password',
      autocomplete: hasUsers ? 'current-password' : 'new-password',
      required: true,
      minlength: '6',
      placeholder: hasUsers ? 'Your password' : 'At least 6 characters',
    }),
  );
  const confirmField = field(
    'Confirm password',
    h('input', {
      class: 'input',
      id: 'auth-confirm',
      name: 'confirm',
      type: 'password',
      autocomplete: 'new-password',
      minlength: '6',
      placeholder: 'Repeat the password',
    }),
  );

  const submit = h(
    'button',
    { class: 'btn btn--primary btn--lg btn--block', type: 'submit' },
    svgIcon('lock', 17),
    h('span', { text: showingRegister ? 'Create account & open shop' : 'Sign in' }),
  );

  const form = h(
    'form',
    { class: 'auth-form', novalidate: true },
    errorBox,
    nameField.wrap,
    userField.wrap,
    passField.wrap,
    confirmField.wrap,
    submit,
  );

  const demo = h(
    'div',
    { class: 'auth-demo' },
    h('strong', { text: 'First time here? ' }),
    'Use the account printed in the server log, or create a new account with the tab above. Products, sales and photos persist across restarts and redeploys.',
  );

  const card = h(
    'div',
    { class: 'auth-card' },
    h(
      'div',
      { class: 'brand', style: { padding: '0 0 18px' } },
      h('span', { class: 'brand-mark', text: 'SR' }),
      h(
        'span',
        null,
        h('span', { class: 'brand-name', text: state.shopName || 'StockRoom' }),
        h('span', { class: 'brand-sub', text: 'Inventory · Sales · Alerts' }),
      ),
    ),
    heading,
    intro,
    tabs,
    form,
    demo,
  );

  const aside = h(
    'div',
    { class: 'auth-aside' },
    h(
      'div',
      { class: 'brand' },
      h('span', { class: 'brand-mark', text: 'SR' }),
      h(
        'span',
        null,
        h('span', { class: 'brand-name', text: 'StockRoom' }),
        h('span', { class: 'brand-sub', text: 'Retail & wholesale operations' }),
      ),
    ),
    h(
      'div',
      null,
      h('p', { class: 'auth-pitch' }, 'Your shop, ', h('span', { text: 'counted and sold' }), ' in one place.'),
      h(
        'ul',
        { class: 'auth-points' },
        POINTS.map((point) => h('li', null, svgIcon('check', 15), h('span', { text: point }))),
      ),
    ),
    h('p', { class: 'small', style: { color: 'rgba(255,255,255,.5)' }, text: 'StockRoom · local-first inventory database' }),
  );

  app.appendChild(h('div', { class: 'auth' }, aside, h('div', { class: 'auth-main' }, card)));

  function switchMode(next, button) {
    mode.current = next;
    const isRegister = next === 'register';
    heading.textContent = isRegister ? 'Create your account' : 'Welcome back';
    intro.textContent = isRegister
      ? 'Any additional team member can get their own sign-in for the same shop data.'
      : 'Sign in to manage inventory, sales and stock alerts.';
    nameField.wrap.hidden = !isRegister;
    confirmField.wrap.hidden = !isRegister;
    passField.input.autocomplete = isRegister ? 'new-password' : 'current-password';
    passField.input.placeholder = isRegister ? 'At least 6 characters' : 'Your password';
    submit.querySelector('span').textContent = isRegister ? 'Create account' : 'Sign in';
    if (button) {
      for (const tab of tabs.querySelectorAll('button')) {
        tab.classList.toggle('is-active', tab === button);
        tab.setAttribute('aria-selected', String(tab === button));
      }
    }
    errorBox.hidden = true;
  }

  // First-run screen only needs the register form.
  if (!hasUsers) {
    switchMode('register', null);
    nameField.wrap.hidden = false;
    confirmField.wrap.hidden = false;
    submit.querySelector('span').textContent = 'Create account & open shop';
  } else {
    nameField.wrap.hidden = true;
    confirmField.wrap.hidden = true;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    const username = userField.input.value.trim();
    const password = passField.input.value;
    const name = nameField.input.value.trim();
    const confirm = confirmField.input.value;

    if (!username || username.length < 3) {
      return showError('Enter a username with at least 3 characters.');
    }
    if (!password || password.length < 6) {
      return showError('Your password needs at least 6 characters.');
    }
    if (mode.current === 'register' && password !== confirm) {
      return showError('The two passwords do not match.');
    }

    submit.disabled = true;
    submit.classList.add('is-loading');
    try {
      const result =
        mode.current === 'register'
          ? await api.register({ username, password, name })
          : await api.login(username, password);
      setState({ user: result.user });
      notifySuccess(mode.current === 'register' ? 'Account created. Welcome!' : `Welcome back, ${result.user.name || result.user.username}.`);
      location.hash = '#/dashboard';
      window.location.reload();
    } catch (error) {
      showError(error.message || 'Could not sign in. Please try again.');
      notifyError(error.message || 'Sign-in failed');
    } finally {
      submit.disabled = false;
      submit.classList.remove('is-loading');
    }
  });

  function showError(message) {
    errorBox.replaceChildren(svgIcon('alert', 16), h('span', { text: message }));
    errorBox.hidden = false;
    errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  (hasUsers ? userField.input : nameField.input).focus({ preventScroll: true });
}

function field(label, input) {
  const id = input.id;
  const wrap = h('div', { class: 'field' }, h('label', { for: id, text: label }), input);
  return { wrap, input };
}
