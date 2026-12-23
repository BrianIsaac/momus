import { expect, it, vi } from 'vitest';
import { renderApp } from '../../src/renderApp';

vi.mock('../../src/renderApp', () => ({ renderApp: vi.fn() }));

it('draws the app in the root element with the settings of the build', async () => {
  document.body.innerHTML = '<div id="root"></div>';

  await import('../../src/main');

  expect(renderApp).toHaveBeenCalledExactlyOnceWith(
    document.getElementById('root'),
    import.meta.env,
  );
});
