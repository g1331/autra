"""Job diagnostics use counted strings and cannot interrupt teardown."""

import ctypes
from unittest.mock import Mock, patch

from autosar_tooling.process import windows_job as job


def test_counted_process_image():
    is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
    assert job.SystemProcess.name.offset == (64 if is_64 else 60)
    assert ctypes.sizeof(job.SystemProcess) == (256 if is_64 else 184)
    image = "車.exe"
    wide = ctypes.create_unicode_buffer(image)
    record = job.SystemProcess(name=ctypes.addressof(wide))
    assert ctypes.wstring_at(record.name, len(image)) == image
    encoded = image.encode("utf-16-le")
    name = ctypes.create_string_buffer(encoded + b"X\0\0\0")

    def query(kind, buffer, size, length):
        info = job.SystemProcess.from_buffer(buffer)
        info.pid = 42
        info.name_length = len(encoded)
        info.name_maximum = len(name)
        ctypes.c_void_p.from_buffer(
            buffer, job.SystemProcess.name.offset
        ).value = ctypes.addressof(name)
        assert info.name == ctypes.addressof(name)
        length._obj.value = ctypes.sizeof(info)
        return 0

    with patch.object(ctypes, "WinDLL", create=True) as dll:
        dll.return_value.NtQuerySystemInformation.side_effect = query
        assert job.system_processes()[42]["image"] == image


def test_observation_failure_does_not_interrupt_close():
    owned = object.__new__(job.WindowsJob)
    owned.job = 7
    owned.closed = False
    owned.assigned = True
    owned.child = Mock(pid=42)
    owned.evidence = Mock()
    owned.evidence.observe.side_effect = TypeError("diagnostics")
    with (
        patch.object(job, "kernel", create=True) as kernel,
        patch.object(owned, "_active", return_value=False),
    ):
        owned.close()
        kernel.TerminateJobObject.assert_called_once_with(7, 1)
        owned.child.wait.assert_called_once()
        kernel.CloseHandle.assert_called_once_with(7)
