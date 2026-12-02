'use strict';
'require view';
'require rpc';
'require poll';

/*
 * Ongkur Dashboard for the RUNNING Kwrt system (unified port).
 *
 * One LuCI page, two tabs (Kwrt demo layout, presentation aligned
 * item-by-item to the demo in round 3 - see BUILD-REPORT):
 *   Dashboard      - the demo's 4 stat cards (WAN · PPPoE / LAN /
 *                    External AP / VPN · WireGuard), Live Traffic — WAN
 *                    graph with the demo's totals line, System panel
 *                    (demo subtitle, green meters, ONE CPU usage %),
 *                    Connected Devices, WireGuard Tunnel rows as in the
 *                    demo. (No standalone usage card and no Disk panel -
 *                    per-device usage lives in the All Devices table.)
 *   Devices & VPN  - All Devices with exclusive Internet / VPN toggles,
 *                    Lock IP and a "Today's Usage" column (demo position),
 *                    plus "Change WireGuard Config" (its demo
 *                    position). This tab replaces the old vpn-panel: the
 *                    per-device VPN routing (network rule, lookup table 100)
 *                    is applied here through LuCI/rpcd under the LuCI login.
 *                    There is NO separate :8080 server and NO extra password.
 * (No Wi-Fi tab: Ahmed uses an EXTERNAL AP - the router has no wireless
 *  and no /etc/config/wireless. AP clients are ordinary LAN devices here.)
 *
 * Device state machine (exactly one internet state per device):
 *   No internet : MAC not in ALLOW INTERNET, IP not on the VPN.
 *   Direct      : MAC in the "ALLOW INTERNET" firewall rule (src_mac list).
 *   VPN         : IP in the "allow-vpn-device" firewall rule (src_ip list)
 *                 AND a network rule src=<ip>/32 lookup=100 (WireGuard).
 *                 No direct ISP path; tunnel down = no internet.
 *   Internet and VPN are exclusive in the UI and in the applied config.
 *   Lock IP     : DHCP static lease (dhcp host section); also marks saved.
 * All applied state lives in UCI (firewall / network / dhcp) and survives
 * reboot. The code only ever edits the two rules named ALLOW_RULE and
 * VPN_RULE, the "vpndev-dns" redirect's src_ip list, and network rules it
 * created itself (vpndev_*). Every other firewall rule is left untouched.
 */

var callIfaces = rpc.declare({ object: 'network.interface', method: 'dump', expect: { interface: [] } });
var callDev    = rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ] });
var callInfo   = rpc.declare({ object: 'system', method: 'info' });
var callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases' });
var callRead   = rpc.declare({ object: 'file', method: 'read', params: [ 'path' ] });
var callExec   = rpc.declare({ object: 'file', method: 'exec', params: [ 'command', 'params' ] });

var callUci    = rpc.declare({ object: 'uci', method: 'get', params: [ 'config', 'type' ] });
var callUciAdd = rpc.declare({ object: 'uci', method: 'add', params: [ 'config', 'type', 'name', 'values' ] });
var callUciSet = rpc.declare({ object: 'uci', method: 'set', params: [ 'config', 'section', 'values' ] });
var callUciDel = rpc.declare({ object: 'uci', method: 'delete', params: [ 'config', 'section', 'options' ] });
var callUciDelSection = rpc.declare({ object: 'uci', method: 'delete', params: [ 'config', 'section' ] });
var callUciCommit = rpc.declare({ object: 'uci', method: 'commit', params: [ 'config' ] });

var VPN_IFACE = 'vpn';
var VPN_PEER = 'vpnpeer';
var VPN_TABLE = '100';
var USAGE_DBS = [ '/tmp/usage.db', '/etc/wrtbwmon/usage.db' ];   /* wrtbwmon database */
var NEWDB = '/tmp/kwrt-new.db';         /* written by the kwrt-tracker service */
var NEW_MINUTES = 15;                   /* "New" badge lifetime (tracker) */
var RETENTION_MS = 18 * 60 * 1000;      /* demo: rule-less device auto-removes 18 min after first seen */
var ALLOW_RULE = 'ALLOW INTERNET';      /* firewall allow-list rule (src_mac) */
var VPN_RULE = 'allow-vpn-device';      /* firewall rule holding VPN device IPs (src_ip) */

