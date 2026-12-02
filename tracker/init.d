#!/bin/sh /etc/rc.common
START=95
USE_PROCD=1

start_service() {
	procd_open_instance
	procd_set_param command /usr/bin/kwrt-tracker
	procd_set_param respawn
	procd_close_instance
}

# No stop_service: procd stops kwrt-tracker itself.
# (The old version ran `killall logread`, which killed every other
#  logread user on the router - removed in this port.)
