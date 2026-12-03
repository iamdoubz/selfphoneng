// SPDX-License-Identifier: AGPL-3.0-or-later
// /api/devices (04 §7.3, 07 §1): desk phones. The provisioning password (20 chars) is made here,
// stored encrypted, and shown to admins: they type it into the phone. Admin only.
import { asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  DeviceCreateSchema,
  DeviceUpdateSchema,
  type DeviceCreate,
  type DeviceDto,
  type ListResponse,
} from '@selfphoneng/shared';
import { requireAdmin } from '../auth/guards.ts';
import { decrypt, encrypt, randomAlnum } from '../crypto/secrets.ts';
import type { Db } from '../db/client.ts';
import { deviceLines, devices, extensions } from '../db/schema.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { loadContext, provisioningUrl } from '../provisioning/context.ts';
import { grandstreamAta } from '../provisioning/templates/grandstream-ata.ts';
import { grandstream } from '../provisioning/templates/grandstream.ts';
import { polycom } from '../provisioning/templates/polycom.ts';
import { snom } from '../provisioning/templates/snom.ts';
import { yealink } from '../provisioning/templates/yealink.ts';
import { audit } from '../services/audit.ts';

type Row = typeof devices.$inferSelect;
type Ext = { number: string; name: string };
type Line = DeviceDto['lines'][number];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const IdParams = z.object({ id: z.uuid() });
const isUniqueViolation = (e: unknown) =>
  ((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === '23505';
const fmtMac = (m: string) => m.match(/../g)!.join(':');

export async function deviceRoutes(app: FastifyInstance) {
  const { db } = app;
  app.addHook('preHandler', requireAdmin);

  const toDto = (d: Row, e: Ext, lines: Line[] = []): DeviceDto => ({
    id: d.id,
    mac: d.mac,
    vendor: d.vendor as DeviceDto['vendor'],
    model: d.model,
    label: d.label,
    extensionId: d.extensionId,
    extensionNumber: e.number,
    extensionName: e.name,
    lines: lines.map(({ port, extensionId, extensionNumber, extensionName }) => ({
      port,
      extensionId,
      extensionNumber,
      extensionName,
    })),
    provisioningUrl: provisioningUrl(app.config),
    provisioningPassword: decrypt(d.provisioningPasswordEnc),
    lastProvisionedAt: d.lastProvisionedAt?.toISOString() ?? null,
    lastProvisionedIp: d.lastProvisionedIp,
    createdAt: d.createdAt.toISOString(),
  });

  async function getDevice(id: string) {
    const [r] = await db
      .select({ d: devices, e: { number: extensions.number, name: extensions.name } })
      .from(devices)
      .innerJoin(extensions, eq(extensions.id, devices.extensionId))
      .where(eq(devices.id, id));
    if (!r) throw notFound('Phone not found');
    return r;
  }
  async function getExt(dbx: Db | Tx, id: string): Promise<Ext> {
    const [e] = await dbx
      .select({ number: extensions.number, name: extensions.name })
      .from(extensions)
      .where(eq(extensions.id, id));
    if (!e) throw badRequest('That user no longer exists');
    return e;
  }
  /** Lines after the first, for these devices. */
  async function linesOf(ids: string[]): Promise<(Line & { deviceId: string })[]> {
    if (!ids.length) return [];
    return db
      .select({
        deviceId: deviceLines.deviceId,
        port: deviceLines.port,
        extensionId: deviceLines.extensionId,
        extensionNumber: extensions.number,
        extensionName: extensions.name,
      })
      .from(deviceLines)
      .innerJoin(extensions, eq(extensions.id, deviceLines.extensionId))
      .where(inArray(deviceLines.deviceId, ids))
      .orderBy(asc(deviceLines.port));
  }
  const dtoOf = async (d: Row, e: Ext) => toDto(d, e, await linesOf([d.id]));
  /** Only an ATA has more than one line; each must be a user that exists. */
  async function setLines(dbx: Tx, deviceId: string, vendor: string, lines: DeviceCreate['lines']) {
    if (lines === undefined) return;
    if (lines.length && vendor !== 'grandstream_ata')
      throw badRequest('Only an analog adapter has a second line');
    for (const l of lines) await getExt(dbx, l.extensionId);
    await dbx.delete(deviceLines).where(eq(deviceLines.deviceId, deviceId));
    if (lines.length) await dbx.insert(deviceLines).values(lines.map((l) => ({ deviceId, ...l })));
  }

  app.get('/api/devices', async (): Promise<ListResponse<DeviceDto>> => {
    const rows = await db
      .select({ d: devices, e: { number: extensions.number, name: extensions.name } })
      .from(devices)
      .innerJoin(extensions, eq(extensions.id, devices.extensionId))
      .orderBy(asc(extensions.number), asc(devices.mac));
    const lines = await linesOf(rows.map((r) => r.d.id));
    return {
      items: rows.map((r) =>
        toDto(
          r.d,
          r.e,
          lines.filter((l) => l.deviceId === r.d.id),
        ),
      ),
      nextCursor: null,
    };
  });

  app.get('/api/devices/:id', async (req) => {
    const r = await getDevice(IdParams.parse(req.params).id);
    return dtoOf(r.d, r.e);
  });

  app.post('/api/devices', async (req, reply) => {
    const { lines, ...body } = DeviceCreateSchema.parse(req.body);
    const e = await getExt(db, body.extensionId);
    let d: Row;
    try {
      d = await db.transaction(async (tx) => {
        const [row] = (await tx
          .insert(devices)
          .values({ ...body, provisioningPasswordEnc: encrypt(randomAlnum(20)) })
          .returning()) as [Row];
        await setLines(tx, row.id, row.vendor, lines);
        return row;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`${fmtMac(body.mac)} is already added`);
      throw err;
    }
    await audit(db, {
      actorUserId: req.user!.id,
      actorIp: req.ip,
      action: 'create',
      entityType: 'device',
      entityId: d.id,
      summary: `Added ${body.vendor} phone ${fmtMac(d.mac)} for ${e.number} (${e.name})`,
      diff: { after: { ...body, lines } },
    });
    return reply.code(201).send(await dtoOf(d, e));
  });

  app.patch('/api/devices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { lines, ...body } = DeviceUpdateSchema.parse(req.body);
    await getDevice(id);
    const e = body.extensionId ? await getExt(db, body.extensionId) : null;
    let d: Row;
    try {
      d = await db.transaction(async (tx) => {
        const [row] = (await tx
          .update(devices)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(devices.id, id))
          .returning()) as [Row];
        // A phone that's no longer an ATA keeps one line.
        await setLines(
          tx,
          id,
          row.vendor,
          row.vendor === 'grandstream_ata' ? lines : (lines ?? []),
        );
        return row;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`${fmtMac(body.mac!)} is already added`);
      throw err;
    }
    await audit(db, {
      actorUserId: req.user!.id,
      actorIp: req.ip,
      action: 'update',
      entityType: 'device',
      entityId: id,
      summary: `Updated phone ${fmtMac(d.mac)}`,
      diff: { after: { ...body, lines } },
    });
    return dtoOf(d, e ?? (await getDevice(id)).e);
  });

  app.delete('/api/devices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { d } = await getDevice(id);
    await db.delete(devices).where(eq(devices.id, id));
    await audit(db, {
      actorUserId: req.user!.id,
      actorIp: req.ip,
      action: 'delete',
      entityType: 'device',
      entityId: id,
      summary: `Removed phone ${fmtMac(d.mac)}`,
    });
    return { ok: true };
  });

  /** The file the phone would get, passwords masked (04 §7.3). */
  app.get('/api/devices/:id/config-preview', async (req) => {
    const { d } = await getDevice(IdParams.parse(req.params).id);
    // The file with the account (Polycom: not the master file that names it).
    const files: Record<string, [file: string, render: typeof yealink]> = {
      yealink: [`${d.mac}.cfg`, yealink],
      grandstream: [`cfg${d.mac}.xml`, grandstream],
      grandstream_ata: [`cfg${d.mac}.xml`, grandstreamAta],
      polycom: [`phone-${d.mac}.cfg`, polycom],
      snom: [`snom<model>-${d.mac.toUpperCase()}.htm`, snom],
    };
    const [file, render] = files[d.vendor] ?? [];
    if (!file || !render)
      throw badRequest('Nothing is served to this kind of phone: set it up by hand');
    const { ctx } = (await loadContext(db, app.config, d.mac))!;
    // Both secrets wherever they appear (the phonebook URL carries the provisioning password).
    const content = ctx.lines
      .reduce((s, l) => s.replaceAll(l.ext.sipPassword, '********'), render(ctx))
      .replaceAll(ctx.provPassword, '********');
    return {
      file,
      content,
      /** The company time zone isn't in the phone table: phones show UTC. */
      timezoneWarning: !ctx.timezone.supported,
    };
  });
}