var CSS = [
	'.vp { display:grid; gap:12px; }',
	'.vp-tabs { display:flex; gap:6px; flex-wrap:wrap; }',
	'.vp-tabs button { font-size:.9rem; padding:5px 14px; cursor:pointer; border:1px solid rgba(128,128,128,.5); background:transparent; color:inherit; border-radius:4px; }',
	'.vp-tabs button.on { background:#2fb36d; border-color:#2fb36d; color:#fff; font-weight:600; }',
	'.vp-tab { display:none; } .vp-tab.on { display:grid; gap:12px; }',
	'.vp-top { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); }',
	'.vp-cols { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); }',
	'.vp-card { background:rgba(128,128,128,.10); border:1px solid rgba(128,128,128,.28); border-radius:8px; padding:12px 16px; min-width:0; }',
	'.vp-card h3 { margin:0 0 8px; font-size:.95rem; font-weight:600; opacity:.8; }',
	'.vp-big { font-size:1.45rem; font-weight:700; line-height:1.2; overflow-wrap:anywhere; }',
	'.vp-sub { font-size:.85rem; opacity:.7; min-height:1.2em; margin-top:2px; }',
	'.vp-ok { color:#2fb36d; } .vp-bad { color:#e0533f; }',
	'.vp-kv { display:flex; justify-content:space-between; gap:12px; padding:3px 0; font-size:.9rem; }',
	'.vp-key { opacity:.7; } .vp-val { text-align:right; overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }',
	'.vp-bar { height:8px; background:rgba(128,128,128,.28); border-radius:4px; overflow:hidden; margin:2px 0 6px; }',
	'.vp-bar > i { display:block; height:100%; width:0; background:#2fb36d; transition:width .4s; }',
	'.vp-bar > i.hot { background:#e0533f; }',
	'.vp-graph { width:100%; height:190px; display:block; }',
	'.vp-legend { display:flex; gap:18px; font-size:.9rem; margin-bottom:6px; flex-wrap:wrap; }',
	'.vp-dot { display:inline-block; width:10px; height:10px; border-radius:50%; margin-right:6px; }',
	'.vp-dev { display:grid; grid-template-columns:1fr auto; gap:2px 12px; padding:5px 0; border-bottom:1px solid rgba(128,128,128,.2); font-size:.9rem; }',
	'.vp-dev:last-child { border-bottom:0; }',
	'.vp-dev small { opacity:.6; grid-column:1 / -1; }',
	'.vp-ip { font-family:ui-monospace,Menlo,Consolas,monospace; }',
	'.vp-empty { opacity:.6; font-size:.9rem; }',
	'.vp-badge { font-size:.7rem; padding:1px 7px; border-radius:10px; margin-left:6px; background:rgba(128,128,128,.25); white-space:nowrap; }',
	'.vp-badge.ok { background:rgba(47,179,109,.2); color:#2fb36d; } .vp-badge.bad { background:rgba(224,83,63,.2); color:#e0533f; }',
	'.vp-badge.vpn { background:rgba(29,111,184,.18); color:#5ea4dd; } .vp-badge.warn { background:rgba(232,161,58,.2); color:#e8a13a; }',
	'.vp-totals { display:flex; gap:22px; flex-wrap:wrap; margin-top:10px; font-size:.85rem; opacity:.85; }',
	'.vp-swcell { display:inline-flex; flex-direction:column; align-items:center; gap:2px; }',
	'.vp-actions { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }',
	'.vp-actions button { font-size:.8rem; padding:2px 10px; cursor:pointer; border:1px solid rgba(128,128,128,.5); background:transparent; color:inherit; border-radius:4px; }',
	'.vp-note { font-size:.85rem; min-height:1.2em; margin-bottom:4px; }',
	'.vp-use { padding:5px 0; font-size:.9rem; }',
	'.vp-conf { width:100%; min-height:7rem; box-sizing:border-box; font:.8rem ui-monospace,Menlo,Consolas,monospace; background:rgba(128,128,128,.1); color:inherit; border:1px solid rgba(128,128,128,.4); border-radius:4px; padding:6px; margin:6px 0; }',
	'.vp-details summary { cursor:pointer; margin-top:10px; font-size:.9rem; opacity:.85; }',
	'.vp-extra { font-size:.8rem; opacity:.7; margin-top:4px; line-height:1.4; overflow-wrap:anywhere; }',
	'.vp-hint { font-size:.85rem; opacity:.75; line-height:1.45; margin:0 0 8px; }',
	/* Devices table + switches (demo look) */
	'.vp-table { width:100%; border-collapse:collapse; font-size:.9rem; }',
	'.vp-table th { text-align:left; opacity:.65; font-weight:600; padding:4px 6px; border-bottom:1px solid rgba(128,128,128,.3); }',
	'.vp-table td { padding:6px; border-bottom:1px solid rgba(128,128,128,.18); vertical-align:top; }',
	'.vp-devname { font-weight:600; }',
	'.vp-warn { color:#e8a13a; font-weight:700; margin-left:6px; }',
	'.vp-countdown { color:#e8a13a; font-weight:600; font-size:.8rem; margin-top:2px; }',
	'.vp-sw { position:relative; display:inline-block; width:38px; height:20px; vertical-align:middle; }',
	'.vp-sw input { opacity:0; width:0; height:0; }',
	'.vp-sw i { position:absolute; inset:0; border-radius:10px; background:rgba(128,128,128,.45); transition:.2s; }',
	'.vp-sw i:before { content:""; position:absolute; width:14px; height:14px; border-radius:50%; background:#fff; top:3px; left:3px; transition:.2s; }',
	'.vp-sw input:checked + i { background:#2fb36d; }',
	'.vp-sw input:checked + i:before { transform:translateX(18px); }',
	'.vp-sw input:disabled + i { opacity:.35; }',
	'.vp-swlab { font-size:.78rem; margin-left:6px; opacity:.8; }',
	'.vp-centre { text-align:center; }',
].join('\n');

function safe(p) { return p.catch(function() { return null; }); }
function rd(path) { return safe(callRead(path)).then(function(r) { return (r && r.data != null) ? String(r.data) : ''; }); }
function ex(cmd, args) { return safe(callExec(cmd, args)).then(function(r) { return (r && r.stdout) ? String(r.stdout) : ''; }); }

function fmtBytes(n) {
	n = Number(n) || 0;
	var u = [ 'B', 'KB', 'MB', 'GB', 'TB' ], i = 0;
	while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
	return (i === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + u[i];
}
function fmtRate(n) { return fmtBytes(n) + '/s'; }
function fmtSpeed(n) {  /* demo legend units: Mbps with 1 decimal at >= 1 MB/s, else KB/s */
	n = Number(n) || 0;
	if (n >= 1024 * 1024) return (n * 8 / 1000000).toFixed(1) + ' Mbps';
	return (n / 1024).toFixed(n >= 10240 ? 0 : 1) + ' KB/s';
}
function fmtGB(n) { return (Number(n) / 1073741824).toFixed(2) + ' GB'; }  /* demo totals line: 2-decimal GB */
function fmtAge(s) {
	if (s < 90) return s + ' s ago';
	if (s < 5400) return Math.round(s / 60) + ' min ago';
	return Math.round(s / 3600) + ' h ago';
}
function fmtHs(age) {  /* demo handshake wording: "38s ago" */
	if (age == null) return '—';
	return age < 3600 ? age + 's ago' : fmtAge(age);
}
function fmtUptime(s) {  /* demo System Uptime style: "2d 07:41:12" */
	s = Math.max(0, Math.floor(Number(s) || 0));
	function p(n) { return (n < 10 ? '0' : '') + n; }
	return Math.floor(s / 86400) + 'd ' + p(Math.floor(s % 86400 / 3600)) + ':' + p(Math.floor(s % 3600 / 60)) + ':' + p(s % 60);
}
function fmtUptimeWan(s) {  /* demo WAN stat sub style: "2d 07:41" */
	s = Math.max(0, Math.floor(Number(s) || 0));
	function p(n) { return (n < 10 ? '0' : '') + n; }
	return Math.floor(s / 86400) + 'd ' + p(Math.floor(s % 86400 / 3600)) + ':' + p(Math.floor(s % 3600 / 60));
}
function fmtTime12(ts) {  /* 12-hour AM/PM, as decided for the dashboard.
	                       LuCI's localtime is the router's wall time encoded as a UTC
	                       epoch (the old view printed it with toISOString), so format
	                       from the UTC fields directly - a browser-local conversion
	                       would shift it by the browser's timezone a second time. */
	var d = new Date(ts * 1000), h = d.getUTCHours(), ap = h >= 12 ? 'PM' : 'AM';
	function p(n) { return (n < 10 ? '0' : '') + n; }
	return (h % 12 || 12) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) + ' ' + ap;
}
function isPrivate(ip) { return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip); }
function listOf(v) { return v == null ? [] : (Array.isArray(v) ? v.slice() : String(v).split(/\s+/)); }
function ipNum(ip) { return ip.split('.').reduce(function(a, b) { return a * 256 + (+b || 0); }, 0); }
function isWifiSubnet(ip) { return String(ip).indexOf('192.168.20.') === 0; }  /* demo rule: .20 devices never get direct ISP internet */
function isLanSubnet(ip) { return String(ip).indexOf('192.168.10.') === 0; }  /* LAN-only filter: /proc/net/arp covers ALL interfaces (incl. the PPPoE WAN side), so non-LAN ARP entries must never become devices */

