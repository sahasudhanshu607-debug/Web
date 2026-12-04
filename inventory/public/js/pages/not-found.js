import { h, svgIcon } from '../core/dom.js';
import { emptyState } from '../core/ui.js';
import { setPageChrome } from '../core/layout.js';

export function notFoundView({ outlet, path }) {
  setPageChrome({ title: 'Page not found', subtitle: '' });
  outlet.replaceChildren(
    h(
      'div',
      { class: 'page' },
      emptyState({
        icon: 'alert',
        title: 'This page does not exist',
        message: `Nothing is mapped to ${path}. Use the menu to get back to your shop.`,
        action: h('a', { class: 'btn btn--primary', href: '#/dashboard' }, svgIcon('dashboard', 16), 'Back to dashboard'),
      }),
    ),
  );
}
