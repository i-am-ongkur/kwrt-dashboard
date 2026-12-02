# BUILD REPORT — kwrt-dashboard Kwrt port

Built: 2026-12-02. Location: `~/workspace/kwrt-dashboard-kwrt-port/`
Base: copy of `~/workspace/kwrt-dashboard-review/` (Ahmed's kwrt-dashboard),
modified in place. The review repo and the demo artifact were NOT modified.
No live install was attempted (router not reachable from the build VM).

Decisions applied: plan §5 (Change VPN server stays in its demo position =
the Devices & VPN tab; the disabled rule #11 stays untouched; countdown as
in the demo = 18 min retention), live read-only check 2026-12-02 20:13, and
Ahmed's 20:14 decision: **wireless is OUT** (external AP).

## Files

| File | State | What / why |
|---|---|---|
| `dashboard/dashboard.js` | Rewritten (798 lines) | Unified view: 2 tabs. All real data sources of the old 535-line view kept (see below) + demo v15 look/logic + device state machine + LuCI-native VPN routing. |
| `dashboard/menu.json` | Unchanged | Single `admin/dashboard` entry — still correct for the unified page. |
| `dashboard/acl.json` | Unchanged | Already grants everything the new view uses: ubus `uci` get/add/set/delete/commit, `file` read/exec for wg/ping/df/date/dnsmasq/firewall/network reloads, UCI read/write on dhcp/firewall/network. (No wireless grants — not needed, wireless is out.) |
| `tracker/init.d` | Fixed | `stop_service()` with `killall logread` removed (plan §3 #7). Procd stops the tracker itself. |
| `tracker/kwrt-tracker`, `kwrt-tracker-add`, `hotplug-dhcp` | Unchanged | Working code; tracker verified RUNNING on the live router. |
| `vpn-panel/` (whole folder) | **Deleted** | Retired: no :8080 CGI, no iframe view, no separate ACL/menu. Its routing logic (vpn/vpnpeer/table 100, per-device UCI network rule) was ported into `dashboard.js`. |
| `install.sh` | Rewritten | check / backup / install / remove. Install = backup first, install dashboard+tracker, retire legacy vpn-panel, rpcd restart only (never network). No more online-download or `vpnpanel` mode. |
| `README.md` | Rewritten | What changed, rules, install + rollback steps. |
| `docs/` | Unchanged | `wireguard-per-device.md` is the spec the VPN toggle mirrors; `preview.html` is the old dashboard's preview (reference only). |
| `BUILD-REPORT.md` | New | This file. |

## How the plan's 10 differences (§3) are handled

1. **Firmware base** — Installable LuCI app via install.sh, not an image. Install → re-login → Ctrl+Shift+R.
2. **Wi-Fi subnet (.20)** — No .20 network/zone/DHCP is created anywhere. The demo's ".20 ⇒ Internet toggle Locked" check (`isWifiSubnet`) is present in code only; on this LAN it never triggers.
3. **AP bring-up** — Nothing to do: wireless is out (see below). No onekur-ap, no hostapd code exists in the port.
4. **Wi-Fi defaults / all-Wi-Fi-via-VPN** — Dropped with the Wi-Fi tab. VPN is per-device selected only.
5. **Firewall model** — Verified against the live check: rule[9] `ALLOW INTERNET` (src_mac, 10 MACs), rule[10] disabled (untouched — the JS never reads it into a writable context and contains no reference to it), rule[11] `allow-vpn-device` (src_ip). The app edits ONLY: `ALLOW INTERNET` src_mac list, `allow-vpn-device` src_ip list, the `vpndev-dns` redirect's src_ip list, and `vpndev_<octet>` network rules it creates. Nothing is renumbered or redesigned.
6. **VPN panel delivery** — Folded into the Devices & VPN tab under LuCI's login via rpcd/UCI. No :8080, no `/etc/httpd-vpn.conf`, no iframe — the 644 password-hash issue disappears with the file. install.sh retires the legacy service: it stops/disables `/etc/init.d/vpnpanel` (the service that runs the separate uhttpd on 192.168.10.1:8080, live pid 6455) and removes its files. LuCI's main web server (nginx) is never touched.
7. **Tracker bugs** — `killall logread` line removed. Password-file issue gone with #6.
8. **Existing features kept** — From the old view, all preserved: Internet/WAN/LAN status + DNS lines, live WAN speed graph (canvas), WireGuard status + handshake/transfer, Disk list, wrtbwmon per-device usage, Lock IP, Allow internet, Change VPN server (paste .conf, incl. vpndev-dns dest_ip follow-up) — placed in the Devices & VPN tab, its demo position. System panel restyled to the demo/old style: green meters for CPU temperature, **one** CPU usage %, Memory, Rootfs; Uptime as a plain row; Model/Firmware/Kernel/Load/System-time kept below (time now shown 12-hour AM/PM).
9. **Feeds/packages** — No kmods, no new packages. Deps unchanged from the old dashboard (luci-base, rpcd + mods, wireguard-tools; wrtbwmon optional). `install.sh check` verifies.
10. **Install/rollback** — install.sh auto-backs up `/etc/config/{firewall,dhcp,network,wireless?}` + current dashboard/vpnpanel files to `/root/kwrt-dashboard-backup-<ts>/` before changing anything; README documents rollback (remove + restore backup + rpcd restart).

## Live-check refinements applied (20:13 ground truth)

- **Per-device VPN replicates .100 fully**, in three pieces: (1) IP →
  `allow-vpn-device` src_ip list; (2) UCI network rule `vpndev_<octet>`
  src=`<ip>/32` lookup=`100` priority=`100` — this is the persistence
  mechanism behind the live `ip rule 100: from 192.168.10.100 lookup 100`
  (same mechanism vpnpanel used, per docs/wireguard-per-device.md §2);
  (3) IP → `vpndev-dns` redirect src_ip list, so the new device's DNS is
  redirected like .100's. Table 100 (VPN default + unreachable metric 9999
  kill-switch) and rule 99 (LAN → main) are global and are not recreated.
  Removing VPN undoes all three pieces.
- **No tunnel values hardcoded** — the live tunnel (100.96.0.27/32, endpoint
  209.107.193.246:51820) appears nowhere in the code; everything is read
  live via `wg show` / UCI.
- **DHCP scale** — the router has 54 static hosts. Lock IP checks the
  MAC→host map first and never creates a duplicate; unlocking deletes only
  that MAC's own section.
- **Tracker already running** — install restarts it with the fixed init
  script; behaviour otherwise unchanged.

## Wi-Fi section — intentionally omitted

Per Ahmed (2026-12-02 20:14): he uses an **external AP**; the router has no
wireless and no `/etc/config/wireless` (live check: `uci show wireless` →
"Entry not found"). The port therefore has **no Wi-Fi tab, no UCI wireless
editing, no missing-config detection UI, no backend placeholder**. External-AP
clients are ordinary 192.168.10.0/24 LAN devices (DHCP leases/ARP) and are
managed like wired devices. (An earlier draft of this build had a
detect-and-report Wi-Fi backend; it was removed entirely on this decision.)

## Syntax / local checks (all run 2026-12-02)

- JS parse: LuCI views use top-level `return` and string `'require …'`
  directives, so plain `node --check` rejects them. Checked instead with
  Node by parsing the file as a function body (`new Function(code)`):
  **dashboard.js parse OK (798 lines)**.
- Shell: `sh -n` OK for install.sh, tracker/kwrt-tracker,
  tracker/kwrt-tracker-add, tracker/hotplug-dhcp, tracker/init.d.
- JSON: dashboard/menu.json and dashboard/acl.json both parse as valid JSON.
- Installer dry-run with `DESTDIR=/tmp/kwrt-test-root`: install produced
  exactly the 7 expected files (dashboard.js, menu, acl, 2 tracker bins,
  init.d, hotplug); remove cleaned them all. Exit 0 both ways.
- Grep audits on dashboard.js: no `httpd-vpn`, no reference to the disabled
  rule #10's name, no onekur-ap/hostapd, no tunnel IPs, no 192.168.20.1;
  `192.168.20.` appears only in the `isWifiSubnet` lock check. (`:8080`
  appears once, in a comment stating there is no such server.)

## Known limitations / honest notes

- Retention countdown is UI-side, exactly like the demo: a rule-less device
  is kept for 18 min from first seen (tracker timestamp when available, else
  first render in this page) and the countdown ticks every second; applied
  rules themselves are UCI-persistent, never UI-side.
- Adding an IP to the single `vpndev-dns` redirect's `src_ip` as a list is
  standard fw4 syntax, but it has only been exercised on the live router
  with a single address — the live test below includes an `fw4 check` step
  right after the first VPN toggle.
- `uci add` with a name (used for `vpndev_<octet>` rules and `lease_<mac>`
  dhcp hosts) is the same pattern the original dashboard/vpnpanel shipped
  with; the live toggle test verifies it on the real system.

## Still needs the live router — checklist for Ahmed's router session

1. ☐ Read-only re-check: `uci show firewall | grep -E "ALLOW INTERNET|allow-vpn-device|vpndev-dns"`, `ip rule`, `wg show vpn` — confirm nothing changed since 20:13.
2. ☐ Copy folder to router, run `sh install.sh check` — all deps present.
3. ☐ Run `sh install.sh` — confirm the backup path it prints; confirm port 8080 is closed afterwards (`netstat -ltnp | grep 8080` empty) and LuCI still loads.
4. ☐ Re-login to LuCI, open Dashboard: cards fill, System meters move, Connected Devices matches DHCP leases.
5. ☐ Toggle test on ONE test device: Internet ON → its MAC appears in `ALLOW INTERNET`; then VPN ON → MAC removed, IP appears in `allow-vpn-device`, `uci show network | grep vpndev_`, `ip rule` shows `from <ip> lookup 100`, IP added to `vpndev-dns` src_ip; run `fw4 check`; on the device, ifconfig.me shows the VPN IP; Internet ON again → VPN pieces fully removed.
6. ☐ Lock IP test on the same device → one new dhcp host, no duplicate on re-toggle; with 54 existing hosts intact.
7. ☐ New-device test: connect a fresh device → warning sign + New badge; leave it rule-less, disconnect → countdown under its name, auto-removes at 18 min.
8. ☐ Reboot the router once → toggled rules (firewall lists, vpndev_ rule) are all still in effect.
9. ☐ Change WireGuard Config test (optional, with a spare .conf): save → tunnel reconnects, handshake updates.

## Fix round 2 — match the demo, kill the ghost entries (2026-12-02 21:0x)

Live testing (screenshots + browser read, 20:48–20:57) showed the live
Dashboard differed from the demo in three ways, plus one data bug. Ahmed
chose "fix the problems, dashboard stays". All fixes are in
`dashboard/dashboard.js` only; install.sh, tracker, menu/acl, toggle logic
and the System-time fix (fmtTime12 from UTC fields) are unchanged.

1. **Ghost duplicate device — FIXED (LAN-subnet filter + MAC dedupe).**
   Live Connected Devices listed CLIENT-1 twice: correctly at
   192.168.10.133 and as a ghost at 10.39.167.117, same MAC
   1a:ae:e8:ca:e7:e9. Root cause: device rows were built from
   `/proc/net/arp`, which lists neighbours on ALL interfaces, and the old
   filter keyed on the ARP entry's device field. Ahmed's LuCI IPv4
   Neighbours screenshot (21:01) shows the 10.39.167.117 entry EXISTS in
   the router's neighbour table with interface shown as **"lan"** — so
   interface-based filtering would NOT have removed it. **IP-subnet
   filtering is therefore the only reliable fix**, and that is what was
   implemented: an ARP entry becomes a device only if its IP is in
   192.168.10.0/24 (`isLanSubnet()`), and rows are deduped by MAC (one row
   per MAC; only a LAN address can pass the filter, so the LAN address
   always wins). DHCP leases and static hosts were already LAN-only.
   Evidence: a Node simulation of the exact filter code over the live
   data set (LuCI's 4 Active DHCP Leases — CLIENT-1 .133, ONGKUR-5G .152,
   COMPUTER .136, TENDA-AP .235 — plus the 10.39.167.117 ghost line and a
   WAN-side gateway line) produces exactly **4 rows**, no ghost — matching
   LuCI's own lease list. The Connected Devices count and the top
   "Connected devices" stat both derive from the same filtered rows.
2. **Dashboard panels now match the demo exactly.** Removed the standalone
   full-width "Internet usage per device" card from the Dashboard tab and
   the "Disk" section from the WireGuard Tunnel card. The Dashboard tab is
   now, in order: 4-stat strip → Live Traffic — WAN + System → Connected
   Devices + WireGuard Tunnel → end (the demo's exact layout). `df` output
   is still read, but only to feed the System panel's Rootfs meter.
   Evidence: grep — zero occurrences of the usage-card markup, no 'Disk'
   section in dashboard.js.
3. **Usage relocated, not lost: "Today's Usage" column.** The port's All
   Devices table previously had NO usage column; one was added (demo
   position, after IP/MAC): total with a bar plus a Down/Up line, from
   wrtbwmon data matched by MAC (`loadUsage()` → `usageByMac`). Usage is
   rendered ONLY per known device row, so wrtbwmon entries that match no
   device (e.g. the unnamed 08:ef:6c:0f:37:a1 row seen live) can never
   appear, and the all-zero MAC 00:00:00:00:00:00 is explicitly skipped at
   parse time.
4. **System panel trimmed to the demo's content.** Demo source (Kwrt demo
   index.html, System panel): four meters — CPU temperature, CPU usage,
   Memory, Rootfs — plus a single Uptime kv row. The port additionally had
   Model, Firmware, Kernel and Load average kv rows carried over from the
   old view; all four are **removed** (markup and their data assignments;
   the now-unused `system board` RPC declaration was also dropped).
   **System time is the one deliberate exception**: it is not in the demo,
   but Ahmed has seen it working after the fmtTime12 fix (verified live
   8:57:48 PM), so its row is kept, directly under Uptime.

Checks re-run after round 2 (all local): JS parse via Node
`new Function(code)` OK; `sh -n` OK for install.sh + all tracker scripts;
menu.json + acl.json parse as valid JSON; installer DESTDIR dry-run
install + remove both exit 0; grep audits as listed in fix 2/3 above;
ARP filter simulation as listed in fix 1.

Updated `dashboard/dashboard.js`: 799 lines, 42,904 bytes,
md5 `ffba0d005b91960c8d1cdbcb7236273a`. Tarball rebuilt:
`~/workspace/kwrt-dashboard-kwrt-port.tar.gz`.

Still live-only (unchanged from the checklist above): reinstall via
install.sh, confirm Connected Devices shows 4 (no CLIENT-1 duplicate),
confirm the Dashboard ends at Connected Devices + WireGuard Tunnel, and
spot-check the new Today's Usage column in Devices & VPN.

## Fix round 3 — presentation aligned to the demo, item by item (2026-12-02 21:1x)

Ahmed re-sent the demo screenshots ("ur demo"): rounds 1–2 had matched the
demo's panel *set*, but the port's presentation inside those panels still
diverged from the Kwrt demo (artifact `ongkur-dashboard-kwrt-demo`,
canonical `index.html` read in full as the spec). Round 3 changes ONLY the
presentation layer of `dashboard/dashboard.js`, plus the new data reads
noted per item. Untouched: the round-2 LAN filter + MAC dedupe, fmtTime12,
all toggle APPLY logic (UCI edits), tracker, install.sh, menu/acl, the
inactive .20 lock, backup behaviour.

### Demo item → where it lives now → real data source

**Dashboard tab**

1. **Stat card "WAN · PPPoE"** — markup `stat('wanstat', …)` line 242;
   filled in `fast()` (~line 345). Big "Connected" (red "Not connected"
   when the WAN interface has no default route); sub "IP \<wan-ip\> ·
   uptime \<d d hh:mm\>" (`fmtUptimeWan`, line 154). Source: ubus
   `network.interface` dump — the WAN interface's `ipv4-address` and
   `uptime` fields. (The old "Internet"/"WAN IP" cards and the ping-based
   `internet()` helper that fed one of them are removed.)
2. **Stat card "LAN"** — `stat('lanstat', …)` line 243; big = LAN CIDR
   from the dump's lan `ipv4-address` address+mask (fallback
   192.168.10.1/24), set in `fast()`; sub "\<n\> devices connected" set in
   `devices()` line 626. Source: the round-2 filtered device list length
   (online rows only).
