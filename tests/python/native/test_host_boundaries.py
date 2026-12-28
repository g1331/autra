"""Real host C fault injection, without adding hooks to delivery code."""

from __future__ import annotations

import unittest

from host_boundary_io import HostIoTests
from host_boundary_kernel import NativeKernelObjectTests
from host_boundary_lifecycle import NativeFacilityLifecycleTests
from host_boundary_locks import HostBoundaryTests
from host_boundary_sync import NativeFacilitySyncTests

__all__ = [
    "HostBoundaryTests",
    "HostIoTests",
    "NativeFacilityLifecycleTests",
    "NativeFacilitySyncTests",
    "NativeKernelObjectTests",
]

if __name__ == "__main__":
    unittest.main()
