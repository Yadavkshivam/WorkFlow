import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkspaceShell } from '@/components/workspace/WorkspaceShell';

let pathname = '/w/me/create';
jest.mock('next/navigation', () => ({ usePathname: () => pathname }));
jest.mock('@clerk/nextjs', () => ({ UserButton: () => null, OrganizationSwitcher: () => null }));

let turned: (() => void)[] = [];
beforeEach(() => {
  pathname = '/w/me/create';
  turned = [];
  window.matchMedia = jest.fn(() => ({ addEventListener: (_: string, listener: () => void) => turned.push(listener), removeEventListener: jest.fn() })) as never;
});

const shell = () => (
  <WorkspaceShell slug="me" workspaceName="My shop" role="OWNER" organizationsEnabled={false}>
    <button>On the page</button>
  </WorkspaceShell>
);
const menu = () => document.getElementById('workspace-menu')!;
const opener = () => screen.getByLabelText('Open menu');

// Below 1024 px the menu is out of the way until it is asked for (BUG-1).
it('keeps the menu in a drawer on small screens, usable with the keyboard', async () => {
  const user = userEvent.setup();
  const { rerender } = render(shell());
  expect(menu()).toHaveClass('max-lg:invisible', 'max-lg:fixed');
  expect(opener()).toHaveAttribute('aria-expanded', 'false');

  opener().focus();
  await user.keyboard('{Enter}');
  expect(menu()).not.toHaveClass('max-lg:invisible');
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBe(menu());
  expect(screen.getByRole('button', { name: 'Close menu' })).toHaveFocus();
  expect(screen.getByRole('main', { hidden: true })).toHaveAttribute('inert'); // Tab stays in the menu
  await user.keyboard('{Escape}');
  expect(menu()).toHaveClass('max-lg:invisible');
  expect(opener()).toHaveFocus();
  expect(screen.getByRole('main')).not.toHaveAttribute('inert');

  await user.click(opener());
  await user.click(screen.getByTestId('menu-backdrop'));
  expect(menu()).toHaveClass('max-lg:invisible');

  await user.click(opener());
  pathname = '/w/me/settings'; // a link in the menu was followed
  rerender(shell());
  expect(menu()).toHaveClass('max-lg:invisible');
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');

  await user.click(opener());
  act(() => turned.at(-1)!()); // the phone was turned, and the menu is beside the page now
  expect(screen.getByRole('main')).not.toHaveAttribute('inert');
});
