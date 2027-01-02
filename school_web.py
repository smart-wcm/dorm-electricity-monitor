"""Manage an isolated WebView2 window. Only room and result cross the pipes."""
import math
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading


class LoginRequired(Exception):
    pass


class WebQueryError(Exception):
    pass


class SchoolSession:
    def __init__(self):
        self.process = None
        self.room = None

    def _open(self, room):
        frozen = getattr(sys, "frozen", False)
        home = Path(sys.executable if frozen else __file__).resolve().parent
        base = Path(sys._MEIPASS) if frozen else home / "build"
        helper = base / "school-window" / "SchoolWindow.exe"
        if not helper.is_file():
            raise WebQueryError("缺少 SchoolWindow.exe，请解压完整文件夹或运行 python build_webview.py")
        temp = home / ".school-webview" / "Temp"
        temp.mkdir(parents=True, exist_ok=True)
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("SMTP_", "XJTU_"))}
        env.update(TEMP=str(temp), TMP=str(temp))
        self.process = subprocess.Popen(
            [str(helper), room], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="ascii", errors="replace",
            env=env, cwd=home, creationflags=subprocess.CREATE_NO_WINDOW)
        self.room = room

    def close(self):
        proc, self.process = self.process, None
        if proc is None:
            return
        try:
            if proc.poll() is None:
                proc.stdin.write("quit\n")
                proc.stdin.flush()
        except OSError:
            pass
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        finally:
            proc.stdin.close()
            proc.stdout.close()

    def query(self, room, interactive=False):
        if not room.isascii() or not room.isdigit() or int(room) <= 0:
            raise WebQueryError("请核对房间号")
        try:
            if self.room != room or self.process is None or self.process.poll() is not None:
                self.close()
                if not interactive:
                    raise LoginRequired("请在托盘选择「登录学校账号」")
                self._open(room)
            proc = self.process
            proc.stdin.write("login\n" if interactive else "query\n")
            proc.stdin.flush()
            reply = queue.Queue(maxsize=1)
            threading.Thread(target=lambda: reply.put(proc.stdout.readline().strip()), daemon=True).start()
            result = reply.get(timeout=325 if interactive else 65)
            if result.startswith("ok "):
                balance = float(result[3:])
                if math.isfinite(balance):
                    return balance
            if result in ("expired", "closed", "timeout", ""):
                raise LoginRequired("需重新认证，请在托盘选择「登录学校账号」")
            if result == "startup":
                raise WebQueryError("无法启动 WebView2，请确认已安装运行时且程序目录可写")
            raise WebQueryError("学校页面未返回有效余额，请检查校园网和房间号")
        except (WebQueryError, LoginRequired):
            raise
        except Exception:
            self.close()
            raise WebQueryError("桌面登录窗口无响应，请重新登录") from None


session = SchoolSession()
