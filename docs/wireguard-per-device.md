# WireGuard for selected devices only (KWRT / OpenWrt)

Only the devices you list go through the VPN. Everyone else uses the normal internet.
If the tunnel drops, the listed devices lose internet (kill switch) instead of leaking your real IP.

Use SSH over **Ethernet**, because `network restart` can drop wifi.
Take the values from your VPN provider's `.conf` file. Never share your private key.

## 1. Interface, peer, routes, rules, firewall

Replace the UPPERCASE placeholders, then paste the whole block:

```sh
# Interface (the name "vpn" is what the dashboard expects)
uci set network.vpn=interface
uci set network.vpn.proto='wireguard'
uci set network.vpn.private_key='YOUR_PRIVATE_KEY'
uci add_list network.vpn.addresses='YOUR_TUNNEL_ADDRESS/32'
uci set network.vpn.mtu='1380'

# Peer (the section name "vpnpeer" is what the dashboard expects)
uci set network.vpnpeer=wireguard_vpn
uci set network.vpnpeer.public_key='SERVER_PUBLIC_KEY'
uci set network.vpnpeer.endpoint_host='SERVER_IP_OR_HOST'
uci set network.vpnpeer.endpoint_port='51820'
uci add_list network.vpnpeer.allowed_ips='0.0.0.0/0'
uci set network.vpnpeer.route_allowed_ips='0'
uci set network.vpnpeer.persistent_keepalive='25'

# Routing table 100: default via VPN, and block if the VPN is down
uci set network.vpnroute=route
uci set network.vpnroute.interface='vpn'
uci set network.vpnroute.target='0.0.0.0/0'
uci set network.vpnroute.table='100'

uci set network.vpnkill=route
uci set network.vpnkill.interface='lan'
uci set network.vpnkill.type='unreachable'
uci set network.vpnkill.target='0.0.0.0/0'
uci set network.vpnkill.table='100'
uci set network.vpnkill.metric='9999'

# Rule: traffic to the LAN stays local
uci set network.vpnrule_lan=rule
uci set network.vpnrule_lan.dest='192.168.10.0/24'
uci set network.vpnrule_lan.lookup='main'
uci set network.vpnrule_lan.priority='99'

# Firewall zone
uci set firewall.vpnzone=zone
uci set firewall.vpnzone.name='vpn'
uci add_list firewall.vpnzone.network='vpn'
uci set firewall.vpnzone.input='REJECT'
uci set firewall.vpnzone.output='ACCEPT'
uci set firewall.vpnzone.forward='REJECT'
uci set firewall.vpnzone.masq='1'
uci set firewall.vpnzone.mtu_fix='1'

uci set firewall.vpnfwd=forwarding
uci set firewall.vpnfwd.src='lan'
uci set firewall.vpnfwd.dest='vpn'

uci commit network
uci commit firewall
/etc/init.d/network restart
/etc/init.d/firewall restart
wg show        # "latest handshake" means the tunnel is up
```

Change `192.168.10.0/24` if your LAN uses a different subnet.

## 2. Add a device to the VPN

Give the device a static lease first (dashboard: **Lock IP**), then:

```sh
uci set network.vpndev_101=rule
uci set network.vpndev_101.src='192.168.10.101/32'
uci set network.vpndev_101.lookup='100'
uci set network.vpndev_101.priority='100'
uci commit network
/etc/init.d/network reload
```

Use a different section name (`vpndev_102`, ...) for each device.
Remove one with `uci delete network.vpndev_101; uci commit network; /etc/init.d/network reload`.
(The optional **vpn-panel** does this from a web page.)

## 3. Use the VPN's DNS for that device (optional)

```sh
uci add firewall redirect
uci set firewall.@redirect[-1].name='vpndev-dns'
uci set firewall.@redirect[-1].src='lan'
uci set firewall.@redirect[-1].src_ip='192.168.10.101'
uci set firewall.@redirect[-1].src_dport='53'
uci set firewall.@redirect[-1].proto='tcp udp'
uci set firewall.@redirect[-1].dest_ip='VPN_DNS_IP'
uci set firewall.@redirect[-1].dest_port='53'
uci set firewall.@redirect[-1].target='DNAT'
uci commit firewall
/etc/init.d/firewall restart

# so the dashboard can show the DNS in use
uci set network.vpnpeer.dns_info='VPN_DNS_1 VPN_DNS_2'
uci commit network
```

## Check it works

On the VPN device open https://ifconfig.me : you should see the VPN's IP. On any other device you should see your normal IP.
