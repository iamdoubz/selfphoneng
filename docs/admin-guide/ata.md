# Analog phones (ATAs)

An analog telephone adapter (ATA) connects ordinary phones, with a phone cord, to SelfPhoneNG.
Each port of the ATA is one user's phone. Calls, voicemail (with the stutter dial tone when a
message waits), `*` codes, [hold and transfer](#hold-and-transfer) with the hook flash, and 911 all work.

A Grandstream HT802 V2 can set itself up, like the desk phones: see
[Automatic setup](#automatic-setup-grandstream-ht802-v2). Other adapters you set up by hand, in
their own web page, as below.

Field names below are from the HT802 V2 (firmware 1.0.11.4); other HT80x/HT81x models and firmware
versions may name them a little differently.

## Automatic setup (Grandstream HT802 V2)

1. **Users**: one user for each port you'll use (port 2 can stay empty).
2. **Phones** → **Add phone**: the MAC (on the label underneath), make **Grandstream HT802
   analog adapter**, the **Port 1 user** and, if you use it, the **Port 2 user**. Save.
3. The phone's drawer shows the **Config Server Path**, **Username** and **Password**. In the
   adapter's web page, **Maintenance** → **Upgrade and Provisioning** → **Config File**: set
   **Config Upgrade via** to **HTTPS** and enter those three. Click **Apply**, then reboot the
   adapter.
4. **Phones** shows when it last fetched its settings; its **Status** page shows both ports
   **Registered**.

It gets each port's account, the dial plan, fax pass-through, and "SIP messages from the PBX
only". A port with no user is switched off. After changing outbound routes or numbering, reboot
the adapter so it fetches the new dial plan.

## Setting it up by hand

### 1. In SelfPhoneNG

1. **Users**: one user for each port you'll use (port 2 can stay empty).
2. Open the user, **Credentials** tab (the last one; greyed out until the user has an extension
   number: give them one on **General** and save), **Reveal password**. Keep the server, port, username,
   password and **dial plan** at hand. Viewing it is recorded in the audit log.

You don't need to add the ATA on the Phones page: "Other (set up by hand)" there shows the same
settings, and is only for one line per device.

### 2. On the ATA (Grandstream HT802 V2)

Plug the ATA into the office network and find its address (in the router's list of devices, or
dial `***` then `02` on the analog phone to hear it). Open `http://<its address>`. The admin
password is on the label underneath; change it after you sign in.

On **FXS PORT 1** (and **FXS PORT 2** with the second user):

| Field | Value |
|---|---|
| Profile Active | Yes |
| Primary SIP Server | the server and port from the Credentials tab, for example `pbx.example.com:5060` |
| Outbound Proxy | empty |
| SIP Transport | UDP |
| SIP User ID | the username (the extension number) |
| Authenticate ID | the username again |
| Authenticate Password | the password |
| Name | the person's name (shown to the people they call) |
| SIP Registration | Yes |
| Allow Incoming SIP Messages from SIP Proxy Only | Yes: nobody but SelfPhoneNG can ring the phone |
| DTMF | RFC2833 first |
| Preferred Vocoder | PCMU first |
| Dial Plan | see below |

Click **Apply**. On the **Status** page the port should say **Registered** within a minute, and on
the server `pjsip show contacts` ([Troubleshooting](troubleshooting.md)) lists the extension.

#### Dial plan

An analog phone has no send button: the ATA decides when you've finished dialing. Its default
dial plan, `{ x+ | … }`, always waits about 4 seconds after the last digit, even for 911. Paste
the **Dial plan** from the Credentials tab into **Dial Plan** instead. For the usual setup it
looks like:

```
{ 911 | 9911 | [2-9]xx[2-9]xxxxxx | 1[2-9]xx[2-9]xxxxxx | xxx+ | *x+ | **x+ }
```

- 911 and 9911 go out at once (US law requires 911 to work without a prefix).
- 10- and 11-digit numbers go out at once. International numbers (`011…`, when that route is on)
  go after a pause.
- Internal numbers and `*` codes go after a pause (an internal number could be the start of an
  outside one), or press **#** to send now. That's what the `+` in `xxx+` does: the ATA sends
  the moment a rule without `+` matches, so a plain `xxx` would send `955` while you're still
  dialing `9 555…` (a busy tone mid-number means an old dial plan: copy it again).
- With the outside-line prefix on (**Outbound rules**, `9` by default), 10-digit numbers dialed
  without the 9 also wait for the pause or **#**: `9555123456` could be the start of 9 + an
  11-digit number.
- Numbers that match no rule can't be dialed from the ATA. It's made from your outbound routes
  and the lengths of your internal numbers: after changing either (a new route, or Settings →
  Numbering), copy it again.

## Hold and transfer

An analog phone does these with the **flash**: tap the hook switch for about half a second, or
press **Flash**/**Link** if the phone has it.

- **Hold:** flash. The caller hears hold music and you get a dial tone. Flash again to go back.
- **Transfer, announced:** flash, dial the extension, tell them who's calling, hang up. If they
  don't take it, flash to get the caller back.
- **Transfer, unannounced:** flash, dial the extension, hang up while it rings. If that drops the
  call on your adapter, use `##` below.
- **Keypad codes**, on calls that rang this phone: `##` + extension sends the call straight there;
  `*2` + extension announces it first (hang up to hand it over).
- **Park:** transfer to `700`, and the system reads out a slot (701–720). Anyone can dial that
  slot to take the call; it rings back after 2 minutes.

## Things to know

- **911:** each port's user has its own emergency caller ID, like any phone (Users →
  Emergency). An ATA that moves to another address needs the E911 address updated at voip.ms.
- **Fax:** not supported. Many fax machines still work through an ATA with Fax Mode set to
  **Pass-Through** and only PCMU allowed, but expect failures on long faxes. T.38 isn't set up on
  the SIP trunk.
- **Not on analog phones:** busy lights, the company phonebook, the browser phone features.
- **Caller ID** shows on analog phones that support it (US: Bellcore, the ATA's default).
- **Away from the office:** an ATA works anywhere a desk phone works. The phone network limit
  (Settings → Security) applies to it the same way.
