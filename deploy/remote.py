"""远程服务器助手：基于 paramiko 的 SSH/SFTP 封装，用于部署与运维。

本机出站若只允许 HTTP 代理（常见于办公/沙箱网络），会自动通过 https_proxy
建立 CONNECT 隧道再跑 SSH。

用法示例：
    python deploy/remote.py "uname -a"
    python deploy/remote.py --sudo "docker ps -a"
"""
import os
import socket
import sys

import paramiko

HOST = os.environ.get("QB_HOST", "")
USER = os.environ.get("QB_USER", "root")
PASSWORD = os.environ.get("QB_PASS", "")
PORT = int(os.environ.get("QB_PORT", "22"))


def _tunnel():
    """经 HTTP 代理 CONNECT 到目标，返回已建立的 socket；无代理时返回 None。"""
    proxy = os.environ.get("https_proxy") or os.environ.get("HTTPS_PROXY") or ""
    if not proxy:
        return None
    p = proxy.split("//")[-1]
    host, _, port = p.partition(":")
    s = socket.create_connection((host, int(port or "80")), timeout=20)
    s.sendall(f"CONNECT {HOST}:{PORT} HTTP/1.1\r\nHost: {HOST}:{PORT}\r\n\r\n".encode())
    s.settimeout(30)
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = s.recv(4096)
        if not chunk:
            break
        buf += chunk
    if b"200" not in buf.split(b"\r\n")[0]:
        raise RuntimeError("代理隧道建立失败：" + buf[:120].decode("utf-8", "ignore"))
    return s


def connect():
    cli = paramiko.SSHClient()
    cli.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    sock = _tunnel()
    cli.connect(HOST, port=PORT, username=USER, password=PASSWORD, timeout=60,
                look_for_keys=False, allow_agent=False, sock=sock,
                auth_timeout=60, banner_timeout=60)
    return cli


def run(cmd, timeout=600, quiet=False):
    cli = connect()
    try:
        _, out, err = cli.exec_command(cmd, timeout=timeout)
        code = out.channel.recv_exit_status()
        so = out.read().decode("utf-8", "ignore")
        se = err.read().decode("utf-8", "ignore")
        if not quiet:
            print(f"$ {cmd}\n--- exit {code} ---")
            if so.strip():
                print(so.rstrip())
            if se.strip():
                print("[stderr]", se.rstrip())
        return code, so, se
    finally:
        cli.close()


def sftp():
    cli = connect()
    return cli, cli.open_sftp()


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--sudo"]
    run(" ".join(args) if args else "echo ok")