return view.extend({
	render: function() {
		var els = {}, hist = { rx: [], tx: [] }, last = null, lastCpu = null;
		var lastWan = null, wanDev = null, lanDev = null, n = 0, leaseNames = {};
		var ctx = { allow: null, mode: null, vpnRule: null, hosts: {}, vpnRules: {} };
		var retained = {};   /* mac -> { row, firstSeen } for rule-less devices (demo retention, UI-side only) */
		var canvas = E('canvas', { 'class': 'vp-graph' });

		function stat(key, title) {
			els[key] = E('div', { 'class': 'vp-big' }, '-');
			els[key + 'Sub'] = E('div', { 'class': 'vp-sub' }, '');
			els[key + 'Extra'] = E('div', { 'class': 'vp-extra' });
			return E('div', { 'class': 'vp-card' }, [ E('h3', {}, title), els[key], els[key + 'Sub'], els[key + 'Extra'] ]);
		}
		function kv(key, label) {
			els[key] = E('span', { 'class': 'vp-val' }, '-');
			return E('div', { 'class': 'vp-kv' }, [ E('span', { 'class': 'vp-key' }, label), els[key] ]);
		}
		function meter(key, label) {
			els[key] = E('span', { 'class': 'vp-val' }, '-');
			els[key + 'Bar'] = E('i');
			return E('div', {}, [
				E('div', { 'class': 'vp-kv' }, [ E('span', { 'class': 'vp-key' }, label), els[key] ]),
				E('div', { 'class': 'vp-bar' }, [ els[key + 'Bar'] ])
			]);
		}
		function setStat(key, ok, text, sub) {
			els[key].textContent = text;
			els[key].className = 'vp-big' + (ok === null ? '' : ok ? ' vp-ok' : ' vp-bad');
			els[key + 'Sub'].textContent = sub || '';
		}
		function setMeter(key, pct, text) {
			els[key].textContent = text;
			els[key + 'Bar'].style.width = Math.max(0, Math.min(100, pct)) + '%';
			els[key + 'Bar'].className = pct >= 85 ? 'hot' : '';
		}

		els.devList = E('div', {}, E('div', { 'class': 'vp-empty' }, 'Loading...'));
		els.connList = E('div', {}, E('div', { 'class': 'vp-empty' }, 'Loading...'));
		els.connCount = E('span', { 'class': 'vp-badge ok' }, '');
		els.devMsg = E('div', { 'class': 'vp-note' });
		els.wgConf = E('textarea', { 'class': 'vp-conf', spellcheck: 'false', placeholder: '[Interface]\nPrivateKey = ...\nAddress = ...\nDNS = ...\n\n[Peer]\nPublicKey = ...\nEndpoint = ...' });
		els.wgMsg = E('div', { 'class': 'vp-note' });
		var usageByMac = {};   /* mac -> { rx, tx } from wrtbwmon; rendered ONLY as the All Devices "Today's Usage" column, matched per device row */
		els.rxNow = E('b', {}, '-');
		els.txNow = E('b', {}, '-');
		els.totDown = E('b', {}, '—');   /* Live Traffic totals line (demo): today's totals from wrtbwmon, session total from WAN device counters */
		els.totUp = E('b', {}, '—');
		els.totSess = E('b', {}, '—');
		els.sysSub = E('p', { 'class': 'vp-hint' }, 'Radxa Cubie A5E (A527) · 1 GB RAM');  /* demo System subtitle; RAM figure refreshed from system info */
		var vpnAddr = null;   /* WireGuard tunnel address, from the network.interface dump (vpn interface) */

		/* ---- Tabs ---- */
		var tabBtns = {}, tabSecs = {};
		function tabBtn(id, label) {
			tabBtns[id] = E('button', { 'class': id === 'dash' ? 'on' : '', click: function() { showTab(id); } }, label);
			return tabBtns[id];
		}
		function showTab(id) {
			Object.keys(tabSecs).forEach(function(k) {
				tabSecs[k].className = 'vp-tab' + (k === id ? ' on' : '');
				tabBtns[k].className = k === id ? 'on' : '';
			});
			if (id === 'dash') draw();
		}

		tabSecs.dash = E('div', { 'class': 'vp-tab on' }, [
			E('div', { 'class': 'vp-top' }, [
				stat('wanstat', 'WAN · PPPoE'),
				stat('lanstat', 'LAN'),
				stat('apstat', 'External AP'),
				stat('vpnstat', 'VPN · WireGuard')
			]),
			E('div', { 'class': 'vp-cols' }, [
				E('div', { 'class': 'vp-card' }, [
					E('h3', {}, 'Live Traffic — WAN'),
					E('div', { 'class': 'vp-legend' }, [
						E('span', {}, [ E('i', { 'class': 'vp-dot', 'style': 'background:#22c3d6' }), 'Down ', els.rxNow ]),
						E('span', {}, [ E('i', { 'class': 'vp-dot', 'style': 'background:#7c5cf0' }), 'Up ', els.txNow ])
					]),
					canvas,
					E('div', { 'class': 'vp-totals' }, [
						E('span', {}, [ "Today's download: ", els.totDown ]),
						E('span', {}, [ "Today's upload: ", els.totUp ]),
						E('span', {}, [ 'Session total: ', els.totSess ])
					])
				]),
				E('div', { 'class': 'vp-card' }, [
					E('h3', {}, 'System'),
					els.sysSub,
					meter('cpuTemp', 'CPU temperature'),
					meter('cpuUse', 'CPU usage'),
					meter('mem', 'Memory'),
					meter('rootfs', 'Rootfs'),
					kv('uptime', 'Uptime'),
					kv('time', 'System time')
				])
			]),
			E('div', { 'class': 'vp-cols' }, [
				E('div', { 'class': 'vp-card' }, [
					E('h3', {}, [ 'Connected Devices ', els.connCount ]),
					E('p', { 'class': 'vp-hint' }, 'Devices connected right now on the LAN — phones and tablets join through the external AP.'),
					els.connList,
					E('div', { 'class': 'vp-actions' }, [ E('button', { 'class': 'cbi-button', click: function() { showTab('devices'); } }, 'Manage devices') ])
				]),
				E('div', { 'class': 'vp-card' }, [
					E('h3', {}, 'WireGuard Tunnel'),
					kv('wgIface', 'Interface'), kv('wgEp', 'Endpoint'), kv('wgTun', 'Tunnel IP'), kv('wgTr', 'Transfer'), kv('wgHs', 'Last handshake')
				])
			])
		]);

		/* Demo stat-card defaults that need no data read: the External AP
		   card's sub is the demo's fixed sentence (its big value, TENDA-AP,
		   is set by devices() when the AP is found in the device data), and
		   the VPN card's big value is his provider's name (sub is composed
		   by wireguard() from the tunnel address + handshake age). */
		els.apstat.textContent = '—';
		els.apstatSub.textContent = 'Wireless clients join the LAN through the external AP';
		els.vpnstat.textContent = 'IPVanish';

		tabSecs.devices = E('div', { 'class': 'vp-tab' }, [
			E('div', { 'class': 'vp-card' }, [
				E('h3', {}, 'All Devices'),
				E('p', { 'class': 'vp-hint' }, 'Every device is on the LAN (192.168.10.xx) — phones and tablets connect through the external AP and appear here the same way. A new device appears with a warning sign beside its name and starts with no internet — turn Internet or VPN on to allow it. Internet and VPN are exclusive: turning one on turns the other off, so a device on VPN has no direct ISP path at all — it reaches the internet only through the tunnel, and if the tunnel is down it has no internet (kill-switch). VPN is for selected devices only and works on the device\'s current IP. Lock IP makes DHCP assign the same IP every time. A device with no rule set stays on this list for 18 minutes after it was last seen — the time left is shown under its name, and when it runs out the device is removed automatically. Setting any rule (Internet, VPN or Lock IP) keeps the device on the list permanently, even after it disconnects.'),
				els.devMsg, els.devList
			]),
			E('div', { 'class': 'vp-card' }, [
				E('h3', {}, 'Change WireGuard Config'),
				E('div', { 'class': 'vp-hint' }, 'Paste the full WireGuard .conf. Server, key, address and DNS are updated. The private key is never shown again.'),
				els.wgConf, els.wgMsg,
				E('div', { 'class': 'vp-actions' }, [ E('button', { 'class': 'cbi-button', click: function() { saveWg(); } }, 'Apply Config') ])
			])
		]);

		var root = E('div', { 'class': 'vp' }, [
			E('style', {}, CSS),
			E('div', { 'class': 'vp-tabs' }, [ tabBtn('dash', 'Dashboard'), tabBtn('devices', 'Devices & VPN') ]),
			tabSecs.dash, tabSecs.devices
		]);

		function draw() {
			var dpr = window.devicePixelRatio || 1;
			var w = canvas.clientWidth || 600, h = canvas.clientHeight || 190;
			if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
			var c = canvas.getContext('2d');
			c.setTransform(dpr, 0, 0, dpr, 0, 0);
			c.clearRect(0, 0, w, h);
			var max = 1024;
			hist.rx.concat(hist.tx).forEach(function(v) { if (v > max) max = v; });
			max *= 1.15;
			c.strokeStyle = 'rgba(128,128,128,.25)'; c.lineWidth = 1;
			for (var g = 1; g < 4; g++) { var y = Math.round(h * g / 4) + .5; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
			c.fillStyle = 'rgba(128,128,128,.9)'; c.font = '11px sans-serif';
			c.fillText(fmtRate(max), 4, 12);
			function line(arr, color) {
				if (arr.length < 2) return;
				var step = w / 59, x0 = w - (arr.length - 1) * step;
				c.beginPath();
				arr.forEach(function(v, i) {
					var x = x0 + i * step, y = h - (v / max) * (h - 4) - 2;
					if (i) c.lineTo(x, y); else c.moveTo(x, y);
				});
				c.strokeStyle = color; c.lineWidth = 2; c.stroke();
				c.lineTo(w, h); c.lineTo(x0, h); c.closePath();
				c.globalAlpha = .18; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
			}
			line(hist.tx, '#7c5cf0');
			line(hist.rx, '#22c3d6');
		}

		function fast() {
			return safe(callIfaces()).then(function(list) {
				var wan = null, lan = null;
				(list || []).forEach(function(i) {
					if (i.interface === 'lan') lan = i;
					if (i.interface === VPN_IFACE) {
						var va = i['ipv4-address'] && i['ipv4-address'][0];
						vpnAddr = va ? va.address : vpnAddr;
						return;
					}
					if (!i.up || i.interface === 'loopback' || i.interface === 'lan') return;
					var def = (i.route || []).some(function(r) { return r.target === '0.0.0.0' && r.mask === 0 && !r.table; });
					if (def && !wan) wan = i;
				});
				lanDev = lan ? lan.l3_device : null;
				wanDev = wan ? wan.l3_device : null;
				lastWan = wan;
				/* Demo stat cards: "WAN · PPPoE" (Connected; IP + PPPoE uptime
				   from the ubus interface dump) and "LAN" (the LAN CIDR; its
				   device count is filled in by devices(), the filtered list). */
				var lanIp = lan && lan['ipv4-address'] && lan['ipv4-address'][0];
				setStat('lanstat', null, lanIp ? lanIp.address + '/' + lanIp.mask : '192.168.10.1/24', els.lanstatSub.textContent || '');
				var wanIp = wan && wan['ipv4-address'] && wan['ipv4-address'][0];
				setStat('wanstat', wan ? true : false, wan ? 'Connected' : 'Not connected',
					wan ? (wanIp ? 'IP ' + wanIp.address : 'IP —') + (wan.uptime != null ? ' · uptime ' + fmtUptimeWan(wan.uptime) : '') : 'WAN is down');
				if (!wanDev) return;
				return safe(callDev(wanDev)).then(function(d) {
					if (!d || !d.statistics) return;
					var now = Date.now(), rx = d.statistics.rx_bytes, tx = d.statistics.tx_bytes;
					/* Session total (demo totals line): the WAN device's own
					   RX+TX counters, i.e. everything since the interface came up. */
					els.totSess.textContent = fmtGB(rx + tx);
					if (last && now > last.t) {
						var dt = (now - last.t) / 1000;
						var r = Math.max(0, (rx - last.rx) / dt), u = Math.max(0, (tx - last.tx) / dt);
						hist.rx.push(r); hist.tx.push(u);
						if (hist.rx.length > 60) { hist.rx.shift(); hist.tx.shift(); }
						els.rxNow.textContent = fmtSpeed(r);
						els.txNow.textContent = fmtSpeed(u);
					}
					last = { t: now, rx: rx, tx: tx };
					draw();
				});
			});
		}

		function note(t, bad) { els.devMsg.textContent = t; els.devMsg.className = 'vp-note ' + (bad ? 'vp-bad' : 'vp-ok'); }
		function fwReload() { return ex('/etc/init.d/firewall', [ 'reload' ]); }
		function netReload() { return ex('/etc/init.d/network', [ 'reload' ]); }

		/* --- generic UCI list edit on ONE named firewall rule only --- */
		function editRuleList(ruleCtx, key, val, add) {
			if (!ruleCtx) return Promise.reject(new Error('rule not found'));
			var list = listOf(ruleCtx.rule[key]);
			var idx = list.indexOf(val);
			if (add && idx < 0) list.push(val);
			if (!add && idx >= 0) list.splice(idx, 1);
			var v = {}; v[key] = list;
			ruleCtx.rule[key] = list;
			return callUciSet('firewall', ruleCtx.id, v).then(function() { return callUciCommit('firewall'); });
		}
		function allowKey() { return ctx.mode === 'ip' ? 'src_ip' : 'src_mac'; }
		function allowVal(r) { return ctx.mode === 'ip' ? r.ip : r.mac.toUpperCase(); }

		function addDirect(r) { return editRuleList(ctx.allow, allowKey(), allowVal(r), true); }
		function removeDirect(r) { return ctx.allow ? editRuleList(ctx.allow, allowKey(), allowVal(r), false) : Promise.resolve(); }

		/* VPN DNS redirect ("vpndev-dns"): on the live router it covers the
		   existing VPN device (.100). A new VPN device is added to its src_ip
		   list so its DNS also goes to the tunnel DNS, and removed again when
		   VPN is turned off. Verify with `fw4 check` in the live test. */
		function editVpnDns(ip, add) {
			return safe(callUci('firewall', 'redirect')).then(function(res) {
				var rv = (res && res.values) || {}, target = null;
				Object.keys(rv).forEach(function(k) { if (rv[k].name === 'vpndev-dns') target = { id: k, rule: rv[k] }; });
				if (!target) return null;
				return editRuleList(target, 'src_ip', ip, add);
			});
		}

		function addVpn(r) {
			/* Mirrors the live .100 setup exactly (docs/wireguard-per-device.md):
			   1) IP into allow-vpn-device src_ip list,
			   2) UCI network rule vpndev_<octet>: src=<ip>/32 lookup=100 priority=100
			      (this is what persists "ip rule from <ip> lookup 100" across reboot;
			      table 100 itself - VPN default + unreachable kill-switch - is global),
			   3) IP into the vpndev-dns redirect src_ip list. */
			var p = editRuleList(ctx.vpnRule, 'src_ip', r.ip, true).catch(function() { return null; }); /* rule may be absent; network rule is the routing core */
			var existing = ctx.vpnRules[r.ip];
			if (!existing) {
				var name = 'vpndev_' + r.ip.split('.')[3];
				p = p.then(function() { return callUciAdd('network', 'rule', name, { src: r.ip + '/32', lookup: VPN_TABLE, priority: '100' }); });
			}
			return p.then(function() { return callUciCommit('network'); })
				.then(function() { return editVpnDns(r.ip, true); });
		}
		function removeVpn(r) {
			var p = ctx.vpnRule ? editRuleList(ctx.vpnRule, 'src_ip', r.ip, false).catch(function() { return null; }) : Promise.resolve();
			var sec = ctx.vpnRules[r.ip];
			if (sec) p = p.then(function() { return callUciDelSection('network', sec); }).then(function() { return callUciCommit('network'); });
			return p.then(function() { return editVpnDns(r.ip, false); });
		}

		function lockIp(r) {
			/* The live router already has 54 static hosts: never duplicate one.
			   If this MAC already has a host section, Lock IP is already done. */
			if (ctx.hosts[r.mac]) return Promise.resolve();
			var id = 'lease_' + r.mac.replace(/:/g, '');
			var name = (leaseNames[r.mac] || ('device-' + r.ip.split('.')[3])).replace(/[^A-Za-z0-9-]/g, '-').slice(0, 30);
			return callUciAdd('dhcp', 'host', id, { name: name, mac: r.mac, ip: r.ip })
				.then(function() { return callUciCommit('dhcp'); })
				.then(function() { return ex('/etc/init.d/dnsmasq', [ 'reload' ]); });
		}
		function unlockIp(r) {
			var sec = ctx.hosts[r.mac];
			if (!sec) return Promise.resolve();
			return callUciDelSection('dhcp', sec)
				.then(function() { return callUciCommit('dhcp'); })
				.then(function() { return ex('/etc/init.d/dnsmasq', [ 'reload' ]); });
		}

		/* --- exclusive state machine: applying one state removes the other --- */
		function setState(r, kind, on) {
			if (kind === 'internet' && on && isWifiSubnet(r.ip)) { note('Wi-Fi subnet devices cannot use direct internet - VPN only.', true); return devices(); }
			note('Working...', false);
			var p;
			if (kind === 'internet') p = on ? removeVpn(r).then(function() { return addDirect(r); }).then(function() { return Promise.all([ fwReload(), netReload() ]); })
			                               : removeDirect(r).then(function() { return fwReload(); });
			else if (kind === 'vpn') p = on ? removeDirect(r).then(function() { return addVpn(r); }).then(function() { return Promise.all([ fwReload(), netReload() ]); })
			                               : removeVpn(r).then(function() { return Promise.all([ fwReload(), netReload() ]); });
			else /* lock */ p = on ? lockIp(r) : unlockIp(r);
			return p.then(function() {
				note((kind === 'lock' ? (on ? 'Locked ' : 'Unlocked ') + r.ip
					: kind === 'internet' ? (on ? 'Direct internet for ' : 'Internet off for ') + r.ip
					: (on ? 'VPN on for ' : 'VPN off for ') + r.ip), false);
				return devices();
			}).catch(function(e) { note('Failed: ' + ((e && e.message) || e), true); return devices(); });
		}

		function toggle(r, kind, checked) {
			var input = E('input', { type: 'checkbox' });
			if (checked) input.checked = true;
			var lockedOff = kind === 'internet' && isWifiSubnet(r.ip);
			if (lockedOff) { input.disabled = true; input.checked = false; }
			input.addEventListener('change', function() { setState(r, kind, input.checked); });
			return E('span', { 'class': 'vp-swcell' }, [
				E('label', { 'class': 'vp-sw' }, [ input, E('i') ]),
				E('span', { 'class': 'vp-swlab' }, lockedOff ? 'Locked' : (checked ? 'On' : 'Off'))
			]);
		}

		function statusPill(r) {
			/* Demo pill wording, exactly: Direct (ISP) / Via VPN · No ISP
			   path / New · No internet / No internet. */
			if (r.isNew && !r.saved) return E('span', { 'class': 'vp-badge warn' }, 'New · No internet');
			if (r.vpn) return E('span', { 'class': 'vp-badge vpn' }, 'Via VPN · No ISP path');
			if (r.internet) return E('span', { 'class': 'vp-badge ok' }, 'Direct (ISP)');
			return E('span', { 'class': 'vp-badge bad' }, 'No internet');
		}

		function renderConnected(rows) {
			var online = rows.filter(function(r) { return r.online; });
			els.connCount.textContent = online.length + ' online';
			els.connList.textContent = '';
			if (!online.length) { els.connList.appendChild(E('div', { 'class': 'vp-empty' }, 'No devices found.')); return; }
			online.forEach(function(r) {
				/* Demo row: name big, subtext "<ip> · LAN" (no wired/via-AP
				   label - the router cannot tell bridged-AP clients from
				   wired ones), demo status pill on the right. */
				var nameKids = [ leaseNames[r.mac] || 'Unknown device' ];
				if (r.isNew && !r.saved) nameKids.push(E('span', { 'class': 'vp-warn', title: 'New device - no internet yet' }, '⚠'));
				els.connList.appendChild(E('div', { 'class': 'vp-dev' }, [
					E('span', {}, [
						E('div', {}, nameKids),
						E('small', {}, r.ip + ' · LAN')
					]),
					E('span', {}, [ statusPill(r) ])
				]));
			});
		}

		function devices() {
			return Promise.all([ rd('/proc/net/arp'), safe(callLeases()), safe(callUci('dhcp', 'host')), safe(callUci('firewall', 'rule')), safe(callUci('network', 'rule')), rd(NEWDB), ex('/bin/date', [ '+%s' ]) ]).then(function(res) {
				var rows = [], onlineMacs = {};
				leaseNames = {};
				((res[1] && res[1].dhcp_leases) || []).forEach(function(l) {
					if (l.macaddr) leaseNames[l.macaddr.toLowerCase()] = l.hostname || '';
				});
				ctx.hosts = {};
				var hv = (res[2] && res[2].values) || {};
				Object.keys(hv).forEach(function(k) { listOf(hv[k].mac).forEach(function(m) { ctx.hosts[m.toLowerCase()] = k; }); });

				ctx.allow = null; ctx.mode = null; ctx.vpnRule = null;
				var rv = (res[3] && res[3].values) || {};
				Object.keys(rv).forEach(function(k) {
					if (rv[k].name === ALLOW_RULE) ctx.allow = { id: k, rule: rv[k] };
					if (rv[k].name === VPN_RULE) ctx.vpnRule = { id: k, rule: rv[k] };
					/* every other rule is never read into a writable ctx and never modified */
				});
				var allowed = {};
				if (ctx.allow) {
					if (ctx.allow.rule.src_mac !== undefined) ctx.mode = 'mac';
					else if (ctx.allow.rule.src_ip !== undefined) ctx.mode = 'ip';
					if (ctx.mode) listOf(ctx.allow.rule[allowKey()]).forEach(function(v) { allowed[String(v).toLowerCase()] = true; });
				}
				var vpnIps = {};
				if (ctx.vpnRule) listOf(ctx.vpnRule.src_ip).forEach(function(v) { vpnIps[String(v).replace(/\/32$/, '')] = true; });
				ctx.vpnRules = {};
				var nv = (res[4] && res[4].values) || {};
				Object.keys(nv).forEach(function(k) {
					if (String(nv[k].lookup) === VPN_TABLE && nv[k].src) {
						var ip = String(nv[k].src).replace(/\/32$/, '');
						vpnIps[ip] = true; ctx.vpnRules[ip] = k;
					}
				});

				/* LAN-only ghost filter: /proc/net/arp lists neighbours on EVERY
				   interface, including the PPPoE WAN side (e.g. a duplicate of a
				   LAN device's MAC with an ISP-side 10.39.x.x address). Keep only
				   entries whose IP is in the LAN subnet, and dedupe by MAC so one
				   device can never appear twice - the LAN address is the only one
				   that can pass the filter, so it always wins. */
				var arpSeen = {};
				res[0].split('\n').slice(1).forEach(function(line) {
					var f = line.trim().split(/\s+/);
					if (f.length < 6 || f[2] !== '0x2') return;
					if (!isLanSubnet(f[0])) return;
					var mac = f[3].toLowerCase();
					if (arpSeen[mac]) return;
					arpSeen[mac] = true;
					onlineMacs[mac] = true;
					rows.push({ ip: f[0], mac: mac, online: true });
				});

				/* tracker "New" timestamps */
				var nowT = parseInt(String(res[6]).trim(), 10) || Math.floor(Date.now() / 1000), seen = {}, left = {};
				String(res[5]).split('\n').forEach(function(l) {
					var f = l.split(','), t = +f[0], m = (f[1] || '').toLowerCase();
					if (t && m && (!seen[m] || t > seen[m])) seen[m] = t;
				});
				Object.keys(seen).forEach(function(m) {
					var d = nowT - seen[m];
					if (d >= 0 && d < NEW_MINUTES * 60) left[m] = Math.max(1, Math.ceil((NEW_MINUTES * 60 - d) / 60));
				});

				/* enrich rows with state */
				rows.forEach(function(r) {
					r.internet = ctx.mode ? !!allowed[(ctx.mode === 'mac' ? r.mac : r.ip).toLowerCase()] : false;
					if (isWifiSubnet(r.ip)) r.internet = false;
					r.vpn = !!vpnIps[r.ip];
					r.lock = !!ctx.hosts[r.mac];
					r.saved = r.internet || r.vpn || r.lock;
					r.isNew = !!left[r.mac];
					r.newLeft = left[r.mac] || 0;
				});

				/* retention (demo): rule-less devices stay 18 min from first seen, then auto-remove */
				var nowMs = Date.now();
				rows.forEach(function(r) {
					if (r.saved) { delete retained[r.mac]; return; }
					if (!retained[r.mac]) retained[r.mac] = { row: r, firstSeen: seen[r.mac] ? seen[r.mac] * 1000 : nowMs };
					else retained[r.mac].row = r;
				});
				Object.keys(retained).forEach(function(m) {
					var ent = retained[m];
					if (nowMs - ent.firstSeen >= RETENTION_MS) { delete retained[m]; return; }
					if (!onlineMacs[m]) rows.push(Object.assign({}, ent.row, { online: false }));
				});
				rows.forEach(function(r) {
					r.expirable = !r.saved && !!retained[r.mac];
					r.expireAt = r.expirable ? retained[r.mac].firstSeen + RETENTION_MS : 0;
				});

				rows.sort(function(a, b) {
					var na = (a.isNew && !a.saved) ? 1 : 0, nb = (b.isNew && !b.saved) ? 1 : 0;
					if (na !== nb) return nb - na;
					return ipNum(a.ip) - ipNum(b.ip);
				});
				/* Demo "LAN" stat card sub: "<n> devices connected" - the
				   FILTERED device list length (LAN-only, MAC-deduped). */
				var onlineCount = rows.filter(function(r) { return r.online; }).length;
				els.lanstatSub.textContent = onlineCount + ' devices connected';
				/* Demo "External AP" stat card: TENDA-AP when the AP is found
				   in the device data (lease or static-host name), else "—". */
				var apFound = Object.keys(leaseNames).some(function(m) { return leaseNames[m] === 'TENDA-AP'; })
					|| Object.keys(hv).some(function(k) { return hv[k].name === 'TENDA-AP'; });
				els.apstat.textContent = apFound ? 'TENDA-AP' : '—';
				/* Demo totals line: today's download/upload = the wrtbwmon
				   sums over the KNOWN devices in this list (same data as the
				   "Today's Usage" column). No usage data yet -> "—". */
				if (Object.keys(usageByMac).length) {
					var tRx = 0, tTx = 0;
					rows.forEach(function(r) { var u = usageByMac[r.mac]; if (u) { tRx += u.rx; tTx += u.tx; } });
					els.totDown.textContent = fmtGB(tRx);
					els.totUp.textContent = fmtGB(tTx);
				}
				renderConnected(rows);

				els.devList.textContent = '';
				if (!rows.length) { els.devList.appendChild(E('div', { 'class': 'vp-empty' }, 'No devices found.')); return; }
				var tbody = E('tbody');
				var maxUse = 0;
				rows.forEach(function(r) { var u = usageByMac[r.mac]; if (u && u.rx + u.tx > maxUse) maxUse = u.rx + u.tx; });
				rows.forEach(function(r) {
					var nameKids = [ leaseNames[r.mac] || 'Unknown device' ];
					if (r.isNew && !r.saved) nameKids.push(E('span', { 'class': 'vp-warn', title: 'New device - no internet yet' }, '⚠'));
					var devCell = [ E('div', { 'class': 'vp-devname' }, nameKids), E('div', {}, r.online ? '' : 'Offline') ];
					/* "New" treatment is for rule-less devices only: any rule
					   (saved = internet || vpn || lock) makes the device permanent,
					   so the countdown badge needs the same !saved guard as the
					   warning sign above and statusPill() (fix round 4: a saved
					   device such as ABBU showed "New: 3 min left" live). */
					if (r.isNew && !r.saved) devCell.push(E('div', {}, E('span', { 'class': 'vp-badge ok' }, 'New: ' + r.newLeft + ' min left')));
					if (r.expirable) devCell.push(E('div', { 'class': 'vp-countdown', 'data-expire': String(r.expireAt) }, ''));
					/* "Today's Usage" column (demo position): usage is rendered ONLY
					   here, per known device row, matched by MAC from wrtbwmon -
					   unmatched/unknown-MAC usage entries are never rendered. */
					var u = usageByMac[r.mac], useKids;
					if (u && u.rx + u.tx > 0) {
						var ubar = E('i'); ubar.style.width = (maxUse ? (u.rx + u.tx) / maxUse * 100 : 0) + '%';
						useKids = [ E('div', {}, fmtBytes(u.rx + u.tx)), E('div', { 'class': 'vp-bar', 'style': 'width:110px' }, [ ubar ]), E('div', {}, E('small', {}, 'Down ' + fmtBytes(u.rx) + ' · Up ' + fmtBytes(u.tx))) ];
					} else useKids = [ E('div', {}, '-') ];
					tbody.appendChild(E('tr', {}, [
						E('td', {}, devCell),
						E('td', {}, [ E('div', { 'class': 'vp-ip' }, r.ip), E('div', {}, r.mac) ]),
						E('td', {}, 'LAN'),
						E('td', {}, useKids),
						E('td', { 'class': 'vp-centre' }, [ toggle(r, 'internet', r.internet) ]),
						E('td', { 'class': 'vp-centre' }, [ toggle(r, 'vpn', r.vpn) ]),
						E('td', { 'class': 'vp-centre' }, [ toggle(r, 'lock', r.lock) ]),
						E('td', {}, [ statusPill(r) ])
					]));
				});
				els.devList.appendChild(E('table', { 'class': 'vp-table' }, [
					E('thead', {}, E('tr', {}, [ E('th', {}, 'Device'), E('th', {}, 'IP / MAC'), E('th', {}, 'Connection'), E('th', {}, "Today's Usage"), E('th', { 'class': 'vp-centre' }, 'Internet'), E('th', { 'class': 'vp-centre' }, 'VPN'), E('th', { 'class': 'vp-centre' }, 'Lock IP'), E('th', {}, 'Status') ])),
					tbody
				]));
				updateCountdowns();
			});
		}

		function fmtLeft(ms) {
			var s = Math.max(0, Math.ceil(ms / 1000));
			return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
		}
		function updateCountdowns() {
			var any = false;
			document.querySelectorAll('.vp-countdown').forEach(function(el) {
				any = true;
				var leftMs = (+el.getAttribute('data-expire')) - Date.now();
				if (leftMs <= 0) { devices(); return; }
				el.textContent = 'Auto-removes in ' + fmtLeft(leftMs) + ' if no rule is set';
			});
			return any;
		}
		setInterval(updateCountdowns, 1000);

		function loadUsage() {
			/* wrtbwmon data is loaded into usageByMac ONLY - it is rendered
			   exclusively as the "Today's Usage" column of the All Devices
			   table, matched per device row by MAC (demo design). Entries
			   that match no known device are therefore never rendered, and
			   the all-zero MAC is always skipped here at parse time. */
			return rd(USAGE_DBS[0]).then(function(t) { return t.trim() ? t : rd(USAGE_DBS[1]); }).then(function(txt) {
				var lines = String(txt).split('\n').filter(function(l) { return l.trim(); });
				if (!lines.length) return;
				var head = [ 'mac', 'ip', 'iface', 'speed_in', 'speed_out', 'in', 'out', 'total', 'first_date', 'last_date' ];
				if (lines[0].charAt(0) === '#' || /^mac,/i.test(lines[0])) head = lines.shift().replace(/^#/, '').toLowerCase().split(',');
				var iM = head.indexOf('mac'), iIn = head.indexOf('in'), iOut = head.indexOf('out'), agg = {};
				lines.forEach(function(l) {
					var f = l.split(','), mac = (f[iM] || '').toLowerCase();
					if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) return;
					if (mac === '00:00:00:00:00:00') return;
					var a = agg[mac] || (agg[mac] = { mac: mac, rx: 0, tx: 0 });
					a.rx += (+f[iIn] || 0); a.tx += (+f[iOut] || 0);
				});
				usageByMac = agg;
				return devices();   /* re-render so the usage column fills in */
			});
		}

		/* Round 3: the old dns()/wgdns() helpers only fed UI the demo does
		   not have (the LAN card's DNS extra lines and the WireGuard "DNS
		   in use" row), so they were removed with those elements. The
		   vpndev-dns redirect itself is untouched - saveWg() still updates
		   its dest_ip and the VPN toggles still edit its src_ip list. */

		function wgNote(t, bad) { els.wgMsg.textContent = t; els.wgMsg.className = 'vp-note ' + (bad ? 'vp-bad' : 'vp-ok'); }

		function saveWg() {
			var txt = els.wgConf.value.replace(/\r/g, '');
			var g = function(re) { var m = txt.match(re); return m ? m[1].replace(/\s+/g, '') : ''; };
			var pk = g(/^\s*PrivateKey\s*=\s*(.+)$/mi), pub = g(/^\s*PublicKey\s*=\s*(.+)$/mi);
			var addr = g(/^\s*Address\s*=\s*(.+)$/mi).split(',')[0], ep = g(/^\s*Endpoint\s*=\s*(.+)$/mi);
			var dns = g(/^\s*DNS\s*=\s*(.+)$/mi).split(',').filter(Boolean);
			var key = /^[A-Za-z0-9+\/]{43}=$/, ip = /^\d{1,3}(\.\d{1,3}){3}$/;
			if (!key.test(pk)) return wgNote('PrivateKey is missing or invalid', true);
			if (!key.test(pub)) return wgNote('PublicKey is missing or invalid', true);
			if (!/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(addr)) return wgNote('Address is missing or invalid', true);
			if (!/^[A-Za-z0-9.-]+:\d{1,5}$/.test(ep)) return wgNote('Endpoint is missing or invalid', true);
			if (!dns.every(function(d) { return ip.test(d); })) return wgNote('DNS is invalid', true);
			var host = ep.replace(/:\d+$/, ''), port = ep.match(/:(\d+)$/)[1];
			wgNote('Saving...', false);
			return callUciSet('network', VPN_IFACE, { private_key: pk, addresses: [ addr ] })
				.then(function() { return callUciSet('network', VPN_PEER, { public_key: pub, endpoint_host: host, endpoint_port: port }); })
				.then(function() { return dns.length ? callUciSet('network', VPN_PEER, { dns_info: dns.join(' ') }) : callUciDel('network', VPN_PEER, [ 'dns_info' ]); })
				.then(function() { return callUciCommit('network'); })
				.then(function() { return safe(callUci('firewall', 'redirect')); })
				.then(function(r) {
					var rv = (r && r.values) || {}, id = null;
					Object.keys(rv).forEach(function(k) { if (!id && rv[k].name === 'vpndev-dns') id = k; });
					if (!id || !dns.length) return null;
					return callUciSet('firewall', id, { dest_ip: dns[0] })
						.then(function() { return callUciCommit('firewall'); })
						.then(function() { return fwReload(); });
				})
				.then(function() { return netReload(); })
				.then(function() {
					els.wgConf.value = '';
					wgNote('Server saved. Reconnecting...', false);
					setTimeout(function() { wireguard(); }, 5000);
				})
				.catch(function(e) { wgNote('Failed: ' + ((e && e.message) || e), true); });
		}

		function wireguard() {
			var WG = '/usr/bin/wg';
			return Promise.all([
				ex(WG, [ 'show', VPN_IFACE, 'latest-handshakes' ]),
				ex(WG, [ 'show', VPN_IFACE, 'transfer' ]),
				ex(WG, [ 'show', VPN_IFACE, 'endpoints' ])
			]).then(function(o) {
				var hs = o[0].trim().split(/\s+/), tr = o[1].trim().split(/\s+/), ep = o[2].trim().split(/\s+/);
				var ts = parseInt(hs[1], 10) || 0;
				var age = ts ? Math.floor(Date.now() / 1000) - ts : null;
				/* Demo WireGuard Tunnel rows, in order: Interface / Endpoint /
				   Tunnel IP / Transfer / Last handshake. (The old Status and
				   Received/Sent rows are gone; Transfer replaces them.) */
				els.wgIface.textContent = VPN_IFACE;
				els.wgEp.textContent = ep[1] || '-';
				els.wgTun.textContent = vpnAddr ? vpnAddr + '/32' : '-';
				els.wgTr.textContent = (tr[1] ? '↓ ' + fmtBytes(tr[1]) : '↓ -') + ' · ' + (tr[2] ? '↑ ' + fmtBytes(tr[2]) : '↑ -');
				els.wgHs.textContent = fmtHs(age);
				/* Demo "VPN · WireGuard" stat card sub: tunnel + handshake. */
				els.vpnstatSub.textContent = 'Tunnel ' + (vpnAddr ? vpnAddr + '/32' : '—') + ' · handshake ' + fmtHs(age);
			});
		}

		function system() {
			/* Demo System panel: the four meters + Uptime + System time only.
			   (Model/Firmware/Kernel/Load rows from the old view are NOT in
			   the demo and were removed; System time stays, with fmtTime12.) */
			return Promise.all([ safe(callInfo()), rd('/sys/class/thermal/thermal_zone0/temp'), rd('/proc/stat') ]).then(function(r) {
				var i = r[0] || {};
				if (i.memory && i.memory.total) els.sysSub.textContent = 'Radxa Cubie A5E (A527) · ' + Math.max(1, Math.round(i.memory.total / 1073741824)) + ' GB RAM';
				if (i.uptime != null) els.uptime.textContent = fmtUptime(i.uptime);
				if (i.localtime) els.time.textContent = fmtTime12(i.localtime);
				if (i.memory && i.memory.total) {
					var m = i.memory;
					var avail = (m.available != null) ? m.available : (m.free + (m.buffered || 0) + (m.cached || 0));
					var used = m.total - avail;
					setMeter('mem', used / m.total * 100, fmtBytes(used) + ' / ' + fmtBytes(m.total) + '  (' + Math.round(used / m.total * 100) + '%)');
				}
				var t = parseInt(r[1], 10);
				if (!isNaN(t)) { t = t / 1000; setMeter('cpuTemp', t, t.toFixed(0) + ' °C'); }
				/* CPU usage: ONE current % from the /proc/stat delta (demo v15) */
				var cpu = (r[2].split('\n')[0] || '').trim().split(/\s+/).slice(1).map(Number);
				if (cpu.length >= 4) {
					var idle = cpu[3] + (cpu[4] || 0), total = cpu.reduce(function(a, v) { return a + v; }, 0);
					if (lastCpu && total > lastCpu.total) {
						var pct = 100 * (1 - (idle - lastCpu.idle) / (total - lastCpu.total));
						setMeter('cpuUse', pct, pct.toFixed(0) + '%');
					}
					lastCpu = { idle: idle, total: total };
				}
			});
		}

		/* Round 3: the old internet() ping check only fed the removed
		   "Internet" stat card; the demo's "WAN · PPPoE" card takes its
		   Connected state from the ubus interface dump in fast(). */

		function disks() {
			/* Feeds ONLY the Rootfs meter in the System panel (demo style).
			   There is no Disk panel/section in the demo, so nothing else
			   is rendered from df output. */
			return ex('/bin/df', [ '-k' ]).then(function(out) {
				out.split('\n').slice(1).forEach(function(line) {
					var f = line.trim().split(/\s+/);
					if (f.length < 6) return;
					if (f[0].indexOf('/dev/') !== 0 || f[5] !== '/') return;
					var size = f[1] * 1024, used = f[2] * 1024;
					var rpct = size ? used / size * 100 : 0;
					setMeter('rootfs', rpct, fmtBytes(used) + ' / ' + fmtBytes(size) + '  (' + Math.round(rpct) + '%)');
				});
			});
		}

		function tick() {
			n++;
			var jobs = [ fast() ];
			if (n % 3 === 1) jobs.push(devices(), wireguard(), system());
			if (n % 5 === 1) jobs.push(disks(), loadUsage());
			return Promise.all(jobs).catch(function(e) { console.error('dashboard:', e); });
		}

		window.addEventListener('resize', draw);
		poll.add(tick, 2);
		tick();
		return root;
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
