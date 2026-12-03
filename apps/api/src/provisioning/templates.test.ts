// SPDX-License-Identifier: AGPL-3.0-or-later
// Golden files for the phone templates (07 §3): __golden__/ holds what each vendor gets for one
// fixed phone. Update with `vitest -u` and review the diff.
import { describe, expect, it } from 'vitest';
import { phoneTimezone } from '@selfphoneng/shared';
import type { PhonebookEntry, ProvisionContext } from './context.ts';
import { dialRules } from './dialplan.ts';
import { grandstreamAta } from './templates/grandstream-ata.ts';
import { grandstream, grandstreamPhonebook } from './templates/grandstream.ts';
import { gmtOffsetSeconds, polycom, polycomMaster } from './templates/polycom.ts';
import { snom } from './templates/snom.ts';
import { yealink, yealinkPhonebook } from './templates/yealink.ts';

const EXT = {
  number: '101',
  name: 'Dan "D" <Doe> & Co\r\nx = 1',
  sipPassword: 'Ab3dEf9hIj2kLm4nOp6qRs8t',
};
const ctx = (over: Partial<ProvisionContext> = {}): ProvisionContext => ({
  mac: '001565abcdef',
  vendor: 'yealink',
  model: 'T54W',
  host: 'pbx.example.com',
  sipPort: 5060,
  transport: 'udp',
  ext: EXT,
  lines: [{ port: 1, ext: EXT }],
  voicemailNumber: '*97',
  blf: [
    { number: '102', label: 'Ann Lee' },
    { number: '701', label: '701' },
  ],
  timezone: { ...phoneTimezone('America/Chicago'), iana: 'America/Chicago' },
  provUrl: 'https://pbx.example.com/prov/',
  provUser: '001565abcdef',
  provPassword: 'Pr0vPassw0rdXyZ12345',
  phonebookUrl:
    'https://001565abcdef:Pr0vPassw0rdXyZ12345@pbx.example.com/prov/phonebook/001565abcdef.xml',
  ownerUserId: null,
  ntpServer: 'pool.ntp.org',
  dialRules: dialRules(['NXXNXXXXXX', '1NXXNXXXXXX'], [3]),
  ...over,
});
const book: PhonebookEntry[] = [
  { name: 'Ann Lee', numbers: [{ label: 'Extension', number: '102' }] },
  {
    name: 'Acme <Supplies> & "Parts"',
    numbers: [
      { label: 'office', number: '13125551234' },
      { label: 'mobile', number: '13125559876' },
    ],
  },
];

describe('phone templates', () => {
  it('Grandstream HT802: a user per port; an empty port is switched off', async () => {
    const ann = { number: '102', name: 'Ann Lee', sipPassword: 'Zz9yXx8wVv7uTt6sRr5qPp4o' };
    const two = grandstreamAta(
      ctx({
        vendor: 'grandstream_ata',
        model: 'HT802',
        lines: [
          { port: 1, ext: EXT },
          { port: 2, ext: ann },
        ],
      }),
    );
    await expect(two).toMatchFileSnapshot('./__golden__/grandstream-ata.xml');
    expect(two).not.toMatch(/^x = 1/m);
    const one = grandstreamAta(ctx({ vendor: 'grandstream_ata' }));
    expect(one).toContain('<P271>1</P271>');
    expect(one).toContain('<P401>0</P401>');
    expect(one).toContain('<P734></P734>');
    expect(one).not.toContain('P4201');
  });

  it('Yealink config: account, BLF keys (the rest cleared), time, phonebook, provisioning', async () => {
    const out = yealink(ctx());
    await expect(out).toMatchFileSnapshot('./__golden__/yealink.cfg');
    // a name can't start a new line (and so a new setting)
    expect(out).not.toMatch(/^x = 1/m);
    expect(out).toContain('linekey.4.type = 0');
    expect(out).toContain('linekey.33.type = 0');
    expect(out).not.toContain('linekey.34');
    expect(out).toMatch(/^dialplan\.dialnow\.rule\.1 = 911$/m);
    expect(out).toMatch(/^dialplan\.dialnow\.rule\.20 =$/m);
  });

  it('Grandstream config: XML-escaped values', async () => {
    const out = grandstream(ctx({ vendor: 'grandstream' }));
    await expect(out).toMatchFileSnapshot('./__golden__/grandstream.xml');
    expect(out).toContain('<P3>Dan &quot;D&quot; &lt;Doe&gt; &amp; Co  x = 1</P3>');
  });

  it('Polycom: the master file names the account file; values escaped', async () => {
    const c = ctx({ vendor: 'polycom', mac: '0004f2abcdef' });
    expect(polycomMaster(c)).toContain('CONFIG_FILES="phone-0004f2abcdef.cfg"');
    const out = polycom(c);
    await expect(out).toMatchFileSnapshot('./__golden__/polycom.cfg');
    expect(out).toContain('reg.1.displayName="Dan &quot;D&quot; &lt;Doe&gt; &amp; Co  x = 1"');
    expect(out).toContain('tcpIpApp.sntp.gmtOffset="-21600"');
    expect(gmtOffsetSeconds('-3:30')).toBe(-12600);
    expect(gmtOffsetSeconds('0')).toBe(0);
  });

  it('Snom: account and BLF keys after the two line keys; the port only when unusual', async () => {
    const out = snom(ctx({ vendor: 'snom', mac: '000413abcdef' }));
    await expect(out).toMatchFileSnapshot('./__golden__/snom.xml');
    expect(out).toContain('<user_host idx="1" perm="">pbx.example.com</user_host>');
    expect(out).toContain('<fkey idx="2" context="active" label="Ann Lee"');
    expect(out).toContain('blf sip:102@pbx.example.com;user=phone</fkey>');
    expect(snom(ctx({ vendor: 'snom', sipPort: 5070 }))).toContain('>pbx.example.com:5070<');
  });

  it('phonebooks', async () => {
    await expect(yealinkPhonebook(book)).toMatchFileSnapshot('./__golden__/yealink-phonebook.xml');
    await expect(grandstreamPhonebook(book)).toMatchFileSnapshot(
      './__golden__/grandstream-phonebook.xml',
    );
  });

  it('a zone phones don’t know falls back to UTC', () => {
    expect(phoneTimezone('Asia/Tokyo')).toEqual({
      yealinkOffset: '0',
      yealinkName: 'UTC',
      posix: 'UTC0',
      supported: false,
    });
    expect(phoneTimezone('America/St_Johns').yealinkOffset).toBe('-3:30');
  });
});
