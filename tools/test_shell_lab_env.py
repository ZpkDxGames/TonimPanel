"""Synthetic regression for the legacy verify_shell.py subprocess boundary."""
import ast
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from shell_lab_env import disposable_shell_env


class ShellLabEnvironmentTest(unittest.TestCase):
    def test_hostile_inherited_configuration_never_reaches_daemon(self):
        expected_panel_keys = {
            "PANEL_DATA_DIR", "PANEL_INSTANCES_DIR", "PANEL_LISTEN_ADDR", "PANEL_PUBLIC_ORIGIN"
        }
        inherited = {
            "PANEL_DATA_DIR": "/synthetic-live/state",
            "PANEL_INSTANCES_DIR": "/synthetic-live/instances",
            "PANEL_JAVA_PATH": "/synthetic-live/java",
            "PANEL_PLUGIN_ADVISOR_CONFIG": "/synthetic-live/policy.json",
            "PANEL_GOOGLE_CLIENT_SECRET": "synthetic-secret",
            "PANEL_BEDROCK_DIR": "/synthetic-live/bedrock",
            "PANEL_ADAPTER_PORT": "9999",
            "PANEL_PUBLIC_ORIGIN": "https://synthetic.invalid",
            "PANEL_LISTEN_ADDR": "0.0.0.0:1234",
            "PANEL_FUTURE_FLAG": "must-not-inherit",
            "HOME": "/synthetic-live/home",
            "TMPDIR": "/synthetic-live/temp",
            "HTTP_PROXY": "http://synthetic.invalid",
            "GOMAXPROCS": "99",
            "PATH": "/usr/bin:/bin",
        }
        with patch.dict(os.environ, inherited, clear=True), tempfile.TemporaryDirectory(dir="/tmp") as temp:
            lab = Path(temp)
            env = disposable_shell_env(lab, 19332, "https://127.0.0.1:19333")
            self.assertEqual({k for k in env if k.startswith("PANEL_")}, expected_panel_keys)
            self.assertEqual(env["PANEL_DATA_DIR"], str(lab / "state"))
            self.assertEqual(env["PANEL_INSTANCES_DIR"], str(lab / "instances"))
            self.assertEqual((lab / "instances").stat().st_mode & 0o777, 0o700)
            self.assertEqual(env["PANEL_LISTEN_ADDR"], "127.0.0.1:19332")
            self.assertEqual(env["PANEL_PUBLIC_ORIGIN"], "https://127.0.0.1:19333")
            self.assertEqual(env["HOME"], str(lab))
            self.assertEqual(env["TMPDIR"], str(lab))
            self.assertEqual(env["GOMAXPROCS"], "2")
            self.assertNotIn("HTTP_PROXY", env)
            self.assertEqual(env["PATH"], inherited["PATH"])
            self.assertNotIn("synthetic-live", repr(env))
            self.assertNotIn("synthetic-secret", repr(env))

    def test_explicit_java_path_only_in_instance_mode(self):
        with tempfile.TemporaryDirectory() as temp:
            lab = Path(temp).resolve()
            java = lab / "java-fixture"
            java.touch()
            env = disposable_shell_env(lab, 19332, "https://127.0.0.1:19333", java=java)
            self.assertEqual(env["PANEL_JAVA_PATH"], str(java))

    def test_legacy_harness_uses_helper_for_both_daemon_calls(self):
        module = ast.parse(Path(__file__).with_name("verify_shell.py").read_text())
        assign = [n for n in ast.walk(module) if isinstance(n, ast.Assign)
                  and any(isinstance(t, ast.Name) and t.id == "env" for t in n.targets)]
        self.assertEqual(len(assign), 1)
        self.assertEqual(assign[0].value.func.id, "disposable_shell_env")
        for name in ("spawn", "Popen"):
            matched = [n for n in ast.walk(module) if isinstance(n, ast.Call)
                       and isinstance(n.func, ast.Attribute) and n.func.attr == name]
            self.assertEqual(len(matched), 1)
            self.assertTrue(any(k.arg == "env" and isinstance(k.value, ast.Name)
                                and k.value.id == "env" for k in matched[0].keywords))


if __name__ == "__main__":
    unittest.main()
