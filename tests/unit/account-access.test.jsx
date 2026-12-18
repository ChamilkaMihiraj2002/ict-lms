// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AuthLayout from '@/app/(auth)/layout';
import StudentLogin from '@/app/(auth)/login/page';
import AdminLogin from '@/app/(auth)/login/admin/page';
import Register from '@/app/(auth)/register/page';
import Profile from '@/app/(dashboard)/profile/page';
import AdminUsers from '@/app/(admin)/admin/users/page';
import { ProfileDropdown } from '@/components/layout/ProfileDropdown';
import { getStoredUser, saveStoredUser } from '@/features/auth/lib/user-storage';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const student = { name: 'Maya', email: 'maya@example.org', grade: 10, role: 'STUDENT', medium: 'ENGLISH' };
const admin = { ...student, role: 'ADMIN' };
const password = 'unit test example';
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const reply = (body, status = 200) => fetch.mockResolvedValueOnce(Response.json(body, { status }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('localStorage', jsdom.window.localStorage);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test.each([
  [StudentLogin, student, '/', { portal: 'STUDENT' }],
  [AdminLogin, admin, '/admin', { portal: 'ADMIN', totp: '123456' }],
  [Register, student, '/', { name: student.name, grade: '10', medium: 'ENGLISH' }],
])('submits the correct fields and saves the public profile for $3', async (Page, user, target, fields) => {
  render(<AuthLayout><Page /></AuthLayout>);
  fill('Email address', user.email);
  fill('Password', password);
  click('Show password');
  expect(screen.getByLabelText('Password').type).toBe('text');
  click('Hide password');
  expect(screen.getByLabelText('Password').type).toBe('password');
  if (fields.totp) fill('Authenticator code', fields.totp);
  else expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  if (fields.name) fill('Full name', fields.name);

  reply({ user });
  click(fields.name ? 'Create student account' : 'Sign in');
  expect(screen.getByRole('button', { name: /Creating account|Signing in/ }).disabled).toBe(true);
  fireEvent.submit(screen.getByLabelText('Password').form);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(target));
  expect(router.refresh).toHaveBeenCalledOnce();
  expect(getStoredUser()).toEqual(user);
  expect(fetch).toHaveBeenCalledOnce();
  const [path, options] = fetch.mock.calls[0];
  expect(path).toBe(fields.name ? '/api/auth/register' : '/api/auth/login');
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toEqual({ email: user.email, password, ...fields });
});

test.each([
  [429, {}, /15 minutes/],
  [401, { error: 'Invalid details' }, /Invalid details/],
  [500, {}, /check your details/i],
  [0, {}, /Unable to connect/],
])('allows retry after a failed sign in (%i)', async (status, body, message) => {
  render(<StudentLogin />);
  fill('Email address', student.email);
  fill('Password', password);
  if (status) reply(body, status);
  else fetch.mockRejectedValueOnce(new TypeError('offline'));
  click('Sign in');
  expect((await screen.findByRole('alert')).textContent).toMatch(message);
  expect(screen.getByRole('button', { name: 'Sign in' }).disabled).toBe(false);
  expect(getStoredUser()).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});

async function openProfile(user) {
  reply([]);
  reply({ user });
  render(<Profile />);
  await screen.findByRole('heading', { name: user.name });
}

test('a rejected promotion explains the enrollment requirement and keeps the student role', async () => {
  reply([{ ...student, id: 's1' }]);
  render(<AdminUsers />);
  const role = await screen.findByDisplayValue('STUDENT');
  const error = 'Enroll this personal account with the administrator provisioning command first.';
  reply({ error }, 400);
  fireEvent.change(role, { target: { value: 'ADMIN' } });
  await screen.findByText(error);
  expect(role.value).toBe('STUDENT');
  expect(JSON.parse(fetch.mock.lastCall[1].body)).toEqual({ userId: 's1', role: 'ADMIN' });
});

test.each([[student, '/login'], [admin, '/login/admin']])('password change redirects to $1 only on success', async (user, path) => {
  await openProfile(user);
  fill('Current password', password);
  fill(/New password/, 'updated example');
  reply({ error: 'Incorrect password' }, 403);
  click(/Change password and sign out/);
  await screen.findByText('Incorrect password');
  expect(getStoredUser()).toEqual(user);
  expect(router.replace).not.toHaveBeenCalled();
  reply({ success: true });
  click(/Change password and sign out/);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(path));
  const [url, options] = fetch.mock.lastCall;
  expect(url).toBe('/api/auth/password');
  expect(JSON.parse(options.body)).toEqual({ currentPassword: password, newPassword: 'updated example' });
  expect(getStoredUser()).toBeNull();
});

test('an unexpected password request failure leaves the profile signed in', async () => {
  await openProfile(student);
  fill('Current password', password);
  fill(/New password/, 'updated example');
  fetch.mockRejectedValueOnce('offline');
  click(/Change password and sign out/);
  await screen.findByText('Unable to change password.');
  expect(getStoredUser()).toEqual(student);
  expect(router.replace).not.toHaveBeenCalled();
});

test.each([[student, '/login'], [admin, '/login/admin']])('profile sign out returns to $1', async (user, path) => {
  await openProfile(user);
  reply({ success: true });
  click('Sign Out');
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(path));
  expect(fetch).toHaveBeenLastCalledWith('/api/auth/logout', { method: 'POST' });
  expect(getStoredUser()).toBeNull();
});

test.each([[student, 200, '/login'], [admin, 401, '/login/admin']])('dropdown retries failed logout and handles status $1', async (user, status, path) => {
  saveStoredUser(user);
  render(<ProfileDropdown user={user} />);
  click(/Maya/);
  reply({}, 503);
  click(/Sign Out/);
  expect((await screen.findByRole('alert')).textContent).toMatch(/Sign-out failed/);
  expect(getStoredUser()).toEqual(user);
  reply({}, status);
  click(/Sign Out/);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(path));
  expect(getStoredUser()).toBeNull();
});
