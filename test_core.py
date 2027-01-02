#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""核心纯函数单元测试：_load_dotenv / compute / detect_anomaly / save_history。

运行：
    .venv/Scripts/python.exe test_core.py
"""
import json
import os
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch, Mock

import dorm_elec_auto as m


class TestLoadDotenv(unittest.TestCase):
    """测试 .env 文件解析逻辑。"""

    def test_basic_kv(self):
        d = m._load_dotenv(self._make_env("KEY=val\nFOO=bar"))
        self.assertEqual(d["KEY"], "val")
        self.assertEqual(d["FOO"], "bar")

    def test_double_quoted_value(self):
        d = m._load_dotenv(self._make_env("KEY=\"hello world\""))
        self.assertEqual(d["KEY"], "hello world")

    def test_single_quoted_value(self):
        d = m._load_dotenv(self._make_env("KEY='hello world'"))
        self.assertEqual(d["KEY"], "hello world")

    def test_value_with_equals(self):
        """值中包含 = 号应正确解析（split("=", 1) 的正确行为）。"""
        d = m._load_dotenv(self._make_env("URL=https://example.com?a=1&b=2"))
        self.assertEqual(d["URL"], "https://example.com?a=1&b=2")

    def test_value_with_inner_quotes(self):
        """值包含引号字符但首尾不是配对引号，应保留原样。"""
        d = m._load_dotenv(self._make_env("KEY=val\"ue"))
        self.assertEqual(d["KEY"], "val\"ue")

    def test_empty_and_comments(self):
        d = m._load_dotenv(self._make_env("\n# comment\n\nA=1\n"))
        self.assertEqual(d, {"A": "1"})

    def test_missing_file(self):
        d = m._load_dotenv("/nonexistent/path/.env")
        self.assertEqual(d, {})

    def _make_env(self, content):
        fd, path = tempfile.mkstemp(suffix=".env")
        self.addCleanup(os.remove, path)
        os.write(fd, content.encode("utf-8"))
        os.close(fd)
        return path


@patch.object(m, "ROOM_ID", "123")
@patch.object(m, "CID", "private-test-value")
@patch.object(m.requests, "get")
class TestBalanceQuery(unittest.TestCase):
    def test_reuses_config(self, get):
        get.return_value.status_code = 200
        get.return_value.json.return_value = {"code": 0, "data": "12.34"}
        for _ in range(2):
            self.assertEqual(m.fetch_balance(), 12.34)
        self.assertEqual(get.call_count, 2)
        for call in get.call_args_list:
            self.assertEqual(call.kwargs["params"], {"roomId": "123", "cid": m.CID})
            self.assertFalse(call.kwargs["allow_redirects"])
            self.assertNotIn(m.CID, call.args[0])

    def test_missing_cid(self, get):
        with patch.object(m, "CID", ""), self.assertRaisesRegex(m.AuthExpired, "XJTU_CID"):
            m.fetch_balance()
        get.assert_not_called()

    def test_rejected(self, get):
        get.return_value.status_code = 200
        get.return_value.json.return_value = {"code": 500002, "data": None}
        with self.assertRaisesRegex(m.AuthExpired, "500002.*XJTU_CID"):
            m.fetch_balance()
        get.assert_called_once()

    @patch.object(m, "WEB_LOGIN", False)
    def test_rejection_notice(self, get):
        get.return_value.status_code = 200
        for last, code in [(None, 500002), (1700000000, "500002")]:
            get.return_value.json.return_value = {"code": code, "msg": m.CID}
            with self.subTest(last=last), patch.object(m, "load_history", return_value={
                "history": [], "last_success": last
            }), patch.object(m, "push_email_text") as mail, patch.object(
                m, "_update_status"
            ) as status, patch.object(m, "save_history") as save, self.assertLogs(m.log) as logs:
                self.assertFalse(m._run_once())
                save.assert_not_called()
                mail.assert_called_once()
                subject, body = mail.call_args.args
                self.assertIn("500002", subject)
                self.assertIn(m._fmt_ts(last) if last else "暂无成功记录", body)
                self.assertIn("程序同目录的 .env", body)
                error = status.call_args.kwargs["last_error"]
                self.assertIn("XJTU_CID", error[:35])
                self.assertNotIn(m.CID, subject + body + error + str(logs.output))

    def test_network_error_hides_cid(self, get):
        get.side_effect = m.requests.ConnectionError("url?cid=" + m.CID)
        with self.assertLogs(m.log, "WARNING") as logs, self.assertRaises(RuntimeError) as err:
            m.fetch_balance(retries=1)
        self.assertNotIn(m.CID, str(err.exception) + str(logs.output))


@patch.object(m, "ROOM_ID", "123")
class TestSchoolWeb(unittest.TestCase):
    def active_session(self, replies):
        session = m.school_web.SchoolSession()
        session.room = "123"
        session.process = Mock()
        session.process.poll.return_value = None
        session.process.stdout.readline.side_effect = replies
        return session

    def test_fresh_page_each_time(self):
        session = self.active_session(["ok 10", "ok 9"])
        with patch.object(m.school_web, "session", session), patch.object(
            m, "WEB_LOGIN", True
        ), patch.object(m, "fetch_balance") as direct:
            self.assertEqual(m.query_balance(), 10)
            self.assertEqual(m.query_balance(), 9)
            direct.assert_not_called()
            self.assertEqual(session.process.stdin.write.call_count, 2)
            session.process.stdin.write.assert_called_with("query\n")

    def test_invalid_web_response(self):
        for reply in ("ok nan", "ok inf", "ok null", "error", "network"):
            session = self.active_session([reply])
            with self.subTest(reply=reply), self.assertRaises(m.school_web.WebQueryError):
                session.query("123")

    def test_lost_webview_login(self):
        session = self.active_session(["expired"])
        with self.assertRaises(m.school_web.LoginRequired):
            session.query("123")

    def test_login_only_on_request(self):
        session = self.active_session(["ok 0"])
        self.assertEqual(session.query("123", interactive=True), 0)
        session.process.stdin.write.assert_called_once_with("login\n")
        with self.assertRaises(m.school_web.LoginRequired):
            session.query("124")

    def test_expired_login_does_not_write_history(self):
        with patch.object(m, "WEB_LOGIN", True), patch.object(
            m.school_web, "session", m.school_web.SchoolSession()
        ), patch.object(m, "load_history", return_value={"history": []}), patch.object(
            m, "save_history"
        ) as save, patch.object(m, "push_email_text") as mail, self.assertLogs(m.log):
            self.assertFalse(m._run_once())
            save.assert_not_called()
            self.assertIn("登录学校账号", mail.call_args.args[1])

    def test_no_browser_error_details_in_alerts(self):
        session = m.school_web.SchoolSession()
        with patch.object(session, "_open", side_effect=RuntimeError("sensitive-url")), self.assertRaises(
            m.school_web.WebQueryError
        ) as exc:
            session.query("123", interactive=True)
        self.assertNotIn("sensitive-url", str(exc.exception))

    def test_tray_sign_in_switches_to_browser(self):
        with patch.object(m, "WEB_LOGIN", False), patch.object(
            m.school_web.session, "query", return_value=12.34
        ) as query:
            m._login_requested.set()
            self.assertEqual(m.query_balance(), 12.34)
            self.assertTrue(m.WEB_LOGIN)
            query.assert_called_once_with(m.ROOM_ID, interactive=True)
            self.assertFalse(m._login_requested.is_set())


class TestCompute(unittest.TestCase):
    def test_usage_counted(self):
        # 用较细的时间间隔，避免「按段结束时间判定近24h」的边界把前一天的段也计入
        now = int(time.time())
        hist = [{"t": now - 3 * 86400, "b": 10.0},   # 3 天前
                {"t": now - 2 * 86400, "b": 8.0},    # 2 天前（耗 2，结束点不在近24h）
                {"t": now - 6 * 3600, "b": 5.0},     # 6h 前（耗 3，在近24h）
                {"t": now, "b": 3.0}]                # 现在（耗 2，在近24h）
        _, last24, avg = m.compute(hist, 3.0)
        self.assertAlmostEqual(last24, 5.0, places=2)   # 近24h 总共用了 3+2 = 5
        self.assertGreater(avg, 0)

    def test_recharge_excluded(self):
        # 余额只增不减（纯充值），不应计入用电
        now = int(time.time())
        hist = [{"t": now - 2 * 86400, "b": 10.0},
                {"t": now - 86400, "b": 20.0},
                {"t": now, "b": 30.0}]
        _, last24, avg = m.compute(hist, 30.0)
        self.assertEqual(last24, 0.0)
        self.assertEqual(avg, 0.0)


class TestDetectAnomaly(unittest.TestCase):
    def test_insufficient_samples(self):
        hist = [{"t": int(time.time()), "b": 10.0}]
        self.assertEqual(m.detect_anomaly(hist), (False, {}))

    def test_normal_no_spike(self):
        now = int(time.time())
        hist = []
        bal = 100.0
        for i in range(1, 30):
            hist.append({"t": now - (30 - i) * 3600, "b": bal})
            bal -= 0.1   # 正常缓慢耗电
        self.assertFalse(m.detect_anomaly(hist)[0])

    def test_spike_triggers(self):
        now = int(time.time())
        hist = []
        bal = 100.0
        for i in range(1, 40):
            hist.append({"t": now - (40 - i) * 3600, "b": bal})
            bal -= 0.1   # 正常缓慢耗电
        hist.append({"t": now + 3600, "b": bal - 5.0})   # 再往后 1h 突增 5 元
        is_anom, info = m.detect_anomaly(hist)
        self.assertTrue(is_anom)
        self.assertIn("last_usage", info)

    def test_old_data_excluded_from_baseline(self):
        """旧数据（>30天）不应参与基线计算，避免假期零耗电污染基线。"""
        now = int(time.time())
        hist = []
        # 40 天前~31 天前：几乎不耗电（模拟假期）
        bal = 100.0
        for i in range(10):
            t = now - (40 - i) * 86400
            hist.append({"t": t, "b": bal})
            bal -= 0.001  # 几乎不耗电
        # 近 30 天内：正常缓慢耗电
        for i in range(20):
            t = now - (30 - i) * 3600
            hist.append({"t": t, "b": bal})
            bal -= 0.1  # 正常耗电
        # 最后一段：正常范围内，不应因旧数据的零基线而被误报
        hist.append({"t": now, "b": bal - 0.15})
        is_anom, _ = m.detect_anomaly(hist)
        self.assertFalse(is_anom, "正常用电不应因旧数据（假期零耗电）污染基线而被误判为异常")


class TestSaveHistory(unittest.TestCase):
    def test_atomic_roundtrip(self):
        d = tempfile.mkdtemp()
        orig_store = m.STORE
        try:
            m.STORE = os.path.join(d, "dorm_balance.json")
            payload = {"history": [{"t": 1, "b": 9.9}], "marker": "atomic-ok"}
            m.save_history(payload)
            # 文件应完整可解析，且内容与写入一致（无半截 JSON）
            with open(m.STORE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            self.assertEqual(loaded["marker"], "atomic-ok")
            self.assertEqual(loaded["history"][0]["b"], 9.9)
        finally:
            m.STORE = orig_store
            for fn in os.listdir(d):
                os.remove(os.path.join(d, fn))
            os.rmdir(d)


class TestBridgeMode(unittest.TestCase):
    def test_get_bridge_token_generates_and_reuses(self):
        with tempfile.TemporaryDirectory() as d:
            tok_file = os.path.join(d, ".bridge_token")
            with patch.object(m, "APP_DIR", d), patch.object(m, "BRIDGE_TOKEN_FILE", tok_file), patch.object(m, "BRIDGE_TOKEN", ""):
                t1 = m.get_bridge_token()
                t2 = m.get_bridge_token()
                self.assertEqual(t1, t2)
                self.assertEqual(len(t1), 32)
                self.assertTrue(os.path.exists(tok_file))
            with patch.object(m, "BRIDGE_TOKEN", "custom-secret-token"):
                self.assertEqual(m.get_bridge_token(), "custom-secret-token")

    def test_config_allows_bridge_mode_without_cid_or_web_login(self):
        with patch.object(m, "ROOM_ID", "123"), patch.object(m, "CID", ""), \
             patch.object(m, "WEB_LOGIN", False), patch.object(m, "BRIDGE_MODE", True), \
             patch.object(m, "RECIPIENT", "a@b.com"), patch.object(m, "SMTP_HOST", "smtp.example.com"), \
             patch.object(m, "SMTP_USER", "u@example.com"), patch.object(m, "SMTP_PASS", "pwd"):
            self.assertTrue(m._config_complete())
            m.validate_config()

    def test_http_health_and_balance_endpoints(self):
        with tempfile.TemporaryDirectory() as d:
            store = os.path.join(d, "dorm_balance.json")
            deploy = os.path.join(d, "deploy")
            chart = os.path.join(deploy, "chart.png")
            report = os.path.join(deploy, "index.html")
            tok = "a" * 32
            with patch.object(m, "BRIDGE_TOKEN", tok), patch.object(m, "BRIDGE_MODE", True), \
                 patch.object(m, "ROOM_ID", "1234"), patch.object(m, "STORE", store), \
                 patch.object(m, "DEPLOY_DIR", deploy), patch.object(m, "CHART_PNG", chart), \
                 patch.object(m, "REPORT_HTML", report), patch.object(m, "THRESHOLD", 10.0), \
                 patch.object(m, "push_email_text") as mail:
                httpd = ThreadingHTTPServer(("127.0.0.1", 0), m._LiveHandler)
                port = httpd.server_address[1]
                t = threading.Thread(target=httpd.serve_forever, daemon=True)
                t.start()
                try:
                    base = f"http://127.0.0.1:{port}"
                    no_proxy = {"http": None, "https": None}

                    # 401 unauthorized
                    r_unauth = m.requests.get(f"{base}/api/health", timeout=5, proxies=no_proxy)
                    self.assertEqual(r_unauth.status_code, 401)

                    # 200 health
                    r_ok = m.requests.get(f"{base}/api/health", headers={"X-Bridge-Token": tok}, timeout=5, proxies=no_proxy)
                    self.assertEqual(r_ok.status_code, 200)
                    self.assertEqual(r_ok.json()["mode"], "bridge")
                    self.assertEqual(r_ok.json()["roomId"], "1234")

                    # 400 room mismatch
                    r_room = m.requests.post(
                        f"{base}/api/balance",
                        headers={"X-Bridge-Token": tok},
                        json={"balance": 25.5, "roomId": "9999"},
                        timeout=5, proxies=no_proxy,
                    )
                    self.assertEqual(r_room.status_code, 400)
                    self.assertEqual(r_room.json()["error"], "room_mismatch")

                    # 400 invalid balance
                    for bad in (None, True, "abc", float("nan") if False else 9999999):
                        r_bad = m.requests.post(
                            f"{base}/api/balance",
                            headers={"X-Bridge-Token": tok},
                            json={"balance": bad, "roomId": "1234"},
                            timeout=5, proxies=no_proxy,
                        )
                        self.assertEqual(r_bad.status_code, 400)

                    # 200 valid balance triggers full pipeline (and low-balance mail since 8.5 <= 10.0)
                    r_post = m.requests.post(
                        f"{base}/api/balance",
                        headers={"X-Bridge-Token": tok},
                        json={"balance": 8.5, "roomId": "1234", "source": "ext-test"},
                        timeout=10, proxies=no_proxy,
                    )
                    self.assertEqual(r_post.status_code, 200)
                    body = r_post.json()
                    self.assertTrue(body["ok"])
                    self.assertEqual(body["balance"], 8.5)
                    self.assertEqual(body["history_count"], 1)
                    self.assertTrue(os.path.exists(store))
                    self.assertTrue(os.path.exists(chart))
                    self.assertTrue(os.path.exists(report))
                    mail.assert_called_once()
                finally:
                    httpd.shutdown()
                    httpd.server_close()

    def test_bridge_stale_watchdog_sends_mail_once_per_day(self):
        now = int(time.time())
        stale_hist = {"history": [{"t": now - 30 * 3600, "b": 20.0}], "last_success": now - 30 * 3600}
        with tempfile.TemporaryDirectory() as d:
            store = os.path.join(d, "dorm_balance.json")
            with patch.object(m, "STORE", store), patch.object(m, "push_email_text") as mail:
                m.save_history(stale_hist)
                self.assertTrue(m._check_bridge_stale())
                mail.assert_called_once()
                self.assertIn("长时间未上报", mail.call_args.args[0])
                # Second call inside 24h should NOT send a second email
                self.assertTrue(m._check_bridge_stale())
                self.assertEqual(mail.call_count, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
