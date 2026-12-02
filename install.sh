#!/bin/sh
# kwrt-dashboard installer for KWRT / OpenWrt (LuCI) - unified port.
#
#   sh install.sh              install the Dashboard (backs up first, retires the old vpn-panel)
#   sh install.sh check        check that the needed packages are installed
#   sh install.sh backup       only back up configs + current dashboard files
#   sh install.sh remove       remove everything this script installed (incl. legacy vpn-panel)
#
# Offline: copy the whole folder to the router and run: sh /tmp/kwrt-dashboard-kwrt-port/install.sh
# (Online download from the old repo is NOT used by this port - install from the copied folder.)
#
# What install does:
#   1. Backs up /etc/config/firewall, /etc/config/dhcp, /etc/config/network,
#      /etc/config/wireless (if it exists) and the currently installed
#      dashboard files to /root/kwrt-dashboard-backup-<timestamp>/.
#   2. Installs the unified dashboard (one LuCI page: Dashboard + Devices & VPN).
#      The VPN device control now lives in the dashboard under the LuCI login.
#   3. Retires the LEGACY vpn-panel: stops and disables its own init service
#      (which runs the separate uhttpd instance on LAN_IP:8080) and removes
#      its files and /etc/httpd-vpn.conf. LuCI's main web server (nginx) is
#      NOT touched, and no other uhttpd instance is started or stopped.
#   4. Restarts rpcd only. The network is never restarted by this script.

HERE="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
ROOT="${DESTDIR:-}"      # only used for testing

get() {   # get <path in this folder> <destination>
	mkdir -p "$(dirname "$2")"
	cp "$HERE/$1" "$2" || { echo "Copy failed: $1 (run from the copied folder)"; exit 1; }
	[ -s "$2" ] || { echo "Empty file: $1"; rm -f "$2"; exit 1; }
}

refresh_luci() {
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache 2>/dev/null
	[ -z "$ROOT" ] && /etc/init.d/rpcd restart
}

backup_configs() {
	[ -n "$ROOT" ] && return 0
	ts="$(date +%Y%m%d-%H%M%S)"
	dir="/root/kwrt-dashboard-backup-$ts"
	mkdir -p "$dir/config" "$dir/files"
	for f in firewall dhcp network wireless; do
		[ -f "/etc/config/$f" ] && cp "/etc/config/$f" "$dir/config/$f"
	done
	for f in /www/luci-static/resources/view/dashboard.js \
	         /www/luci-static/resources/view/vpnpanel.js \
	         /usr/share/luci/menu.d/luci-app-dashboard.json \
	         /usr/share/luci/menu.d/luci-app-vpnpanel.json \
	         /usr/share/rpcd/acl.d/luci-app-dashboard.json \
	         /usr/share/rpcd/acl.d/luci-app-vpnpanel.json \
	         /etc/httpd-vpn.conf; do
		[ -f "$f" ] && cp "$f" "$dir/files/$(echo "$f" | tr / _)"
	done
	echo "Backup written to $dir"
	echo "$dir" > /tmp/kwrt-dashboard-last-backup
}

check_deps() {   # check_deps  (warns only, never stops the install)
	command -v opkg >/dev/null 2>&1 || return 0
	missing=""
	for p in luci-base rpcd rpcd-mod-file rpcd-mod-luci wireguard-tools; do
		opkg list-installed 2>/dev/null | grep -q "^$p " || missing="$missing $p"
	done
	ip link add kwrt_wgtest type wireguard 2>/dev/null && ip link del kwrt_wgtest 2>/dev/null || missing="$missing (kernel WireGuard support)"
	opkg list-installed 2>/dev/null | grep -q "^wrtbwmon " || echo "Note: wrtbwmon is not installed, so the 'Internet usage per device' card will stay empty."
	if [ -n "$missing" ]; then
		echo "Missing:$missing"
		echo "Install with: opkg update && opkg install <package>   (see README, Requirements)"
		return 1
	fi
	echo "All required packages are present."
}

