# kwrt-dashboard — unified port for the running Kwrt

One LuCI page for Ahmed's running KWRT router (Radxa Cubie A5E, Kwrt 24.10.0,
kernel 5.15.147, LuCI on nginx): the demo-v15 dashboard design merged onto the
original kwrt-dashboard code. This port replaces BOTH the old dashboard and
the old vpn-panel.

| Tab | What it gives you |
|---|---|
| **Dashboard** | Internet / WAN IP / LAN IP / connected-device status, live WAN speed graph, System panel in the old style (green meters: CPU temperature, one CPU usage %, Memory, Rootfs; Uptime below), Connected Devices list, WireGuard tunnel status, Disk, internet usage per device (wrtbwmon). |
| **Devices & VPN** | Every device with three toggles — **Internet**, **VPN**, **Lock IP** — plus **Change WireGuard Config** (paste a .conf). This is where the old vpn-panel now lives: under the LuCI login, no separate server, no extra password. |

There is **no Wi-Fi tab**: Wi-Fi comes from an external AP; the router has no
wireless (no `/etc/config/wireless`). AP clients are ordinary LAN devices on
192.168.10.0/24 and show up here like wired ones.

## Device rules

Per device, exactly one internet state:

- **No internet** (default for new devices): not in any allow list. LAN still works.
- **Internet ON**: the device's MAC is added to the firewall rule named
  `ALLOW INTERNET` (`src_mac` list).
- **VPN ON**: the device's IP is added to `allow-vpn-device` (`src_ip`), a
  policy rule `vpndev_<octet>` (`src=<ip>/32`, `lookup=100`) is created, and
  the IP is added to the `vpndev-dns` redirect — the same three pieces the
  existing VPN device (192.168.10.100) has. Table 100 already holds the VPN
  default route plus an unreachable route, so a VPN device has **no direct
  ISP path** and loses internet if the tunnel drops (kill-switch).
- **Internet and VPN are exclusive** — turning one on removes the other,
  in the UI and in the config.
- **Lock IP**: a DHCP static lease (`dhcp` host section). If the MAC already
  has a static host, nothing is duplicated.
- Everything applied is stored in UCI (`firewall`, `network`, `dhcp`), so it
  **survives reboot**. The app only ever edits the rules named above and the
  `vpndev_*` network rules it created; all other firewall rules are untouched.
- A device on 192.168.20.xx (if one ever appears) can never get direct
  internet: its Internet toggle is locked off, VPN or nothing. No .20 network
  is created by this app.
- **New devices**: the tracker marks a device New for 15 minutes (warning
  sign beside its name). A device with no rule set is removed from the list
  18 minutes after it was first seen — a countdown under its name shows the
  time left. Setting any toggle keeps it on the list permanently.

## Requirements

No kernel modules. Only: `luci-base`, `rpcd`, `rpcd-mod-file`,
`rpcd-mod-luci`, `wireguard-tools`, kernel WireGuard support, `firewall4`,
`dnsmasq`; `wrtbwmon` optional (usage card). Check with:

```sh
sh install.sh check
```

## Install (on the router, via SSH over Ethernet)

1. Copy this whole folder to the router, e.g. `scp -O -r kwrt-dashboard-kwrt-port root@192.168.10.1:/tmp/`
2. `sh /tmp/kwrt-dashboard-kwrt-port/install.sh`
   - First it **backs up** `/etc/config/firewall`, `dhcp`, `network`
     (and `wireless` if present) plus the currently installed dashboard
     files to `/root/kwrt-dashboard-backup-<timestamp>/`.
   - It installs the dashboard + tracker, then **retires the legacy
     vpn-panel**: stops/disables its init service (the separate uhttpd on
     192.168.10.1:8080) and deletes its files and `/etc/httpd-vpn.conf`.
     LuCI's main web server (nginx) is not touched.
   - It restarts **rpcd only** — never the network.
3. Log out of LuCI and back in, then Ctrl+Shift+R. Open **Dashboard**.

## Rollback

```sh
sh /tmp/kwrt-dashboard-kwrt-port/install.sh remove
B=$(cat /tmp/kwrt-dashboard-last-backup)
cp "$B/config/firewall" "$B/config/dhcp" "$B/config/network" /etc/config/
cp "$B/files/_www_luci-static_resources_view_dashboard.js" /www/luci-static/resources/view/dashboard.js
/etc/init.d/rpcd restart
```

(For a full old-vpn-panel restore, also copy back the other files in
`$B/files/` and re-run the old repo's `install.sh vpnpanel`.)

## Remove

```sh
sh install.sh remove
```

Removes the dashboard, tracker and any legacy vpn-panel files. It does not
change `/etc/config`.

## Settings (top of `dashboard/dashboard.js`)

| Setting | Default | Meaning |
|---|---|---|
| `VPN_IFACE` / `VPN_PEER` | `vpn` / `vpnpeer` | WireGuard interface / peer section names |
| `ALLOW_RULE` | `ALLOW INTERNET` | firewall allow-list rule (must use `src_mac`) |
| `VPN_RULE` | `allow-vpn-device` | firewall rule holding VPN device IPs |
| `VPN_TABLE` | `100` | policy routing table for VPN devices |
| `NEW_MINUTES` | `15` | how long the New badge stays |
| `RETENTION_MS` | 18 min | rule-less device auto-removal, as in the demo |
| `USAGE_DBS` | `/tmp/usage.db`, `/etc/wrtbwmon/usage.db` | wrtbwmon databases |

## Notes

- Nothing in `dhcp`, `firewall` or `network` changes until you flip a toggle
  or save the WireGuard config.
- The repo never contains keys or passwords. Keep it that way.
- `docs/preview.html` is the OLD dashboard's sample preview (kept for
  reference); `docs/wireguard-per-device.md` documents the per-device VPN
  setup this app automates.
- See `BUILD-REPORT.md` for what changed in this port and the live-router
  test checklist.
