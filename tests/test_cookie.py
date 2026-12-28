import asyncio
import json
import logging
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx


def decorator(*args, **kwargs):
    return lambda func: func


modules = {name: MagicMock() for name in (
    "astrbot", "astrbot.api", "astrbot.api.event", "astrbot.api.star",
    "astrbot.api.web", "astrbot.api.message_components",
)}
modules["astrbot.api.star"].Star = object
modules["astrbot.api.star"].register = decorator
modules["astrbot.api.event"].filter.command = decorator
modules["astrbot.api.event"].filter.permission_type = decorator
modules["astrbot.api.web"].json_response = lambda value: value
with patch.dict(sys.modules, modules):
    import main


class CookieTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        m = self.m = main.WeiboMonitor.__new__(main.WeiboMonitor)
        m.data_file = Path(tmp.name) / "monitor_data.json"
        m.plugin_logger = logging.getLogger("test")
        m._cookie_lock = asyncio.Lock()
        m._request_semaphore = asyncio.Semaphore(1)
        m._rate_limit_lock = asyncio.Lock()
        m._rate_limit_until = {}
        m._requests_since_rest = 0
        m.config = type("Config", (dict,), {})()
        m.config.save_config_async = AsyncMock(return_value=True)
        self.original = "SUBP=p; SUB=original; _T_WM=old"
        m._set_config("weibo_cookie", self.original)
        m._data = {"_backup_weibo_cookie": self.original}
        self.requests = []
        self.logins = [True]
        self.cookies = ["_T_WM=new; Path=/", "SUB=other; Path=/",
                        "XSRF-TOKEN=abc==; Path=/", "SCF=gone; Max-Age=0"]
        m.client = httpx.AsyncClient(transport=httpx.MockTransport(self.respond),
                                     cookies=main._StatelessCookieJar())
        self.addAsyncCleanup(m.client.aclose)

    def respond(self, request):
        self.requests.append(request.headers.get("cookie"))
        if request.url.path == "/":
            return httpx.Response(200, headers=[("set-cookie", v) for v in self.cookies])
        return httpx.Response(200, json={"data": {"login": self.logins.pop(0)}})

    async def test_refresh(self):
        result = await self.m._check_cookie_health()
        updated = "SUBP=p; SUB=original; _T_WM=new; XSRF-TOKEN=abc=="
        self.assertTrue(result["verified"])
        self.assertEqual(self.requests, ["SUB=original", updated])
        self.assertFalse(self.m.client.cookies)
        self.assertEqual(self.m._get_cookie_value(), updated)
        disk = json.loads(self.m.data_file.read_text(encoding="utf8"))
        self.assertEqual(disk["_backup_weibo_cookie"], updated)
        self.assertEqual(disk["_cookie_fingerprint"], self.m._cookie_fingerprint(updated))
        self.m.config.save_config_async.assert_awaited_once()

    async def test_invalid_refresh(self):
        self.logins = [False, True]
        self.assertTrue((await self.m._check_cookie_health())["verified"])
        self.assertEqual(self.requests[-1], self.original)
        self.m.config.save_config_async.assert_not_awaited()

    async def test_no_update(self):
        self.cookies = ["SUB=other", "_T_WM=gone; Max-Age=0"]
        await self.m._check_cookie_health()
        self.assertEqual(self.requests, ["SUB=original", self.original])
        self.m.config.save_config_async.assert_not_awaited()

    async def test_save_failure(self):
        self.m.config.save_config_async.return_value = False
        self.assertFalse(await self.m._commit_cookie("SUB=b", self.original))
        self.assertEqual(self.m._get_cookie_value(), self.original)
        self.assertEqual(self.m._data["_backup_weibo_cookie"], self.original)

    async def test_stale_refresh(self):
        self.assertTrue(await self.m._commit_cookie("SUB=b", self.original))
        self.assertFalse(await self.m._commit_cookie("SUB=c", self.original))
        self.assertEqual(self.m._get_cookie_value(), "SUB=b")

    async def test_command_rejects_invalid(self):
        self.logins = [False]
        event = MagicMock(message_str="/weibo_cookie SUB=invalid")
        replies = [reply async for reply in self.m.weibo_cookie(event)]
        self.assertEqual(len(replies), 2)
        self.assertEqual(self.m._get_cookie_value(), self.original)
        self.m.config.save_config_async.assert_not_awaited()

    async def test_preview(self):
        main.request.json = AsyncMock(return_value={"action": "parse", "cookie": "SUB=secretvalue"})
        self.m._get_runtime_status_for_page = lambda: {}
        result = await self.m.save_cookie_settings()
        self.assertNotIn("secretvalue", json.dumps(result))
        self.assertFalse(result["saved"])
        self.m.config.save_config_async.assert_not_awaited()

    async def test_restart(self):
        await self.m._check_cookie_health()
        updated = self.m._get_cookie_value()
        self.m._data = json.loads(self.m.data_file.read_text(encoding="utf8"))
        self.m._set_config("weibo_cookie", "")
        self.m._restore_cookie_state()
        self.assertEqual(self.m._get_cookie_value(), updated)
        self.assertEqual(self.m.cookie_health_status, "valid")
        self.m._set_config("weibo_cookie", "SUB=other")
        self.m._restore_cookie_state()
        self.assertEqual(self.m.cookie_health_status, "unknown")
        self.m._set_config("weibo_cookie", "")
        with self.assertLogs("test", level="WARNING"):
            self.m._restore_cookie_state()
        self.assertEqual(self.m.cookie_health_status, "unconfigured")

    async def test_disabled(self):
        self.m._set_config("enable_cookie_warmup", False)
        await self.m._check_cookie_health()
        self.assertEqual(self.requests, [self.original])

    async def test_network_error(self):
        self.m._request_get = AsyncMock(side_effect=httpx.ReadTimeout("secretvalue"))
        result = await self.m._check_cookie_health()
        self.assertEqual(result["status"], "error")
        self.assertNotIn("secretvalue", result["message"])
        self.assertEqual(self.m._get_cookie_value(), self.original)
        self.m.config.save_config_async.assert_not_awaited()

    async def test_stale_health_result(self):
        async def verify(cookie):
            await self.m._commit_cookie("SUB=replaced", self.original)
            return {"status": "invalid", "verified": False}

        self.m._verify_cookie_string = verify
        result = await self.m._check_cookie_health()
        self.assertEqual(result["status"], "error")
        self.assertEqual(self.m.cookie_health_status, "valid")
        self.assertEqual(self.m._data["_backup_weibo_cookie"], "SUB=replaced")
