// SPDX-License-Identifier: AGPL-3.0-or-later
// Phones (05 §2, 07): desk phones the PBX sets up. Table: MAC, vendor, model, user, last
// provisioned. The drawer shows what to type into the phone, a config preview, and for generic
// phones the manual settings (07 §4).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  DeviceCreateSchema,
  PHONE_VENDORS,
  phoneTimezone,
  type DeviceCreate,
  type DeviceDto,
  type PhoneVendor,
} from '@selfphoneng/shared';
import { devicesApi, extensionsApi, settingsApi } from '../../api/client.ts';
import { ConfirmDialog, Dialog } from '../../components/Dialog.tsx';
import { Alert, Button, Field, inputClass } from '../../components/ui.tsx';

const VENDOR: Record<PhoneVendor, string> = {
  yealink: 'Yealink',
  grandstream: 'Grandstream',
  polycom: 'Polycom / Poly VVX (experimental)',
  snom: 'Snom (experimental)',
  grandstream_ata: 'Grandstream HT802 analog adapter',
  generic: 'Other (set up by hand)',
};
const fmtMac = (m: string) => m.match(/../g)!.join(':');

export function PhonesPage() {
  const qc = useQueryClient();
  const phones = useQuery({ queryKey: ['devices'], queryFn: devicesApi.list });
  const settings = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
  const tz = settings.data?.['general.timezone'];
  const [editing, setEditing] = useState<DeviceDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DeviceDto | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['devices'] });
  const remove = useMutation({
    mutationFn: (id: string) => devicesApi.remove(id),
    onSuccess: async () => {
      setDeleting(null);
      await refresh();
    },
  });

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Phones</h1>
        <Button variant="primary" onClick={() => setEditing('new')}>
          Add phone
        </Button>
      </div>
      <p className="max-w-prose text-sm text-muted">
        Add a desk phone by its MAC address (on a sticker under the phone) and it sets itself up:
        account, voicemail and pickup keys.
      </p>
      {tz && !phoneTimezone(tz).supported && (
        <Alert>
          Desk phones don't know the time zone {tz}, so they show UTC. Phones know the US and Canada
          zones, UTC and London.
        </Alert>
      )}
      {phones.isError && <Alert>{phones.error.message}</Alert>}
      {phones.data?.length === 0 && <p className="text-sm text-muted">No phones yet.</p>}
      {phones.data && phones.data.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">MAC</th>
                <th className="px-3 py-2 font-medium">Phone</th>
                <th className="px-3 py-2 font-medium">User</th>
                <th className="px-3 py-2 font-medium">Last set up</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {phones.data.map((d) => (
                <tr key={d.id}>
                  <td className="px-3 py-2 font-mono">{fmtMac(d.mac)}</td>
                  <td className="px-3 py-2">
                    {VENDOR[d.vendor].replace(/ \(.*\)$/, '')} {d.model}
                    {d.label && <span className="text-muted"> · {d.label}</span>}
                  </td>
                  <td className="px-3 py-2">
                    {d.extensionNumber} {d.extensionName}
                    {d.lines.map((l) => (
                      <div key={l.port}>
                        {l.extensionNumber} {l.extensionName}
                        <span className="text-muted"> · port {l.port}</span>
                      </div>
                    ))}
                  </td>
                  <td className="px-3 py-2 text-muted">
                    {d.lastProvisionedAt
                      ? `${new Date(d.lastProvisionedAt).toLocaleString()} from ${d.lastProvisionedIp}`
                      : 'Never'}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <Button onClick={() => setEditing(d)}>Open</Button>{' '}
                    <Button variant="ghost" onClick={() => setDeleting(d)}>
                      Delete
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <PhoneDrawer
          phone={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (d) => {
            await refresh();
            setEditing(d);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="Delete phone"
        message={
          <p>Delete phone {deleting && fmtMac(deleting.mac)}? It stops getting its settings.</p>
        }
        confirmLabel="Delete"
        busy={remove.isPending}
        error={remove.error?.message}
        onCancel={() => {
          setDeleting(null);
          remove.reset();
        }}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </section>
  );
}

function PhoneDrawer({
  phone,
  onClose,
  onSaved,
}: {
  phone: DeviceDto | null;
  onClose: () => void;
  onSaved: (d: DeviceDto) => Promise<void>;
}) {
  const exts = useQuery({ queryKey: ['extensions'], queryFn: extensionsApi.list });
  const [form, setForm] = useState({
    mac: phone ? fmtMac(phone.mac) : '',
    vendor: phone?.vendor ?? ('yealink' as PhoneVendor),
    model: phone?.model ?? '',
    label: phone?.label ?? '',
    extensionId: phone?.extensionId ?? '',
    port2: phone?.lines.find((l) => l.port === 2)?.extensionId ?? '',
  });
  const ata = form.vendor === 'grandstream_ata';
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: DeviceCreate) =>
      phone ? devicesApi.update(phone.id, body) : devicesApi.create(body),
    onSuccess: onSaved,
  });

  function submit() {
    const { port2, ...rest } = form;
    const parsed = DeviceCreateSchema.safeParse({
      ...rest,
      lines: ata && port2 ? [{ port: 2, extensionId: port2 }] : [],
      model: form.model.trim() || null,
      label: form.label.trim() || null,
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  }
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog
      open
      drawer
      onClose={onClose}
      title={phone ? `Phone ${fmtMac(phone.mac)}` : 'New phone'}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={submit} disabled={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {phone && <SetupInfo phone={phone} />}
        <Field label="MAC address" error={errors.mac} hint="Like 00:15:65:ab:cd:ef">
          {(p) => (
            <input
              {...p}
              className={`${inputClass} font-mono`}
              value={form.mac}
              onChange={(e) => set('mac')(e.target.value)}
            />
          )}
        </Field>
        <Field label="Make" error={errors.vendor}>
          {(p) => (
            <select
              {...p}
              className={inputClass}
              value={form.vendor}
              onChange={(e) => set('vendor')(e.target.value)}
            >
              {PHONE_VENDORS.map((v) => (
                <option key={v} value={v}>
                  {VENDOR[v]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Model" error={errors.model} hint="Optional, like T54W">
          {(p) => (
            <input
              {...p}
              className={inputClass}
              value={form.model}
              onChange={(e) => set('model')(e.target.value)}
            />
          )}
        </Field>
        <Field label="Where it is" error={errors.label} hint="Optional, like Front desk">
          {(p) => (
            <input
              {...p}
              className={inputClass}
              value={form.label}
              onChange={(e) => set('label')(e.target.value)}
            />
          )}
        </Field>
        <Field label={ata ? 'Port 1 user' : 'User'} error={errors.extensionId}>
          {(p) => (
            <select
              {...p}
              className={inputClass}
              value={form.extensionId}
              onChange={(e) => set('extensionId')(e.target.value)}
            >
              <option value="">Pick a user…</option>
              {exts.data?.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.number} {x.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {ata && (
          <Field
            label="Port 2 user"
            error={errors.lines}
            hint="Optional: leave empty to switch port 2 off"
          >
            {(p) => (
              <select
                {...p}
                className={inputClass}
                value={form.port2}
                onChange={(e) => set('port2')(e.target.value)}
              >
                <option value="">Nobody</option>
                {exts.data?.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.number} {x.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {form.vendor === 'grandstream' && (
          <p className="text-sm text-muted">
            Grandstream line keys differ by model, so busy-lamp keys aren't set: add them on the
            phone.
          </p>
        )}
        {form.vendor === 'polycom' && (
          <p className="text-sm text-muted">
            Experimental: not tried on a real phone yet. It gets its account, the voicemail light
            and the time; busy-lamp keys and the phonebook aren't set.
          </p>
        )}
        {form.vendor === 'snom' && (
          <p className="text-sm text-muted">
            Experimental: not tried on a real phone yet. It gets its account and busy-lamp keys; set
            the time zone on the phone.
          </p>
        )}
        {save.error && <Alert>{save.error.message}</Alert>}
      </div>
    </Dialog>
  );
}

/** What to type into the phone, or (generic) the settings to enter by hand. */
function SetupInfo({ phone }: { phone: DeviceDto }) {
  const [preview, setPreview] = useState<string | null>(null);
  const load = useMutation({
    mutationFn: () => devicesApi.configPreview(phone.id),
    onSuccess: (r) => setPreview(r.content),
  });
  const creds = useQuery({
    queryKey: ['sip-credentials', phone.extensionId],
    queryFn: () => extensionsApi.credentials(phone.extensionId),
    enabled: phone.vendor === 'generic',
  });
  const row = (k: string, v: string) => (
    <div className="contents">
      <dt className="text-muted">{k}</dt>
      <dd className="font-mono break-all">{v}</dd>
    </div>
  );
  if (phone.vendor === 'generic')
    return (
      <section aria-label="Manual settings" className="rounded-md bg-subtle p-3 text-sm">
        <p className="mb-2">Enter these on the phone:</p>
        {creds.data && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {row('Server', creds.data.server)}
            {row('Port', String(creds.data.port))}
            {row('Transport', creds.data.transport.toUpperCase())}
            {row('Username', creds.data.username)}
            {row('Password', creds.data.password)}
            {row('Voicemail', '*97')}
            {row('Dial plan', creds.data.dialPlan)}
          </dl>
        )}
      </section>
    );
  return (
    <section aria-label="Set up the phone" className="rounded-md bg-subtle p-3 text-sm">
      <p className="mb-2">
        {phone.vendor === 'grandstream_ata'
          ? 'In the adapter’s web page, Maintenance → Upgrade and Provisioning → Config File, set Config Upgrade via to HTTPS and:'
          : phone.vendor === 'polycom' || phone.vendor === 'snom'
            ? 'In the phone’s provisioning (setting server) settings, over HTTPS, or with DHCP option 66, set:'
            : 'In the phone’s web page (Settings → Auto Provision), or with DHCP option 66, set:'}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {phone.vendor === 'grandstream_ata'
          ? row('Config Server Path', phone.provisioningUrl.replace(/^https:\/\/|\/$/g, ''))
          : row('Server URL', phone.provisioningUrl)}
        {row('Username', phone.mac)}
        {row('Password', phone.provisioningPassword)}
      </dl>
      <p className="mt-2 text-muted">
        Then reboot the phone.{' '}
        {phone.lastProvisionedAt
          ? 'It last fetched its settings ' +
            new Date(phone.lastProvisionedAt).toLocaleString() +
            '.'
          : 'It hasn’t fetched its settings yet.'}
      </p>
      <div className="mt-2">
        <Button onClick={() => (preview ? setPreview(null) : load.mutate())}>
          {preview ? 'Hide config' : 'Preview config'}
        </Button>
      </div>
      {load.error && <Alert>{load.error.message}</Alert>}
      {preview && (
        <pre
          aria-label="Config preview"
          className="mt-2 max-h-80 overflow-auto rounded bg-surface p-2 text-xs"
        >
          {preview}
        </pre>
      )}
    </section>
  );
}
