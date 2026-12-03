'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Role, User } from '@shared/contracts';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Badge, Button, Field, PageHeader, Panel, inputClass } from '@/components/ui/primitives';

interface PendingInvite {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
}

const ROLES: { value: Role; en: string; tr: string }[] = [
  { value: 'GALLERY_MANAGER', en: 'Gallery manager', tr: 'Galeri yöneticisi' },
  { value: 'INSPECTOR', en: 'Inspector', tr: 'Eksper' },
  { value: 'DEALER', en: 'Dealer', tr: 'Alıcı' },
];

/** REQ-9.2: invite, deactivate and re-role the people of your own gallery */
export const TeamPage: React.FC = () => {
  const { token, user, lang, pushToast } = useApp();
  const tr = lang === 'tr';
  const [members, setMembers] = useState<User[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('INSPECTOR');
  const [busy, setBusy] = useState(false);
  const [deactivating, setDeactivating] = useState<User | null>(null);

  const load = useCallback(() => {
    if (!token) return;
    apiFetch<{ users: User[]; invitations: PendingInvite[] }>('/api/tenant/users', { token })
      .then((res) => {
        setMembers(res.users);
        setInvites(res.invitations);
      })
      .catch((err) => pushToast('Team unavailable', (err as Error).message, 'warning'));
  }, [token, pushToast]);

  useEffect(load, [load]);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/tenant/users/invite', { method: 'POST', token, body: { email, role } });
      pushToast(tr ? 'Davet gönderildi' : 'Invitation sent', email, 'success');
      setEmail('');
      load();
    } catch (err) {
      pushToast(tr ? 'Davet gönderilemedi' : 'Invitation failed', (err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const update = async (id: string, body: { role?: Role; isActive?: boolean }) => {
    try {
      await apiFetch(`/api/tenant/users/${id}`, { method: 'PATCH', token, body });
      load();
    } catch (err) {
      pushToast(tr ? 'Güncellenemedi' : 'Update failed', (err as Error).message, 'danger');
    } finally {
      setDeactivating(null);
    }
  };

  const closeDialog = useCallback(() => setDeactivating(null), []);

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title={tr ? 'Ekip' : 'Team'}
        description={tr ? 'Galerinizdeki kullanıcılar ve davetler.' : 'People and invitations in your gallery.'}
      />

      <Panel title={tr ? 'Yeni davet' : 'Invite someone'}>
        <form onSubmit={invite} className="flex flex-wrap items-end gap-2">
          <Field label={tr ? 'E-posta' : 'Email'} htmlFor="invite-email" className="min-w-[16rem] flex-1">
            <input id="invite-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          </Field>
          <Field label={tr ? 'Rol' : 'Role'} htmlFor="invite-role">
            <select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as Role)} className={`${inputClass} w-48`}>
              {ROLES.map((r) => (
                <option key={r.value} value={r.value}>{r[lang]}</option>
              ))}
            </select>
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>{tr ? 'Davet et' : 'Send invitation'}</Button>
        </form>
      </Panel>

      <Panel title={tr ? 'Üyeler' : 'Members'} meta={`${members.length}`} bodyClassName="p-0">
        <ul className="divide-y divide-[var(--border-subtle)]">
          {members.map((m) => {
            const self = m.id === user?.id;
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{m.fullName}</span>
                  <span className="block truncate text-xs text-[var(--ink-muted)]">{m.email}</span>
                </span>
                <Badge tone={m.isActive ? 'success' : 'danger'} dot>
                  {m.isActive ? (tr ? 'Aktif' : 'Active') : tr ? 'Pasif' : 'Inactive'}
                </Badge>
                <select
                  aria-label={`${tr ? 'Rol' : 'Role'}: ${m.fullName}`}
                  value={m.role}
                  disabled={self}
                  onChange={(e) => update(m.id, { role: e.target.value as Role })}
                  className={`${inputClass} w-44 disabled:opacity-60`}
                >
                  {ROLES.map((r) => (
                    <option key={r.value} value={r.value}>{r[lang]}</option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant={m.isActive ? 'danger' : 'secondary'}
                  disabled={self}
                  onClick={() => (m.isActive ? setDeactivating(m) : update(m.id, { isActive: true }))}
                >
                  {m.isActive ? (tr ? 'Pasifleştir' : 'Deactivate') : tr ? 'Etkinleştir' : 'Reactivate'}
                </Button>
              </li>
            );
          })}
        </ul>
      </Panel>

      {invites.length > 0 && (
        <Panel title={tr ? 'Bekleyen davetler' : 'Pending invitations'} bodyClassName="p-0">
          <ul className="divide-y divide-[var(--border-subtle)]">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap justify-between gap-3 px-4 py-2 text-xs">
                <span className="font-medium">{i.email}</span>
                <span className="text-[var(--ink-muted)]">
                  {ROLES.find((r) => r.value === i.role)?.[lang]} · {new Date(i.expiresAt).toLocaleDateString(tr ? 'tr-TR' : 'en-GB')}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <ConfirmDialog
        open={deactivating !== null}
        title={tr ? 'Kullanıcı pasifleştirilsin mi?' : 'Deactivate this user?'}
        message={deactivating && `${deactivating.fullName} · ${tr ? 'oturumları hemen kapatılır.' : 'their sessions end immediately.'}`}
        confirmLabel={tr ? 'Pasifleştir' : 'Deactivate'}
        onConfirm={() => deactivating && update(deactivating.id, { isActive: false })}
        onCancel={closeDialog}
      />
    </div>
  );
};
