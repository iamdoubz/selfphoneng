// SPDX-License-Identifier: AGPL-3.0-or-later
// Grandstream HT802 V2 analog adapter, cfg<mac>.xml (07 §3.7): one user per FXS port. P-values
// read from the unit's own web UI (firmware 1.0.11.4, 2026-12-02). Port 2 isn't port 1 + 700
// for every field, so each port lists its own.
// ponytail: time zone left to the ATA (only the caller-ID clock uses it); P64=customize + P246
// when someone asks. Vocoders and DTMF keep their defaults (PCMU, RFC2833 first).
import { xml, type ProvisionContext } from '../context.ts';
import { grandstreamDialPlan } from '../dialplan.ts';

const TRANSPORT = { udp: 0, tcp: 1, tls: 2 } as const;

const PORTS = {
  1: {
    active: 271,
    name: 3,
    server: 47,
    proxy: 48,
    user: 35,
    auth: 36,
    password: 34,
    transport: 130,
    register: 31,
    expires: 32,
    proxyOnly: 243,
    fax: 228,
    dialPlan: 4200,
  },
  2: {
    active: 401,
    name: 703,
    server: 747,
    proxy: 748,
    user: 735,
    auth: 736,
    password: 734,
    transport: 830,
    register: 731,
    expires: 732,
    proxyOnly: 743,
    fax: 710,
    dialPlan: 4201,
  },
} as const;

export function grandstreamAta(c: ProvisionContext): string {
  const p = (n: number, v: string | number, note: string) =>
    `    <P${n}>${xml(String(v))}</P${n}>${' '.repeat(Math.max(1, 34 - String(v).length))}<!-- ${note} -->`;
  const dialPlan = grandstreamDialPlan(c.dialRules);
  const port = (n: 1 | 2) => {
    const P = PORTS[n];
    const ext = c.lines.find((l) => l.port === n)?.ext;
    // An empty port is switched off and its account cleared, so a removed user stops working.
    if (!ext)
      return [
        p(P.active, 0, `port ${n} off`),
        p(P.server, '', `port ${n} SIP server`),
        p(P.user, '', `port ${n} SIP user ID`),
        p(P.auth, '', `port ${n} auth ID`),
        p(P.password, '', `port ${n} password`),
      ];
    return [
      p(P.active, 1, `port ${n} active`),
      p(P.name, ext.name, `port ${n} name`),
      p(P.server, `${c.host}:${c.sipPort}`, `port ${n} SIP server`),
      p(P.proxy, '', `port ${n} outbound proxy`),
      p(P.user, ext.number, `port ${n} SIP user ID`),
      p(P.auth, ext.number, `port ${n} auth ID`),
      p(P.password, ext.sipPassword, `port ${n} password`),
      p(P.transport, TRANSPORT[c.transport], `port ${n} SIP transport`),
      p(P.register, 1, `port ${n} SIP registration`),
      // Minutes; the ATA's 60 left a port unreachable for up to an hour after Asterisk restarted.
      // 5 like the desk phones (Yealink, Polycom: 300 s).
      p(P.expires, 5, `port ${n} register expiration (min)`),
      p(P.proxyOnly, 1, `port ${n} SIP from the PBX only`),
      p(P.fax, 1, `port ${n} fax: pass-through`),
      p(P.dialPlan, dialPlan, `port ${n} dial plan`),
    ];
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gs_provision version="1">',
    `  <mac>${c.mac}</mac>`,
    '  <config version="1">',
    ...port(1),
    ...port(2),
    p(212, 2, 'config upgrade via HTTPS'),
    p(237, `${c.host}/prov`, 'config server path'),
    p(1360, c.provUser, 'config server username'),
    p(1361, c.provPassword, 'config server password'),
    '  </config>',
    '</gs_provision>',
    '',
  ].join('\n');
}
