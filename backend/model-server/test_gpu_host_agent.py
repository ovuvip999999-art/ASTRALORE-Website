import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

import httpx

from gpu_host_agent import (
    GpuHostAgent,
    GpuHostAgentConfig,
    GpuHostAgentError,
    parse_nvidia_smi_csv,
)

HOST = "gpu-host-test"
GPU = "GPU-abcdef12-1234-1234-1234-123456789abc"
RESERVATION = "55555555-5555-4555-8555-555555555555"
TOKEN = "gpu-agent-secret-value-with-more-than-32-characters"


class GpuHostAgentTests(unittest.TestCase):
    def config(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        return GpuHostAgentConfig(
            "https://worker.example", TOKEN,
            launch_lock_path=str(Path(directory.name) / "gpu-launch.lock"),
        )

    def test_nvidia_smi_parser_validates_stable_identity_and_memory(self):
        parsed = parse_nvidia_smi_csv(
            f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n"
        )
        self.assertEqual(parsed[0]["gpu_uuid"], GPU)
        self.assertEqual(parsed[0]["total_vram_mb"], 24576)
        self.assertEqual(parsed[0]["index"], 0)

    def test_nvidia_smi_parser_rejects_duplicate_or_invalid_devices(self):
        row = f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n"
        with self.assertRaises(GpuHostAgentError):
            parse_nvidia_smi_csv(row + row)
        with self.assertRaises(GpuHostAgentError):
            parse_nvidia_smi_csv("GPU-bad, Test GPU, 24576, 18000, 550.90, 0")

    def test_agent_reconciles_only_after_docker_confirms_container_stopped_then_publishes(self):
        api_calls = []
        def api_handler(request):
            api_calls.append((request.method, request.url.path, json.loads(request.content) if request.content else None))
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": []})
            if request.url.path.endswith("/reconcile/pending"):
                return httpx.Response(200, json={"reservations": [{
                    "reservation_id": RESERVATION, "gpu_uuid": GPU,
                    "job_id": "22222222-2222-4222-8222-222222222222",
                }]})
            if request.url.path.endswith("/reconcile/confirm"):
                return httpx.Response(200, json={"reservation_id": RESERVATION, "status": "confirmed_stopped"})
            return httpx.Response(200, json={"device_id": "66666666-6666-4666-8666-666666666666", "status": "recorded"})

        command_calls = []
        def command_runner(args, **kwargs):
            command_calls.append(args)
            if args[1:3] == ["ps", "-aq"]:
                return Mock(returncode=0, stdout="abcdef012345\n")
            if args[1] == "inspect":
                return Mock(returncode=0, stdout="false\n")
            return Mock(returncode=0, stdout=f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n")

        agent = GpuHostAgent(
            self.config(),
            transport=httpx.MockTransport(api_handler),
            run_command=command_runner,
        )
        result = agent.run_once()
        self.assertEqual(result, {"reconciled_reservations": 1, "published_devices": 1})
        self.assertEqual(len(command_calls), 3)
        # Include stopped containers too: reconciliation must inspect the
        # complete reservation-labelled container set, not only running ones.
        self.assertEqual(command_calls[0][1:4], ["ps", "-aq", "--all"])
        self.assertEqual(api_calls[0][1], "/internal/v1/gpu/reconcile/launch-intents/pending")
        self.assertEqual(api_calls[1][1], "/internal/v1/gpu/reconcile/pending")
        self.assertEqual(api_calls[2][1], "/internal/v1/gpu/reconcile/pending")
        self.assertEqual(api_calls[3][1], "/internal/v1/gpu/reconcile/confirm")
        self.assertEqual(api_calls[4][1], "/internal/v1/gpu/observe")
        self.assertEqual(api_calls[3][2]["reservation_id"], RESERVATION)
        self.assertEqual(api_calls[4][2]["gpu_uuid"], GPU)

    def test_expired_launch_intent_is_rechecked_under_shared_lock_before_revocation(self):
        nonce = "66666666-6666-4666-8666-666666666666"
        api_calls = []
        candidate = {
            "reservation_id": RESERVATION, "gpu_uuid": GPU,
            "job_id": "22222222-2222-4222-8222-222222222222",
            "launch_state": "launch_pending",
            "launch_intent_nonce": nonce,
            "launch_intent_expires_at": "2026-11-29T12:00:00Z",
            "lease_expired": False,
        }
        def api_handler(request):
            api_calls.append((request.method, request.url.path, json.loads(request.content) if request.content else None))
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": [candidate]})
            if request.url.path.endswith("/launch-intents/revoke"):
                return httpx.Response(200, json={"reservation_id": RESERVATION, "status": "revoked"})
            if request.url.path.endswith("/reconcile/pending"):
                return httpx.Response(200, json={"reservations": []})
            return httpx.Response(200, json={"device_id": "66666666-6666-4666-8666-666666666666", "status": "recorded"})

        command_calls = []
        def command_runner(args, **kwargs):
            command_calls.append(args)
            if args[1:3] == ["ps", "-aq"]:
                return Mock(returncode=0, stdout="abcdef012345\n")
            if args[1] == "inspect":
                return Mock(returncode=0, stdout="false\n")
            return Mock(returncode=0, stdout=f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n")

        agent = GpuHostAgent(self.config(), transport=httpx.MockTransport(api_handler), run_command=command_runner)
        result = agent.run_once()
        self.assertEqual(result["reconciled_reservations"], 1)
        self.assertEqual(api_calls[0][1], "/internal/v1/gpu/reconcile/launch-intents/pending")
        self.assertEqual(api_calls[1][1], "/internal/v1/gpu/reconcile/launch-intents/pending")
        self.assertEqual(api_calls[2][1], "/internal/v1/gpu/reconcile/launch-intents/revoke")
        self.assertEqual(api_calls[2][2]["launch_intent_nonce"], nonce)
        self.assertTrue(Path(agent.config.launch_lock_path).is_file())
        self.assertEqual(Path(agent.config.launch_lock_path).stat().st_mode & 0o777, 0o600)

    def test_revoked_expired_launch_intent_also_confirms_quarantine_clearance(self):
        nonce = "66666666-6666-4666-8666-666666666666"
        api_calls = []
        candidate = {
            "reservation_id": RESERVATION, "gpu_uuid": GPU,
            "job_id": "22222222-2222-4222-8222-222222222222",
            "launch_state": "container_running",
            "launch_intent_nonce": nonce,
            "launch_intent_expires_at": "2026-11-29T12:00:00Z",
            "lease_expired": True,
        }
        def api_handler(request):
            api_calls.append((request.method, request.url.path, json.loads(request.content) if request.content else None))
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": [candidate]})
            if request.url.path.endswith("/launch-intents/revoke"):
                return httpx.Response(200, json={"reservation_id": RESERVATION, "status": "revoked"})
            if request.url.path.endswith("/reconcile/confirm"):
                return httpx.Response(200, json={"reservation_id": RESERVATION, "status": "confirmed_stopped"})
            if request.url.path.endswith("/reconcile/pending"):
                return httpx.Response(200, json={"reservations": []})
            return httpx.Response(200, json={"device_id": "66666666-6666-4666-8666-666666666666", "status": "recorded"})

        def command_runner(args, **kwargs):
            if args[1:3] == ["ps", "-aq"]:
                return Mock(returncode=0, stdout="")
            return Mock(returncode=0, stdout=f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\\n")

        agent = GpuHostAgent(self.config(), transport=httpx.MockTransport(api_handler), run_command=command_runner)
        result = agent.run_once()
        self.assertEqual(result["reconciled_reservations"], 1)
        paths = [path for _, path, _ in api_calls]
        self.assertLess(paths.index("/internal/v1/gpu/reconcile/launch-intents/revoke"),
                        paths.index("/internal/v1/gpu/reconcile/confirm"))
        confirm = next(body for _, path, body in api_calls if path.endswith("/reconcile/confirm"))
        self.assertEqual(confirm, {"reservation_id": RESERVATION, "gpu_uuid": GPU})

    def test_running_container_prevents_quarantine_release(self):
        api_calls = []
        def api_handler(request):
            api_calls.append(request.url.path)
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": []})
            if request.url.path.endswith("/reconcile/pending"):
                return httpx.Response(200, json={"reservations": [{
                    "reservation_id": RESERVATION, "gpu_uuid": GPU,
                    "job_id": "22222222-2222-4222-8222-222222222222",
                }]})
            return httpx.Response(200, json={"device_id": "66666666-6666-4666-8666-666666666666", "status": "recorded"})

        def command_runner(args, **kwargs):
            if args[1:3] == ["ps", "-aq"]:
                return Mock(returncode=0, stdout="abcdef012345\n")
            if args[1] == "inspect":
                return Mock(returncode=0, stdout="true\n")
            return Mock(returncode=0, stdout=f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n")

        agent = GpuHostAgent(self.config(), transport=httpx.MockTransport(api_handler), run_command=command_runner)
        result = agent.run_once()
        self.assertEqual(result["reconciled_reservations"], 0)
        self.assertNotIn("/internal/v1/gpu/reconcile/confirm", api_calls)

    def test_docker_failure_fails_closed_without_publishing_inventory(self):
        api_calls = []
        def api_handler(request):
            api_calls.append(request.url.path)
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": []})
            return httpx.Response(200, json={"reservations": [{
                "reservation_id": RESERVATION, "gpu_uuid": GPU,
                "job_id": "22222222-2222-4222-8222-222222222222",
            }]})
        def command_runner(args, **kwargs):
            return Mock(returncode=1, stdout="")
        agent = GpuHostAgent(self.config(), transport=httpx.MockTransport(api_handler), run_command=command_runner)
        with self.assertRaises(GpuHostAgentError):
            agent.run_once()
        self.assertEqual(api_calls, [
            "/internal/v1/gpu/reconcile/launch-intents/pending",
            "/internal/v1/gpu/reconcile/pending",
            "/internal/v1/gpu/reconcile/pending",
        ])


    def test_mixed_stopped_and_running_containers_prevent_quarantine_release(self):
        api_calls = []
        def api_handler(request):
            api_calls.append(request.url.path)
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": []})
            if request.url.path.endswith("/reconcile/pending"):
                return httpx.Response(200, json={"reservations": [{
                    "reservation_id": RESERVATION, "gpu_uuid": GPU,
                    "job_id": "22222222-2222-4222-8222-222222222222",
                }]})
            return httpx.Response(200, json={"device_id": "66666666-6666-4666-8666-666666666666", "status": "recorded"})

        inspected = []
        def command_runner(args, **kwargs):
            if args[1:3] == ["ps", "-aq"]:
                return Mock(returncode=0, stdout="abcdef012345\n123456abcdef\n")
            if args[1] == "inspect":
                inspected.append(args[-1])
                state = "false\n" if args[-1] == "abcdef012345" else "true\n"
                return Mock(returncode=0, stdout=state)
            return Mock(returncode=0, stdout=f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n")

        agent = GpuHostAgent(self.config(), transport=httpx.MockTransport(api_handler), run_command=command_runner)
        result = agent.run_once()
        self.assertEqual(result["reconciled_reservations"], 0)
        self.assertEqual(inspected, ["abcdef012345", "123456abcdef"])
        self.assertNotIn("/internal/v1/gpu/reconcile/confirm", api_calls)

    def test_unrecognized_docker_container_state_fails_closed(self):
        api_calls = []
        def api_handler(request):
            api_calls.append(request.url.path)
            if request.url.path.endswith("/launch-intents/pending"):
                return httpx.Response(200, json={"reservations": []})
            return httpx.Response(200, json={"reservations": [{
                "reservation_id": RESERVATION, "gpu_uuid": GPU,
                "job_id": "22222222-2222-4222-8222-222222222222",
            }]})

        def command_runner(args, **kwargs):
            if args[1:3] == ["ps", "-aq"]:
                return Mock(returncode=0, stdout="abcdef012345\n")
            if args[1] == "inspect":
                return Mock(returncode=0, stdout="unknown\n")
            return Mock(returncode=0, stdout=f"{GPU}, NVIDIA Test GPU, 24576, 18000, 550.90, 0\n")

        agent = GpuHostAgent(self.config(), transport=httpx.MockTransport(api_handler), run_command=command_runner)
        with self.assertRaises(GpuHostAgentError):
            agent.run_once()
        self.assertEqual(api_calls, [
            "/internal/v1/gpu/reconcile/launch-intents/pending",
            "/internal/v1/gpu/reconcile/pending",
            "/internal/v1/gpu/reconcile/pending",
        ])


if __name__ == "__main__":
    unittest.main()