install_tracker() {
	get tracker/kwrt-tracker-add "$ROOT/usr/bin/kwrt-tracker-add"
	get tracker/kwrt-tracker     "$ROOT/usr/bin/kwrt-tracker"
	get tracker/init.d           "$ROOT/etc/init.d/kwrt-tracker"
	get tracker/hotplug-dhcp     "$ROOT/etc/hotplug.d/dhcp/50-kwrt-tracker"
	chmod 755 "$ROOT/usr/bin/kwrt-tracker-add" "$ROOT/usr/bin/kwrt-tracker" "$ROOT/etc/init.d/kwrt-tracker" "$ROOT/etc/hotplug.d/dhcp/50-kwrt-tracker"
	if [ -z "$ROOT" ]; then
		/etc/init.d/kwrt-tracker enable
		/etc/init.d/kwrt-tracker restart
	fi
}

retire_legacy_vpnpanel() {
	# The legacy vpn-panel ran its OWN uhttpd on LAN_IP:8080 under its own
	# init service. Stopping/disabling that service stops only that instance.
	# LuCI's main web server is a different service and is never touched here.
	if [ -z "$ROOT" ] && [ -x /etc/init.d/vpnpanel ]; then
		/etc/init.d/vpnpanel stop 2>/dev/null
		/etc/init.d/vpnpanel disable 2>/dev/null
		echo "Legacy vpn-panel service stopped and disabled (port 8080 closed)."
	fi
	rm -rf "$ROOT/usr/share/vpnpanel" "$ROOT/etc/httpd-vpn.conf" "$ROOT/etc/init.d/vpnpanel" \
		"$ROOT/usr/share/luci/menu.d/luci-app-vpnpanel.json" "$ROOT/usr/share/rpcd/acl.d/luci-app-vpnpanel.json" \
		"$ROOT/www/luci-static/resources/view/vpnpanel.js"
}

install_dashboard() {
	[ -z "$ROOT" ] && [ ! -d /usr/share/luci ] && { echo "LuCI not found on this router."; exit 1; }
	backup_configs
	get dashboard/menu.json      "$ROOT/usr/share/luci/menu.d/luci-app-dashboard.json"
	get dashboard/acl.json       "$ROOT/usr/share/rpcd/acl.d/luci-app-dashboard.json"
	get dashboard/dashboard.js   "$ROOT/www/luci-static/resources/view/dashboard.js"
	install_tracker
	retire_legacy_vpnpanel
	refresh_luci
	[ -z "$ROOT" ] && { check_deps || true; }
	echo "Dashboard installed. Log out of LuCI, log in again, then open Dashboard in the sidebar."
}

remove_all() {
	if [ -z "$ROOT" ] && [ -x /etc/init.d/kwrt-tracker ]; then
		/etc/init.d/kwrt-tracker stop 2>/dev/null
		/etc/init.d/kwrt-tracker disable 2>/dev/null
	fi
	rm -f "$ROOT/usr/bin/kwrt-tracker" "$ROOT/usr/bin/kwrt-tracker-add" "$ROOT/etc/init.d/kwrt-tracker" "$ROOT/etc/hotplug.d/dhcp/50-kwrt-tracker" /tmp/kwrt-new.db
	retire_legacy_vpnpanel
	rm -f "$ROOT/usr/share/luci/menu.d/luci-app-dashboard.json" "$ROOT/usr/share/rpcd/acl.d/luci-app-dashboard.json" \
		"$ROOT/www/luci-static/resources/view/dashboard.js"
	refresh_luci
	echo "Removed. (Configs in /etc/config were not changed; restore from the backup folder if needed.)"
}

case "$1" in
	""|dashboard) install_dashboard ;;
	check)        check_deps ;;
	backup)       backup_configs ;;
	remove)       remove_all ;;
	*) echo "Usage: sh install.sh [dashboard|check|backup|remove]"; exit 1 ;;
esac
