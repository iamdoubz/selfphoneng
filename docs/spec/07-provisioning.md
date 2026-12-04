# 07 — Phone provisioning (desk phones, softphones, mobile)

## 1. How it works

1. Admin adds a device: MAC + vendor + model + extension (`/admin/devices`).
   The api generates `provisioning_password` (20 chars).
2. The phone learns the provisioning URL in one of three ways: DHCP option 66
   (`https://pbx.example.com/prov/`), typed into the phone's web UI, or the vendor's redirect service
   (not supported in v1).
3. The phone requests its file over HTTPS with HTTP Basic auth:
   username = MAC (12 lowercase hex), password = provisioning password.
4. The api renders the file from the vendor template with that extension's data.

Code: `apps/api/src/provisioning/`. Templates are TypeScript functions
(`templates/yealink.ts`, `templates/grandstream.ts`, `templates/polycom.ts`, `templates/snom.ts`) that take a
`ProvisionContext` and return a string. No template engine dependency.

```ts
type ProvisionContext = {
  mac: string; vendor: string; model?: string;
  host: string;                    // PUBLIC_HOSTNAME
  sipPort: number; transport: 'udp'|'tcp'|'tls';
  ext: { number: string; name: string; sipPassword: string; voicemailNumber: '*97' };
  blf: { number: string; label: string }[];      // from extensions.blf_numbers
  timezone: { iana: string; yealinkOffset: string; yealinkName: string; posix: string };
  provUrl: string; provUser: string; provPassword: string;
  phonebookUrl: string;
  ntpServer: string;               // default 'pool.ntp.org'
  dialRules: DialRule[];           // dialplan.ts: 911/9911, enabled routes, internal lengths, * codes
};
```

## 2. Endpoints (`routes/provisioning.ts`, no session auth)

| Path | Vendor | Notes |
|---|---|---|
| `GET /prov/<mac>.cfg` | Yealink (also Polycom master, see §3.3) | MAC lowercase. Decide by `devices.vendor` |
| `GET /prov/y0000000000<xx>.cfg` | Yealink common file | Return an empty valid file `#!version:1.0.0.1\n` |
| `GET /prov/cfg<mac>.xml` | Grandstream (desk phones, and the HT802 ATA: §3.7) | |
| `GET /prov/phone-<mac>.cfg` | Polycom (§3.3) | the account file the master file names |
| `GET /prov/snom<model>-<MAC>.htm` | Snom (§3.5) | the phone sends its MAC in capitals; `snom<model>.htm` is a 404 |
| `GET /prov/phonebook/<mac>.xml` | both | extensions + the phone owner's contacts + company phonebook (11 §6.2), vendor-specific XML |
| `GET /prov/linphone/<token>.xml` | Linphone (§5) | token auth instead of Basic |

Rules:
- Unknown MAC or wrong/missing Basic auth → the same 401 with `WWW-Authenticate: Basic realm="selfphoneng"`
  (an unknown MAC was a 404 until 2026-10-21: the difference told which MACs exist, 08 §6).
  Both get logged with IP. Rate limit: 20 requests / 10 min per IP; after 10 failures, block that IP for 1 h.