3. **Stat card "External AP"** — `stat('apstat', …)` line 244; sub is the
   demo's fixed sentence, set once at line 292; big set in `devices()`
   line 631. Source: "TENDA-AP" if that name appears in the DHCP lease
   names or static-host names of the device data, else "—" (never
   invented).
4. **Stat card "VPN · WireGuard"** — `stat('vpnstat', …)` line 245; big
   "IPVanish" (his peer's provider, set line 293); sub composed in
   `wireguard()` line 784: "Tunnel \<addr\>/32 · handshake \<x\>s ago"
   (`fmtHs`, line 145). Sources: tunnel address from the dump's `vpn`
   interface `ipv4-address` (captured in `fast()`), handshake age from
   `wg show vpn latest-handshakes`.
5. **Live Traffic — WAN** — heading now with the demo's em dash (line
   ~249); legend labels "Down"/"Up" with adaptive units via `fmtSpeed`
   (line 134: Mbps, 1 decimal, at ≥ 1 MB/s, else KB/s), set in `fast()`
   lines 382–383. Graph itself unchanged (canvas + device statistics).
   **Totals line** below the graph (`.vp-totals`, CSS line 95; markup
   line 255): "Today's download: X GB · Today's upload: Y GB · Session
   total: Z GB" (`fmtGB`, line 139). Sources: today's totals = sum of
   wrtbwmon Down/Up over the KNOWN devices in the filtered list (same
   `usageByMac` data as the Today's Usage column), computed in
   `devices()` lines 636–640 — "—" until usage data exists; session
   total = the WAN device's (pppoe-wan) `rx_bytes + tx_bytes` from
   `network.device status` statistics, set in `fast()` line 376 — these
   counters are the interface's own, i.e. everything since it came up.
   No figure is ever invented: an unavailable source leaves "—".
6. **System panel** — subtitle element `els.sysSub` (line 223), text
   "Radxa Cubie A5E (A527) · \<n\> GB RAM" refreshed in `system()`
   line 794 (n = system-info memory total in GiB, rounded — 956 MB → 1).
   Meters unchanged: CPU temperature, CPU usage (single %), Memory,
   Rootfs. Uptime now formatted demo-style "2d 07:41:12" (`fmtUptime`
   rewritten, line 149), fed by system-info `uptime` in `system()`.
7. **Connected Devices panel** — subtitle added verbatim from the demo
   (line 275): "Devices connected right now on the LAN — phones and
   tablets join through the external AP." Header pill "\<n\> online"
   unchanged. Rows rebuilt in `renderConnected()` (line 505): name big
   (with the ⚠ sign for unsaved new devices), subtext "\<ip\> · LAN",
   demo status pill right. "Manage devices" button unchanged.
8. **WireGuard Tunnel panel** — rows exactly the demo's five, in order
   (markup line 281): Interface / Endpoint / Tunnel IP / Transfer /
   Last handshake, all filled in `wireguard()` (lines 775–779).
   Transfer is "↓ \<rx\> · ↑ \<tx\>" from `wg show vpn transfer`. The old
   Status row, "DNS in use" row and separate Received/Sent rows are
   REMOVED; the `wgdns()` helper that fed the DNS row and the `dns()`
   helper that fed the old LAN card's DNS extra lines were removed with
   them (the vpndev-dns redirect itself is untouched — `saveWg()` still
   updates its dest_ip and the toggles still edit its src_ip list).
9. **Dashboard still ends** at Connected Devices + WireGuard Tunnel
   (round 2 preserved — no usage card, no Disk).

**Devices & VPN tab**

10. **All Devices columns, exactly the demo's order** — header line 674:
    Device | IP / MAC | **Connection** | Today's Usage | Internet | VPN |
    Lock IP | Status. The Connection cell (line 665) is the literal
    "LAN" for every row. Today's Usage column unchanged from round 2.
11. **Toggle On/Off labels under each switch** — `toggle()` now wraps
    switch + label in `.vp-swcell` (CSS line 96: column flex), so the
    "On"/"Off" (or "Locked" for the inactive .20 case) text sits UNDER
    the switch as in the demo (line 490).
12. **Status pills, demo wording everywhere** — `statusPill()` (line
    496) is now the single source for both panels: "Direct (ISP)",
    "Via VPN · No ISP path", "New · No internet" (unsaved new device),
    "No internet". The table's extra "Static IP"/"Dynamic IP" badges
    that followed the pill are removed — the Status column is the pill
    only, as in the demo (Lock IP state is shown by its own toggle).
13. **Hint paragraph = the demo's own text** — the All Devices hint
    (line 298) is now the demo paragraph verbatim (LAN 192.168.10.xx,
    phones/tablets via the external AP, new device + warning sign + no
    internet, Internet/VPN exclusive with kill-switch, VPN selected
    devices only on the current IP, Lock IP = same IP every time,
    no-rule device stays 18 minutes with the time left under its name
    then is removed automatically, any rule keeps it permanently).
    The previous port-specific hint (including the .20 sentence) is gone.
14. **Change WireGuard Config** — unchanged, below All Devices.

### Flagged adaptations (deliberate, for Ahmed to veto)

- **⚠ System time row — KEPT as the one exception.** The demo has no
  System panel time row (its clock is a topbar clock; LuCI has no such
  topbar in this view). The row stays directly under Uptime, with the
  round-2-fixed `fmtTime12` (UTC fields), because Ahmed has seen it
  working live (8:57:48 PM). One-line removal if he vetoes it.
- **Connection / row subtext simplified to "LAN".** The demo's sample
  data labels rows "LAN · wired" / "LAN · via AP", but the router cannot
  tell a bridged external-AP client from a wired one — inventing the
  distinction would be fake data. Both the All Devices Connection
  column and the Connected Devices row subtext therefore say just
  "LAN". (The demo's hint/subtitle sentences about phones joining
  through the AP are kept — those are true statements about the setup,
  not per-device claims.)

### Checks (round 3, all local)

- JS parse via Node `new Function(code)` — OK.
- `sh -n` OK: install.sh + all 4 tracker scripts (unchanged).
- menu.json + acl.json — valid JSON (unchanged).
- Installer DESTDIR dry-run: install produced exactly the 7 expected
  files, remove cleaned all — exit 0 both ways (install.sh unchanged).
- Grep audits: no `stat('internet'|'wanip'|'lanip'|'devcount')` remains;
  no "DNS in use", no 'Received'/'Sent' WG rows; "Internet usage per
  device" / "Disk" occur only in explanatory comments, no markup; demo
  pill texts present ("Direct (ISP)" ×2, "Via VPN · No ISP path",
  "New · No internet" ×2); demo stat titles present ("WAN · PPPoE",
  "External AP", "VPN · WireGuard"); no stale references to removed
  elements (`wgState`, `wgRx`, `wgTx`, `wgDns`, `lanip`, `wanip`,
  `devcount`) anywhere in the file.

Updated `dashboard/dashboard.js`: 855 lines, 46,855 bytes,
md5 `f3cb929351e92bfc03998af9870ca378`. Tarball rebuilt:
`~/workspace/kwrt-dashboard-kwrt-port.tar.gz`.

Still live-only: reinstall via install.sh, then compare against the demo
screenshots item by item — the 4 new stat cards (WAN Connected + IP +
uptime; LAN count matching LuCI's leases; TENDA-AP; IPVanish + tunnel +
handshake), the totals line under the graph (today's figures should
roughly equal the sum of the Today's Usage column), System subtitle +
"\<d\>d hh:mm:ss" uptime, WG panel's 5 rows, and the All Devices column
order with On/Off labels under the toggles.

## Fix round 4 — saved devices must not show the "New" countdown (2026-12-02 21:2x)

Bug (verified live 2026-12-02 21:19–21:20, Ahmed's browser read of the
Devices & VPN tab): ABBU (192.168.10.196, MAC 3e:21:73:ca:9c:3a) showed a
"New: 3 min left" badge under its name in the All Devices table even
though it has rules set — Internet On, VPN Off, Lock IP On, status
"Direct (ISP)". Ahmed confirmed it was allowed from before ("age thekei
allow chilo"). Per the settled spec, ANY rule (Internet / VPN / Lock IP)
makes a device saved/permanent, and new-device treatment (warning sign +
countdown) is only for rule-less new devices.

Root cause: the row builder computes `r.saved = r.internet || r.vpn ||
r.lock` (dashboard.js, "enrich rows with state") and `r.isNew` from the
tracker NEWDB firstSeen window — both correct. But the All Devices
"New: <n> min left" badge was conditioned on `r.isNew` alone, without
the `!r.saved` guard that every other new-device visual already had.

Fix (dashboard/dashboard.js only; tracker files, retention behaviour and
all other logic untouched — the UI condition was the whole bug):

- All Devices "New: <n> min left" badge: `if (r.isNew)` →
  `if (r.isNew && !r.saved)`, reusing the exact `saved` computation from
  the row builder (no parallel definition invented). THE bug fix.
- All Devices sort key (new devices first): `a.isNew` →
  `(a.isNew && !a.saved)` — same alignment, so a saved device that
  happens to be inside the tracker's new window no longer gets new-device
  sort priority either.

isNew audit — every usage site after the fix (grep, 2026-12-02):

- statusPill() "New · No internet" badge — already `r.isNew && !r.saved` ✓ (unchanged)
- Connected Devices warning sign (⚠) — already `r.isNew && !r.saved` ✓ (unchanged)
- All Devices warning sign (⚠) — already `r.isNew && !r.saved` ✓ (unchanged)
- All Devices "New: <n> min left" badge — FIXED to `r.isNew && !r.saved`
- All Devices sort (new first) — FIXED to `(isNew && !saved)`
- Row enrichment `r.isNew = !!left[r.mac]` — definition only (tracker data), not a render condition
- Adjacent, already correct: `r.expirable = !r.saved && !!retained[...]` drives the live countdown timer element, and the retention block deletes saved devices from `retained` — both were already saved-guarded, unchanged.

Checks (round 4, all local):

- JS parse via Node `new Function(code)` — OK.
- Grep audit above: no render/sort site uses `isNew` without `!saved`.

Still live-only: reinstall via install.sh; ABBU (and any saved device
inside the tracker's 15-minute new window) should show no "New: <n> min
left" badge and no warning sign, while a genuinely rule-less new device
still shows both plus the live countdown.
