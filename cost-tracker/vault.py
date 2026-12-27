"""Windows current-user credential storage via DPAPI. No plaintext on disk."""

import ctypes as ct
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import tempfile


class _Blob(ct.Structure):
    _fields_ = [("size", wt.DWORD), ("data", ct.POINTER(ct.c_ubyte))]


def _crypt(data: bytes, *, encrypt: bool) -> bytes:
    if os.name != "nt":
        raise OSError("Windows DPAPI is required for the K credential vault")
    crypt32 = ct.WinDLL("crypt32", use_last_error=True)
    kernel32 = ct.WinDLL("kernel32", use_last_error=True)
    free = kernel32.LocalFree
    free.argtypes = [ct.c_void_p]
    free.restype = ct.c_void_p
    func = crypt32.CryptProtectData if encrypt else crypt32.CryptUnprotectData
    blob_ptr = ct.POINTER(_Blob)
    description = wt.LPCWSTR if encrypt else ct.POINTER(wt.LPWSTR)
    func.argtypes = [blob_ptr, description, blob_ptr, ct.c_void_p, ct.c_void_p, wt.DWORD, blob_ptr]
    func.restype = wt.BOOL
    buf = (ct.c_ubyte * len(data)).from_buffer_copy(data)
    source = _Blob(len(data), buf)
    output = _Blob()
    try:
        # UI forbidden; omit CRYPTPROTECT_LOCAL_MACHINE to retain user scope.
        if not func(ct.byref(source), None, None, None, None, 1, ct.byref(output)):
            raise ct.WinError(ct.get_last_error())
        return ct.string_at(output.data, output.size)
    finally:
        ct.memset(buf, 0, len(data))
        if output.data:
            if not encrypt:
                ct.memset(output.data, 0, output.size)
            free(output.data)


def load(path: Path) -> dict:
    try:
        payload = path.read_bytes()
    except FileNotFoundError:
        return {}
    result = json.loads(_crypt(payload, encrypt=False))
    if not isinstance(result, dict):
        raise ValueError("K credential vault must contain a JSON object")
    return result


def save(path: Path, data: dict) -> None:
    if not isinstance(data, dict):
        raise TypeError("K credential vault must contain a dict")
    payload = _crypt(json.dumps(data, ensure_ascii=False).encode("utf-8"), encrypt=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".k-vault-", delete=False) as file:
            tmp = Path(file.name)
            file.write(payload)
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