- If `provisioning.lanOnly` is true and the client IP isn't in `network.localNets` → 403.
- On success: update `last_provisioned_at`, `last_provisioned_ip`. Set `Cache-Control: no-store`.
- Never serve over plain HTTP. The reverse proxy only listens on 443. (Old phones that can't do modern TLS are not supported.)

As built (M10-T1), `routes/provisioning.ts` + `provisioning/limiter.ts`:
- A request **without** an `Authorization` header gets the 401 but isn't a failure: phones ask without
  credentials first and retry after the challenge. Failures are requests with credentials that
  don't match: a wrong password, an unknown MAC, or a file for another vendor; 10 within an hour
  block the IP for an hour (429).
- The 20 requests / 10 min limit applies to clients **outside** `network.localNets`: an office's
  phones rebooting together behind one address would pass it in a minute. Failures count for all.
- The Basic auth user name is the 12-hex MAC (either case); it can't carry colons (Basic auth splits
  at the first one). The Yealink common file `y0000000000xx.cfg` is served without auth (it's empty).
- Unrecognized file names (phones ask for several) are a plain 404 and not a failure.
- Desk phones are provisioned for UDP on `sip.udpPort`. Templates in M10-T1 hold the account,
  voicemail, pickup codes and the provisioning settings; BLF keys, time zone and the phonebook come
  with M10-T2. `scripts/e2e/m10-t1.mjs` registers a baresip phone with only the account from the
  served file.
- Vendors offered: Yealink, Grandstream, generic (Polycom stays a stretch goal). From 2026-11-10
  also Polycom and Snom, both experimental (§3.3, §3.5).
- As built (2026-11-10): the file table in `routes/provisioning.ts` maps each file name to what
  each make gets for it, since Yealink's config and Polycom's master file share `<mac>.cfg`. A
  name asked by a phone of another make is still a failure; a name no make uses is a plain 404.

## 3. Templates

The key names below come from vendor documentation. Each one is marked
**(verify per model)**. Before marking M10 done, test on at least one real
Yealink and one Grandstream phone, or the vendor's config validator.

### 3.1 Yealink (T3x/T4x/T5x)

```
#!version:1.0.0.1
## account 1
account.1.enable = 1
account.1.label = {ext.number} {ext.name}
account.1.display_name = {ext.name}
account.1.auth_name = {ext.number}
account.1.user_name = {ext.number}
account.1.password = {ext.sipPassword}
account.1.sip_server.1.address = {host}
account.1.sip_server.1.port = {sipPort}
account.1.sip_server.1.transport_type = {0 udp | 1 tcp | 2 tls}
account.1.sip_server.1.expires = 300
account.1.dtmf.type = 1
account.1.subscribe_mwi_to_vm = 1
voice_mail.number.1 = *97
features.pickup.direct_pickup_enable = 1
features.pickup.direct_pickup_code = **
features.pickup.group_pickup_enable = 1
features.pickup.group_pickup_code = *8
## BLF keys (start at linekey 2; linekey 1 is the line)
linekey.{n}.type = 16
linekey.{n}.line = 1
linekey.{n}.value = {blf.number}
linekey.{n}.label = {blf.label}
linekey.{n}.pickup_value = **{blf.number}
## time
local_time.time_zone = {timezone.yealinkOffset}
local_time.time_zone_name = {timezone.yealinkName}
local_time.ntp_server1 = {ntpServer}
## phonebook
remote_phonebook.data.1.url = {phonebookUrl}
remote_phonebook.data.1.name = Company
## keep provisioning
static.auto_provision.server.url = {provUrl}
static.auto_provision.server.username = {provUser}
static.auto_provision.server.password = {provPassword}
static.auto_provision.repeat.enable = 1
static.auto_provision.repeat.minutes = 1440
```
Phonebook XML:
```xml
<YealinkIPPhoneDirectory>
  <DirectoryEntry><Name>Dan Doe</Name><Telephone>101</Telephone></DirectoryEntry>
</YealinkIPPhoneDirectory>
```

### 3.2 Grandstream (GRP/GXP)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<gs_provision version="1">
  <mac>{mac}</mac>
  <config version="1">
    <P271>1</P271>                     <!-- account 1 active -->
    <P270>{ext.number} {ext.name}</P270> <!-- account name -->
    <P47>{host}:{sipPort}</P47>        <!-- SIP server -->
    <P35>{ext.number}</P35>            <!-- SIP user ID -->
    <P36>{ext.number}</P36>            <!-- auth ID -->
    <P34>{ext.sipPassword}</P34>       <!-- password -->
    <P3>{ext.name}</P3>                <!-- display name -->
    <P33>*97</P33>                     <!-- voicemail -->
    <P130>{0 udp | 1 tcp | 2 tls}</P130>
    <P32>5</P32>                       <!-- register expiration, minutes -->
    <P212>2</P212>                     <!-- config upgrade via HTTPS -->
    <P237>{host}/prov</P237>           <!-- config server path -->
    <P1360>{provUser}</P1360>          <!-- HTTP(S) username -->
    <P1361>{provPassword}</P1361>      <!-- HTTP(S) password -->
    <P30>{ntpServer}</P30>
    <P64>{timezone.posix}</P64>
  </config>
</gs_provision>
```
All P-values are **(verify per model)**. BLF/MPK keys on Grandstream differ by
model family, so they are **left out of v1**. Show a note in the UI.
All XML values must be XML-escaped.

### 3.3 Polycom (VVX)
Stretch goal for M10. Serve `<mac>.cfg` as a master config whose `CONFIG_FILES`
points to `phone-<mac>.cfg` with `reg.1.address`, `reg.1.auth.userId`,
`reg.1.auth.password`, `reg.1.server.1.address`, `msg.mwi.1.subscribe`. Mark as experimental.

As built (2026-11-10, owner: more phone vendors), `templates/polycom.ts`, **experimental**:
- `<mac>.cfg`: `<APPLICATION APP_FILE_PATH="sip.ld" CONFIG_FILES="phone-<mac>.cfg" …/>`. No
  firmware is served: `sip.ld` is a 404 and the phone keeps what it has.
- `phone-<mac>.cfg` (`<polycomConfig>`): the parameters above plus `reg.1.displayName`,
  `reg.1.label`, `reg.1.server.1.port`, `.transport` (`UDPOnly`), `.expires` (300),
  `msg.mwi.1.callBackMode` (`contact`) and `.callBack` (`*97`), `tcpIpApp.sntp.address` and
  `.gmtOffset` (seconds, from the Yealink offset in the zone table). All **(verify per model)**.
- Not set: BLF keys (`attendant.resourceList`), the phonebook (`<mac>-directory.xml`), daylight
  saving rules (the phone's defaults are the US ones), dial rules.
- **Open:** a real VVX. Until then the Phones page says experimental.

### 3.5 Snom (D-series)
As built (2026-11-10), `templates/snom.ts`, **experimental**. From Snom's "Auto Provisioning" and
"Desk Phone Configuration Files" pages (service.snom.com): with the setting server
`https://<host>/prov/` the phone asks for `snom<model>.htm`, then `snom<model>-<MAC>.htm`.
```xml
<?xml version="1.0" encoding="utf-8"?>
<settings>
  <phone-settings>
    <user_active idx="1" perm="">on</user_active>
    <user_realname idx="1" perm="">{ext.name}</user_realname>
    <user_name idx="1" perm="">{ext.number}</user_name>
    <user_pass idx="1" perm="">{ext.sipPassword}</user_pass>
    <user_host idx="1" perm="">{host}</user_host>   <!-- :{sipPort} only when not 5060 -->
  </phone-settings>
  <functionKeys e="2">
    <fkey idx="{n}" context="active" label="{blf.label}" lp="on" default_text="$name" perm="">blf sip:{blf.number}@{host};user=phone</fkey>
  </functionKeys>
</settings>
```
- Only settings those pages show. BLF keys start at `idx="2"` (the first two keys are taken to be
  the phone's lines): **(verify per model)**.
- Not set, until the names are taken from Snom's settings reference or a real phone's export:
  the time zone (Snom has its own zone codes, like `GER+1`), NTP, the voicemail key, the
  phonebook (`<tbook>`), dial rules, and keeping the setting server's user name and password.
- **Open:** a real Snom: does it send the Basic auth it was given for the setting server, and
  which keys are free for BLF.

### 3.6 Not built: Fanvil, Gigaset, Cisco
Wanted (09, To chase next). Each waits for a config sample that can be trusted (the vendor's
template or a real phone's export, never memory):
- **Fanvil**: asks for `<mac>.cfg` (the name Yealink and Polycom use: the make decides, as now).
  The file format differs by firmware (text, XML); no sample at hand.
- **Gigaset**: its newer desk phones take a Snom-like XML; DECT bases have their own.
- **Cisco**: SPA/MPP phones take `<flat-profile>` XML (as the ATAs in 09); 7900/8800 phones on
  enterprise firmware need TFTP and aren't planned.

### 3.7 Grandstream HT802 V2 (analog adapter)
Vendor `grandstream_ata`, template `templates/grandstream-ata.ts`, served as `cfg<mac>.xml` like
the desk phones. One user per FXS port: port 1 is `devices.extension_id`, port 2 a
`device_lines` row (02). The Phones page asks for a port 2 user; only this vendor takes one.

P-values were read from the unit's own web UI (firmware 1.0.11.4, 2026-12-02), not from memory.
Port 2 is port 1 + 700 for most fields, but not all:

| Field | Port 1 | Port 2 |
|---|---|---|
| Account Active | P271 | P401 |
| Name | P3 | P703 |
| Primary SIP Server | P47 | P747 |
| Outbound Proxy | P48 | P748 |
| SIP User ID / Authenticate ID | P35 / P36 | P735 / P736 |
| SIP Authentication Password | P34 | P734 |
| SIP Transport (0 UDP) | P130 | P830 |
| SIP Registration | P31 | P731 |
| Register Expiration, minutes (5; the ATA's 60 kept a port unreachable after an Asterisk restart) | P32 | P732 |
| Allow Incoming SIP Messages from SIP Proxy Only | P243 | P743 |
| Fax Mode (1 Pass-Through) | P228 | P710 |
| Dial Plan (dialplan.ts, Grandstream form) | P4200 | P4201 |

Device-wide: Config Upgrade via P212 (2 = HTTPS), Config Server Path P237 (`<host>/prov`, no
scheme), Config Server Username/Password P1360/P1361. A port with no user is switched off and its
account cleared. Not set: time zone (only the caller-ID clock uses it), vocoders and DTMF (the
defaults, PCMU and RFC2833 first, are what we want), `P8467` (Download and Process All Available
Config Files: either works). The config export leaves the passwords out.
- **Open:** a real HT802 fetching the file: does it send Basic auth with P1360/P1361, and does
  it register both ports from it.

### 3.4 Timezone mapping
`provisioning/timezones.ts`: a table for at least the US/Canada zones (Eastern, Central,
Mountain, Arizona, Pacific, Alaska, Hawaii, Atlantic, Newfoundland) plus UTC and London,
mapping IANA → Yealink offset/name → POSIX TZ string. Anything else falls back to UTC with a UI warning.

As built (M10-T2):
- The table is `packages/shared/src/phone-timezones.ts` (the Phones page warns from it too), with
  aliases (Toronto, Detroit, Winnipeg, Edmonton, Boise, Vancouver). Yealink names and the POSIX
  form for Grandstream `P64` are **(verify per model)**.
- Yealink BLF keys start at line key 2, labeled with the extension's name (the number for
  anything else, e.g. a parking slot), and keys up to 33 past the last BLF are written `type = 0`
  so removed BLFs disappear from the phone.
- Phonebook: every extension, then the company contacts (`owner_user_id` null) that have numbers.
  The URL in the config carries the phone's credentials
  (`https://<mac>:<password>@<host>/prov/phonebook/<mac>.xml`): phones fetch it like the config.
  Grandstream gets `P330 = 3` (HTTPS), `P331` = that path without `.xml` and asks for
  `<path>/phonebook.xml`, which is served too; `P332 = 1440`. All **(verify per model)**.
- NTP server: `pool.ntp.org` (no setting). Golden files for both vendors and both phonebooks:
  `apps/api/src/provisioning/__golden__/` (update with `vitest -u`, review the diff).

## 4. Generic devices
Vendor `generic`: no file is served. The device page shows manual settings instead:
server, port, transport, username, password (reveal), voicemail `*97`.

## 5. Softphone apps (desktop + mobile)

Recommended open source apps (put in the user's "Set up a phone app" page):
- **Linphone** (Android, iOS, Windows, macOS, Linux; GPL). Supports remote provisioning via QR code.
- **MicroSIP** (Windows; GPL). Manual setup.
- **Baresip** (Linux, CLI; BSD). Manual setup, also used in our tests.

Linphone provisioning:
- `GET /api/extensions/:id/softphone-qr` (admin) or `GET /api/me/softphone-qr` returns a PNG QR (via
  `qrcode`) of `https://<host>/prov/linphone/<token>.xml`.
- `token` = base64url(`extensionId` + `.` + `expiryUnix` + `.` + HMAC-SHA256(APP_SECRET, extensionId + expiry)), valid 24 h.
  It is stateless, so there's no table. Regenerating the SIP password makes old configs useless anyway.
- XML:
```xml
<?xml version="1.0" encoding="UTF-8"?>
<config xmlns="http://www.linphone.org/xsds/lpconfig.xsd">
  <section name="proxy_0">
    <entry name="reg_proxy">&lt;sip:{host}:{sipPort};transport={udp|tcp|tls}&gt;</entry>
    <entry name="reg_identity">"{name}" &lt;sip:{ext}@{host}&gt;</entry>
    <entry name="reg_expires">600</entry>
    <entry name="reg_sendregister">1</entry>
  </section>
  <section name="auth_info_0">
    <entry name="username">{ext}</entry>
    <entry name="passwd">{sipPassword}</entry>
    <entry name="domain">{host}</entry>
  </section>
</config>
```
**(verify against Linphone's remote provisioning docs)**

As built (M10-T3), `provisioning/linphone.ts`:
- The `auth_info_0` keys (`username`, `passwd`, `domain`) match liblinphone's `AuthInfo` config
  reader; the `proxy_0` keys are its classic names and stay **(verify)** until a phone scans it.
- Both QR endpoints return JSON `{url, qr, expiresAt}` (`qr` = PNG data URL from `qrcode`), not a
  bare PNG: the page shows the link too, for desktop Linphone. Each is in the audit log like
  revealing the SIP password (the config carries it).
- The token is case-sensitive, so `/prov/linphone/…` is matched before the other files are
  lower-cased; a bad or expired token is a 404 and counts as a failure (07 §2 limits).
  `provisioning.lanOnly` applies to it too: a mobile off the LAN can't fetch it then.
- The display name's `"` becomes `'` in `reg_identity` (it sits inside a SIP quoted string).
- "Set up a phone app" is a section of `/me/settings` and of the admin Credentials tab.

Mobile limitation (state it plainly in the UI and admin guide): without push
notifications, iOS and battery-optimized Android apps miss calls while in the
background. A push gateway is a v2 item (13 §6; our own app, 13, has the same limit in v1). For v1, recommend the desk phone + browser softphone,
or call forwarding to a mobile number (CFNA) as the fallback.
