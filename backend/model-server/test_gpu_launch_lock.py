from __future__ import annotations

import multiprocessing
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from gpu_launch_lock import GpuLaunchLock, GpuLaunchLockError


def _hold_lock(path: str, acquired, release) -> None:
    with GpuLaunchLock(path, timeout_seconds=5):
        acquired.set()
        if not release.wait(5):
            raise RuntimeError("test did not release child lock")


@unittest.skipUnless(os.name == "posix", "The GPU host lock uses POSIX flock.")
class GpuLaunchLockTests(unittest.TestCase):
    def test_independent_processes_cannot_hold_the_launch_lock_together(self):
        context = multiprocessing.get_context("spawn")
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "gpu-launch.lock")
            acquired = context.Event()
            release = context.Event()
            process = context.Process(target=_hold_lock, args=(path, acquired, release))
            process.start()
            try:
                self.assertTrue(acquired.wait(5), "child process did not acquire lock")
                with self.assertRaises(GpuLaunchLockError):
                    GpuLaunchLock(path, timeout_seconds=0.15).acquire()
                release.set()
                process.join(5)
                self.assertEqual(process.exitcode, 0)
                with GpuLaunchLock(path, timeout_seconds=1):
                    pass
            finally:
                release.set()
                if process.is_alive():
                    process.terminate()
                    process.join(5)

    def test_lock_rejects_symlink_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / "target"
            target.write_text("not a lock", encoding="utf-8")
            link = root / "gpu-launch.lock"
            link.symlink_to(target)
            with self.assertRaises(GpuLaunchLockError):
                GpuLaunchLock(link, timeout_seconds=1).acquire()

    def test_lock_rejects_symlink_directory_component(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            real = root / "real"
            real.mkdir()
            link = root / "linked"
            link.symlink_to(real, target_is_directory=True)
            with self.assertRaises(GpuLaunchLockError):
                GpuLaunchLock(link / "gpu-launch.lock", timeout_seconds=1).acquire()

    def test_lock_rejects_hard_linked_lock_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / "target"
            target.write_text("not a lock", encoding="utf-8")
            linked = root / "gpu-launch.lock"
            os.link(target, linked)
            with self.assertRaises(GpuLaunchLockError):
                GpuLaunchLock(linked, timeout_seconds=1).acquire()

    def test_lock_rejects_group_or_world_writable_parent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            root.chmod(0o777)
            try:
                with self.assertRaises(GpuLaunchLockError):
                    GpuLaunchLock(root / "gpu-launch.lock", timeout_seconds=1).acquire()
            finally:
                root.chmod(0o700)

    def test_lock_rejects_group_or_world_writable_parent_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            unsafe = root / "unsafe"
            unsafe.mkdir(mode=0o700)
            unsafe.chmod(0o777)
            try:
                with self.assertRaises(GpuLaunchLockError):
                    GpuLaunchLock(unsafe / "gpu-launch.lock", timeout_seconds=1).acquire()
            finally:
                unsafe.chmod(0o700)

    def test_lock_rejects_symlink_parent_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / "target"
            target.mkdir(mode=0o700)
            link = root / "linked"
            link.symlink_to(target, target_is_directory=True)
            with self.assertRaises(GpuLaunchLockError):
                GpuLaunchLock(link / "gpu-launch.lock", timeout_seconds=1).acquire()

    def test_lock_rejects_relative_path_and_invalid_timeout(self):
        with self.assertRaises(GpuLaunchLockError):
            GpuLaunchLock("gpu-launch.lock")
        with self.assertRaises(GpuLaunchLockError):
            GpuLaunchLock("/tmp/../tmp/gpu-launch.lock")
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(GpuLaunchLockError):
                GpuLaunchLock(Path(directory) / "gpu-launch.lock", timeout_seconds=0)


class GpuLaunchLockPortabilityTests(unittest.TestCase):
    def test_acquire_fails_closed_when_posix_flock_is_unavailable(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "gpu-launch.lock"
            with patch("gpu_launch_lock.fcntl", None):
                with self.assertRaisesRegex(GpuLaunchLockError, "requires POSIX flock"):
                    GpuLaunchLock(path).acquire()


if __name__ == "__main__":
    unittest.main()
