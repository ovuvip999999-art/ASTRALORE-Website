"""Host-local interprocess lock shared by the GPU worker and reconciliation agent.

This is only the serialization primitive. Callers must still perform the
transactional database launch-intent checks while holding this lock.
"""
from __future__ import annotations

try:
    import fcntl
except ImportError:  # Windows can run the CPU suite but cannot host the Linux GPU agent.
    fcntl = None

import os
import stat
import time
from pathlib import Path
from types import TracebackType


class GpuLaunchLockError(RuntimeError):
    """The shared GPU launch lock could not be acquired safely."""


class GpuLaunchLock:
    def __init__(self, path: str | Path, *, timeout_seconds: float = 30.0) -> None:
        candidate = Path(path)
        if (
            not candidate.is_absolute()
            or candidate.name in {"", ".", ".."}
            or ".." in candidate.parts
            or isinstance(timeout_seconds, bool)
            or not isinstance(timeout_seconds, (int, float))
            or not 0.05 <= timeout_seconds <= 300
        ):
            raise GpuLaunchLockError("GPU launch lock configuration is invalid.")
        self.path = candidate
        self.timeout_seconds = float(timeout_seconds)
        self._fd: int | None = None

    def acquire(self) -> "GpuLaunchLock":
        if fcntl is None:
            raise GpuLaunchLockError("The GPU launch lock requires POSIX flock support.")
        if self._fd is not None:
            raise GpuLaunchLockError("GPU launch lock is already held by this instance.")
        parent = self.path.parent
        try:
            parent_info = parent.stat(follow_symlinks=False)
            if (
                parent.is_symlink()
                or not stat.S_ISDIR(parent_info.st_mode)
                or parent_info.st_uid != os.geteuid()
                or parent_info.st_mode & 0o022
                or parent.resolve(strict=True) != parent
            ):
                raise GpuLaunchLockError("GPU launch lock directory is not a trusted directory.")
            resolved_parent = parent.resolve(strict=True)
            if resolved_parent != parent:
                raise GpuLaunchLockError("GPU launch lock path contains a symbolic-link component.")
            parent_info = parent.stat()
            if (
                not stat.S_ISDIR(parent_info.st_mode)
                or parent_info.st_uid != os.geteuid()
                or parent_info.st_mode & 0o022
            ):
                raise GpuLaunchLockError("GPU launch lock directory ownership or permissions are unsafe.")
            flags = os.O_CREAT | os.O_RDWR
            flags |= getattr(os, "O_CLOEXEC", 0)
            flags |= getattr(os, "O_NOFOLLOW", 0)
            fd = os.open(self.path, flags, 0o600)
            info = os.fstat(fd)
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_uid != os.geteuid()
                or info.st_nlink != 1
            ):
                os.close(fd)
                raise GpuLaunchLockError("GPU launch lock file is not a trusted regular file.")
            os.fchmod(fd, 0o600)
        except GpuLaunchLockError:
            raise
        except OSError:
            raise GpuLaunchLockError("GPU launch lock could not be opened safely.") from None

        deadline = time.monotonic() + self.timeout_seconds
        try:
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    self._fd = fd
                    return self
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise GpuLaunchLockError("Timed out waiting for the GPU launch lock.")
                    time.sleep(min(0.05, max(0.0, deadline - time.monotonic())))
        except Exception:
            os.close(fd)
            raise

    @property
    def is_held(self) -> bool:
        return self._fd is not None

    def release(self) -> None:
        fd, self._fd = self._fd, None
        if fd is None:
            return
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)

    def __enter__(self) -> "GpuLaunchLock":
        return self.acquire()

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.release()
