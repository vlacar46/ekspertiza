#!/usr/bin/env python3
"""Minimal mDNS probe used for Phase 1 evidence (standard library only).

Usage: python mdns_probe.py <local-interface-ip> [mdns-port]
Sends a PTR query for _ekspertiza-cam._tcp.local over IPv4 multicast on the
selected interface and prints a short summary of the first response.
"""
import socket
import struct
import sys


def encode_name(name: str) -> bytes:
    out = b""
    for label in name.split("."):
        out += bytes([len(label)]) + label.encode("ascii")
    return out + b"\x00"


def main() -> int:
    interface = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 5353
    query = struct.pack("!HHHHHH", 0x4321, 0, 1, 0, 0, 0) + encode_name("_ekspertiza-cam._tcp.local") + struct.pack("!HH", 12, 1)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(3)
    s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(interface))
    s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, struct.pack("b", 1))
    s.sendto(query, ("224.0.0.251", port))
    try:
        data, addr = s.recvfrom(4096)
    except Exception as exc:
        print(f"FAIL: no mDNS response ({exc})")
        return 1
    answers = struct.unpack("!H", data[6:8])[0]
    text = data.replace(b"\x00", b" ")
    print(f"response_bytes={len(data)} from={addr[0]}:{addr[1]} answers={answers} rcode={data[3] & 0xF}")
    print("contains_ekspertiza_service=" + str(b"_ekspertiza-cam" in data).lower())
    print("contains_txt_id=" + str(b"id=" in data).lower())
    print("contains_txt_proto_v1=" + str(b"v=1" in data).lower())
    return 0 if answers > 0 and b"_ekspertiza-cam" in data else 1


if __name__ == "__main__":
    raise SystemExit(main())
