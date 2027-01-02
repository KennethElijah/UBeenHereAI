#!/usr/bin/env python3
"""
Secure, 100% Local Face Detection & Recognition System
======================================================
Hardware-tuned for:
  - CPU: AMD Ryzen 5 5500U (6 physical cores / 12 threads)
  - GPU: NVIDIA GeForce RTX 3050 Laptop GPU (4 GB VRAM)

Security & Privacy Design:
  - 100% offline/local ONNX inference (InsightFace SCRFD + ArcFace).
    Models are loaded strictly from local disk directories; zero network calls.
  - Optional SHA-256 integrity manifest verification for local .onnx models.
  - Encrypted biometric vault using AES-256-GCM (authenticated encryption).
    Key is either derived from a user passphrase via Scrypt or stored in a
    user-only (Windows ACL / POSIX 0600) local keyfile.
  - Safe serialization only (JSON + base64 float32 embeddings). No pickle/eval.
  - Only mathematical 512-D embeddings are persisted (no raw face photos saved).
  - Strict input validation, face quality gates, and second-best margin checks.

Usage Examples:
  python face_recognition_secure.py benchmark
  python face_recognition_secure.py enroll --name "Alice" --image path/to/alice.jpg
  python face_recognition_secure.py enroll-cam --name "Alice" --samples 5
  python face_recognition_secure.py recognize --image path/to/photo.jpg
  python face_recognition_secure.py webcam
  python face_recognition_secure.py list
  python face_recognition_secure.py delete --name "Alice"
  python face_recognition_secure.py verify-models --init
"""

from __future__ import annotations

import argparse
import base64
import ctypes
import getpass
import hashlib
import ipaddress
import json
import logging
import os
import re
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
from collections import deque
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse, urlunparse

import site

# ---------------------------------------------------------------------------
# Hardware Threading, RTSP FFMPEG & Windows CUDA DLL Bootstrap (BEFORE importing ORT/cv2)
# Tuned for Ryzen 5 5500U (6 physical cores, 12 threads) + RTX 3050 4GB GPU.
# ---------------------------------------------------------------------------
os.environ.setdefault("OMP_NUM_THREADS", "6")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "6")
os.environ.setdefault("MKL_NUM_THREADS", "6")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "6")
os.environ.setdefault("ORT_LOG_SEVERITY_LEVEL", "3")
# Force TCP transport + low-latency timeout for LAN RTSP CCTV streams (prevents UDP frame smearing)
os.environ.setdefault(
    "OPENCV_FFMPEG_CAPTURE_OPTIONS",
    "rtsp_transport;tcp|timeout;5000000|max_delay;500000|fflags;nobuffer",
)

_DLL_DIR_HANDLES: list[Any] = []


def _bootstrap_windows_cuda_dlls() -> None:
    """
    Ensure bundled pip NVIDIA CUDA 12 / cuDNN DLLs (e.g. cublasLt64_12.dll,
    cudnn64_9.dll) are discoverable on Windows by both LoadLibrary and PATH.
    """
    if os.name != "nt":
        return
    cuda12_subdirs = (
        "cublas/bin",
        "cudnn/bin",
        "cuda_runtime/bin",
        "cufft/bin",
        "cuda_nvrtc/bin",
        "nvjitlink/bin",
    )
    search_roots: list[Path] = []
    for sp in site.getsitepackages():
        search_roots.append(Path(sp) / "nvidia")
    user_sp = site.getusersitepackages()
    if user_sp:
        search_roots.append(Path(user_sp) / "nvidia")

    path_entries = os.environ.get("PATH", "").split(os.pathsep)
    added: list[str] = []
    for nvidia_root in search_roots:
        if not nvidia_root.is_dir():
            continue
        for rel in cuda12_subdirs:
            dll_dir = nvidia_root / rel
            if dll_dir.is_dir():
                dll_str = str(dll_dir)
                if hasattr(os, "add_dll_directory"):
                    try:
                        _DLL_DIR_HANDLES.append(os.add_dll_directory(dll_str))
                    except OSError:
                        pass
                if dll_str not in path_entries and dll_str not in added:
                    added.append(dll_str)
    if added:
        os.environ["PATH"] = os.pathsep.join(added + path_entries)


_bootstrap_windows_cuda_dlls()

import cv2
import numpy as np
import onnxruntime as ort
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

# ---------------------------------------------------------------------------
# Constants & Hardware Defaults (Ryzen 5 5500U + RTX 3050 4GB Laptop GPU)
# ---------------------------------------------------------------------------
SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_VAULT_DIR = SCRIPT_DIR / "vault"
DEFAULT_VAULT_FILE = DEFAULT_VAULT_DIR / "faces.vault"
DEFAULT_KEY_FILE = DEFAULT_VAULT_DIR / "vault.key"
DEFAULT_MANIFEST_FILE = DEFAULT_VAULT_DIR / "model_hashes.json"
DEFAULT_AUDIT_LOG = DEFAULT_VAULT_DIR / "audit.jsonl"
DEFAULT_CAMERAS_CONFIG = SCRIPT_DIR / "cameras.json"

DEFAULT_INSIGHTFACE_ROOT = Path.home() / ".insightface" / "models"
SUPPORTED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tiff", ".tif"}
MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024  # 25 MB safety limit
NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$")
PERSON_NAME_PATTERN = re.compile(r"^[A-Za-z][A-Za-z '.-]{0,47}$")
STUDENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$")

# Hardware tuning constants
RYZEN_PHYSICAL_CORES = 6
OPENCV_WORKER_THREADS = 4
RTX3050_VRAM_LIMIT_MB = 1536  # 1.5 GB cap leaves ~2.5 GB free on 4 GB GPU
RECOGNITION_BATCH = 4         # Faces per GPU call in a crowd
MAX_DETECTOR_SHAPES = 3       # Picture shapes that get their own detector session
UNUSED_MODEL_FILES = {"1k3d68.onnx", "genderage.onnx"}  # 3D landmarks, age and gender
# Where ArcFace expects the eyes, nose and mouth corners in its 112x112 input
ARCFACE_TEMPLATE = np.array(
    [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]],
    dtype=np.float64,
)

# Recognition & quality defaults
DEFAULT_SIM_THRESHOLD = 0.45      # Cosine similarity threshold (ArcFace)
DEFAULT_MARGIN_THRESHOLD = 0.08   # Min gap over 2nd-best identity
DEFAULT_DET_THRESHOLD = 0.55      # Minimum face detector confidence
DIFFERENT_PERSON_SIM = 0.30       # Below this, a new sample cannot belong to the same student
SAME_PERSON_SIM = 0.60            # At or above this, a face is already enrolled under another ID
MIN_FACE_SIZE_PX = 60             # Minimum bbox side for enrollment
ENROLL_MIN_DET_SCORE = 0.68       # Stricter detection confidence for enrollment
MIN_SHARPNESS_LAPLACIAN = 35.0    # Scale-normalized (160px) Laplacian sharpness floor
RECOMMENDED_QUALITY_SCORE = 58.0  # Minimum composite score (0-100) for auto-enrollment

# Vault binary format constants
VAULT_MAGIC = b"SFV1"             # Secure Face Vault v1
MODE_KEYFILE = 0x01
MODE_PASSPHRASE = 0x02
SALT_LEN = 16
NONCE_LEN = 12

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("SecureFaceID")


# ---------------------------------------------------------------------------
# Utility & Security Helpers
# ---------------------------------------------------------------------------
def sanitize_identity_name(name: str) -> str:
    """Validate and normalize a generic label (e.g. camera name) to prevent injection/traversal."""
    cleaned = name.strip()
    if not cleaned or not NAME_PATTERN.match(cleaned):
        raise ValueError(
            "Invalid name. Use 1-64 characters: letters, digits, spaces, '.', '_', '-' "
            "(must start with a letter or digit)."
        )
    if ".." in cleaned or "/" in cleaned or "\\" in cleaned:
        raise ValueError("Name must not contain path traversal sequences.")
    return cleaned


def sanitize_person_name(value: str, field_label: str = "Name") -> str:
    """Validate and normalize a person's first or last name."""
    cleaned = " ".join(value.strip().split())
    if not cleaned or not PERSON_NAME_PATTERN.match(cleaned):
        raise ValueError(
            f"Invalid {field_label}. Use 1-48 letters (spaces, hyphens, apostrophes, or periods allowed)."
        )
    if ".." in cleaned or "/" in cleaned or "\\" in cleaned:
        raise ValueError(f"{field_label} must not contain path traversal sequences.")
    return cleaned


def sanitize_student_id(student_id: str) -> str:
    """Validate and normalize a student ID (e.g. 1234567)."""
    cleaned = student_id.strip()
    if not cleaned or not STUDENT_ID_PATTERN.match(cleaned):
        raise ValueError(
            "Invalid Student ID. Use 2-32 alphanumeric characters (hyphens or underscores allowed, e.g. 1234567)."
        )
    if ".." in cleaned or "/" in cleaned or "\\" in cleaned:
        raise ValueError("Student ID must not contain path traversal sequences.")
    return cleaned


def validate_image_path(path_str: str) -> Path:
    """Validate a local image path safely before reading."""
    path = Path(path_str).expanduser().resolve()
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"Image file not found: {path}")
    if path.suffix.lower() not in SUPPORTED_IMAGE_EXTS:
        raise ValueError(
            f"Unsupported image extension '{path.suffix}'. "
            f"Supported: {sorted(SUPPORTED_IMAGE_EXTS)}"
        )
    size = path.stat().st_size
    if size == 0 or size > MAX_IMAGE_FILE_BYTES:
        raise ValueError(
            f"Image file size ({size} bytes) outside allowed range (1 B - {MAX_IMAGE_FILE_BYTES} B)."
        )
    return path


def read_image_unicode(path: Path) -> np.ndarray:
    """Read an image safely from any path (including Unicode paths on Windows)."""
    raw = np.fromfile(str(path), dtype=np.uint8)
    img = cv2.imdecode(raw, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"Failed to decode image (corrupt or unsupported): {path}")
    return img


def restrict_file_permissions(path: Path) -> None:
    """Restrict file access to the current OS user only."""
    try:
        if os.name == "nt":
            # Strip inherited ACLs and grant full control solely to current user
            user = os.environ.get("USERNAME")
            if user:
                subprocess.run(
                    ["icacls", str(path), "/inheritance:r", "/grant:r", f"{user}:(R,W)"],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
        else:
            os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)
    except Exception as exc:
        logger.warning("Could not tighten file permissions on %s: %s", path, exc)


def atomic_write_bytes(target: Path, data: bytes, restrict_acl: bool = True) -> None:
    """Write bytes atomically via a temporary file in the same directory."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", dir=str(target.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        if restrict_acl:
            restrict_file_permissions(tmp_path)
        os.replace(str(tmp_path), str(target))
        if restrict_acl:
            restrict_file_permissions(target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def sha256_file(path: Path) -> str:
    """Compute SHA-256 digest of a file in streaming chunks."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def l2_normalize(vec: np.ndarray) -> np.ndarray:
    """Return L2-normalized float32 vector."""
    vec = np.asarray(vec, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-12:
        raise ValueError("Zero-norm embedding encountered.")
    return (vec / norm).astype(np.float32)


def align_face(frame: np.ndarray, kps: np.ndarray) -> np.ndarray:
    """Rotate, scale and move a face onto the ArcFace template (least-squares similarity)."""
    src = np.asarray(kps, dtype=np.float64)
    src_mean, dst_mean = src.mean(axis=0), ARCFACE_TEMPLATE.mean(axis=0)
    s, d = src - src_mean, ARCFACE_TEMPLATE - dst_mean
    norm = max(float((s * s).sum()), 1e-9)
    a = float((s * d).sum()) / norm
    b = float((s[:, 0] * d[:, 1] - s[:, 1] * d[:, 0]).sum()) / norm
    rot = np.array([[a, -b], [b, a]])
    matrix = np.column_stack((rot, dst_mean - rot @ src_mean))
    return cv2.warpAffine(frame, matrix, (112, 112), borderValue=0.0)


def face_sharpness(frame: np.ndarray, bbox: np.ndarray) -> float:
    """
    Compute scale-normalized Laplacian variance on the cropped face (resized to 160px)
    so sharpness thresholds stay consistent across 720p, 1080p, and 4K webcams.
    """
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = [int(round(v)) for v in bbox]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    if x2 <= x1 or y2 <= y1:
        return 0.0
    crop = frame[y1:y2, x1:x2]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    norm_gray = cv2.resize(gray, (160, 160), interpolation=cv2.INTER_AREA)
    return float(cv2.Laplacian(norm_gray, cv2.CV_64F).var())


def redact_stream_url(source: int | str) -> str:
    """Mask embedded credentials in RTSP/HTTP URLs before logging or displaying."""
    if isinstance(source, int):
        return f"USB#{source}"
    text = str(source).strip()
    parsed = urlparse(text)
    if parsed.scheme.lower() in ("rtsp", "rtsps", "http", "https") and (parsed.username or parsed.password):
        host = parsed.hostname or ""
        port = f":{parsed.port}" if parsed.port else ""
        netloc = f"***:***@{host}{port}"
        return urlunparse((parsed.scheme, netloc, parsed.path, parsed.params, parsed.query, parsed.fragment))
    return text


def parse_camera_source(raw: str | int) -> int | str:
    """Parse CLI/config camera source ('0' -> 0, otherwise RTSP URL or local path)."""
    if isinstance(raw, int):
        return raw
    s = str(raw).strip()
    if s.isdigit():
        return int(s)
    return s


def validate_cctv_source(source: int | str, allow_non_lan: bool = False) -> int | str:
    """
    Validate a CCTV stream source and enforce LAN-only security for RTSP URLs
    by default so feeds cannot accidentally connect over the public internet.
    """
    if isinstance(source, int):
        if source < 0:
            raise ValueError(f"Camera index must be >= 0, got {source}")
        return source

    text = str(source).strip()
    parsed = urlparse(text)
    scheme = parsed.scheme.lower()

    if scheme in ("rtsp", "rtsps"):
        host = parsed.hostname
        if not host:
            raise ValueError(f"RTSP URL missing hostname: {redact_stream_url(text)}")
        if not allow_non_lan:
            try:
                infos = socket.getaddrinfo(host, parsed.port or 554, type=socket.SOCK_STREAM)
                addrs = {info[4][0] for info in infos}
            except OSError:
                # If hostname is an IP literal that failed DNS, check directly
                try:
                    addrs = {str(ipaddress.ip_address(host))}
                except ValueError as exc:
                    raise ValueError(
                        f"Could not resolve LAN CCTV host '{host}'. Check local network connection."
                    ) from exc

            for addr in addrs:
                ip_obj = ipaddress.ip_address(addr.split("%")[0])
                if not (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local):
                    raise PermissionError(
                        f"Blocked non-LAN RTSP host '{host}' ({ip_obj}). "
                        "This system enforces local-network-only streams for security. "
                        "Pass --allow-non-lan only if you explicitly trust this endpoint."
                    )
        return text

    if scheme in ("http", "https"):
        raise ValueError(
            "Use RTSP/RTSPS, a local USB camera index, or a local video file for CCTV recognition."
        )

    # Otherwise treat as local video file path
    path = Path(text).expanduser().resolve()
    if not path.is_file():
        raise FileNotFoundError(f"Local video source not found: {path}")
    return str(path)


def _expand_env_placeholders(value: str) -> str:
    """Expand ${VAR_NAME} placeholders from environment variables for secret-free config files."""
    def _repl(match: re.Match[str]) -> str:
        var = match.group(1)
        val = os.environ.get(var)
        if val is None:
            raise KeyError(f"Environment variable '{var}' referenced in cameras config is not set.")
        return val
    return re.sub(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}", _repl, value)


def load_cctv_config(config_path: Path, expand_env: bool = True) -> list[dict[str, Any]]:
    """
    Load camera definitions from a local JSON config file.
    Pass expand_env=False to keep ${VAR} placeholders as written, so an editor
    never displays or re-saves the secrets they stand for.
    """
    path = config_path.expanduser().resolve()
    if not path.is_file():
        raise FileNotFoundError(f"CCTV config file not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    cams = data.get("cameras", [])
    if not isinstance(cams, list) or not cams:
        raise ValueError(f"No cameras defined under 'cameras' list in {path}")
    resolved: list[dict[str, Any]] = []
    for idx, entry in enumerate(cams, 1):
        name = sanitize_identity_name(str(entry.get("name", f"CCTV-{idx}")))
        raw_src = entry.get("source")
        if raw_src is None:
            raise ValueError(f"Camera '{name}' is missing 'source' in {path}")
        if isinstance(raw_src, str) and expand_env:
            raw_src = _expand_env_placeholders(raw_src)
        resolved.append(
            {
                "name": name,
                "source": parse_camera_source(raw_src),
                "width": int(entry.get("width", 1920)),
                "height": int(entry.get("height", 1080)),
            }
        )
    return resolved


def fit_frame(frame: np.ndarray, max_width: int, max_height: int = 0) -> tuple[np.ndarray, float]:
    """Shrink a frame to fit a view (never enlarges). Returns (frame, scale applied)."""
    h, w = frame.shape[:2]
    scale = min(1.0, max_width / float(w))
    if max_height > 0:
        scale = min(scale, max_height / float(h))
    if scale >= 1.0:
        return frame, 1.0
    size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
    return cv2.resize(frame, size, interpolation=cv2.INTER_AREA), scale


class FpsMeter:
    """Frames per second over a sliding window (frames divided by elapsed time)."""

    def __init__(self, window: int = 30) -> None:
        self._stamps: deque[float] = deque(maxlen=window)

    def tick(self) -> float:
        self._stamps.append(time.perf_counter())
        return self.value

    @property
    def value(self) -> float:
        if len(self._stamps) < 2:
            return 0.0
        return (len(self._stamps) - 1) / max(1e-6, self._stamps[-1] - self._stamps[0])

    def reset(self) -> None:
        self._stamps.clear()


# ---------------------------------------------------------------------------
# Local Model Discovery & Integrity Verification (Strictly Offline)
# ---------------------------------------------------------------------------
def resolve_local_model_dir(model_name: str, model_dir: Optional[str] = None) -> Path:
    """
    Resolve a local InsightFace model folder WITHOUT triggering any download.
    Models are opened straight from this folder, so nothing is ever downloaded.
    """
    if model_dir:
        candidate = Path(model_dir).expanduser().resolve()
    else:
        candidate = (DEFAULT_INSIGHTFACE_ROOT / model_name).resolve()

    if not candidate.is_dir():
        raise FileNotFoundError(
            f"Local model directory not found: {candidate}\n"
            "This script runs strictly offline and never downloads models automatically.\n"
            f"Available local models in {DEFAULT_INSIGHTFACE_ROOT}: "
            f"{[p.name for p in DEFAULT_INSIGHTFACE_ROOT.iterdir() if p.is_dir()] if DEFAULT_INSIGHTFACE_ROOT.is_dir() else []}"
        )

    onnx_files = sorted(candidate.glob("*.onnx"))
    if not onnx_files:
        raise FileNotFoundError(f"No .onnx model files found in {candidate}")
    return candidate


def build_model_manifest(model_path: Path, manifest_file: Path) -> dict[str, str]:
    """Hash all .onnx files in model_path and save an integrity manifest."""
    hashes = {f.name: sha256_file(f) for f in sorted(model_path.glob("*.onnx"))}
    payload = {
        "model_dir": str(model_path),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "sha256": hashes,
    }
    atomic_write_bytes(
        manifest_file,
        json.dumps(payload, indent=2).encode("utf-8"),
        restrict_acl=True,
    )
    return hashes


def verify_model_manifest(model_path: Path, manifest_file: Path) -> bool:
    """Verify local .onnx files against a previously recorded SHA-256 manifest."""
    if not manifest_file.is_file():
        raise FileNotFoundError(
            f"Model hash manifest not found at {manifest_file}. "
            "Run `verify-models --init` first to record trusted local model hashes."
        )
    data = json.loads(manifest_file.read_text(encoding="utf-8"))
    expected: dict[str, str] = data.get("sha256", {})
    if not expected:
        raise ValueError("Manifest contains no model hashes.")

    mismatches: list[str] = []
    for filename, exp_hash in expected.items():
        fpath = model_path / filename
        if not fpath.is_file():
            mismatches.append(f"MISSING: {filename}")
            continue
        actual = sha256_file(fpath)
        if not secrets.compare_digest(actual, exp_hash):
            mismatches.append(f"MODIFIED: {filename} (expected {exp_hash[:12]}..., got {actual[:12]}...)")

    if mismatches:
        raise RuntimeError("Model integrity verification FAILED:\n  " + "\n  ".join(mismatches))
    return True


# ---------------------------------------------------------------------------
# AES-256-GCM Encrypted Biometric Vault (Zero Pickle, Zero Raw Photos)
# ---------------------------------------------------------------------------
@dataclass
class IdentityRecord:
    student_id: str
    first_name: str
    last_name: str
    embeddings: list[np.ndarray]  # Each L2-normalized float32 (512,)
    created_at: str
    updated_at: str

    @property
    def full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()

    @property
    def display_label(self) -> str:
        if self.student_id:
            return f"{self.full_name} ({self.student_id})"
        return self.full_name

    @property
    def centroid(self) -> np.ndarray:
        """Normalized mean embedding for fast & stable matching."""
        stacked = np.stack(self.embeddings, axis=0)
        return l2_normalize(np.mean(stacked, axis=0))


class VaultPassphraseRequired(PermissionError):
    """The vault is passphrase-encrypted and no passphrase was supplied."""


class EncryptedFaceVault:
    """
    Authenticated encrypted storage for face embeddings using AES-256-GCM.

    Binary layout:
      [4B magic 'SFV1'][1B mode][16B salt][12B nonce][ciphertext + 16B GCM tag]
    AAD (Additional Authenticated Data) binds magic + mode + salt to prevent
    header tampering.
    """

    def __init__(
        self,
        vault_file: Path = DEFAULT_VAULT_FILE,
        key_file: Path = DEFAULT_KEY_FILE,
        passphrase: Optional[str] = None,
        prompt: bool = True,
    ) -> None:
        self.vault_file = vault_file
        self.key_file = key_file
        self.passphrase = passphrase
        self._prompt = prompt  # False: raise instead of asking on the terminal (GUI use)
        self.records: dict[str, IdentityRecord] = {}
        # (student IDs, first row of each ID, (N, D) float32 matrix), swapped as one
        # object so a reader never sees IDs and vectors from different versions
        self._gallery: Optional[tuple[list[str], np.ndarray, np.ndarray]] = None
        self._load()

    @staticmethod
    def _derive_key(passphrase: str, salt: bytes) -> bytes:
        kdf = Scrypt(salt=salt, length=32, n=2**15, r=8, p=1)
        return kdf.derive(passphrase.encode("utf-8"))

    def _get_or_create_keyfile(self) -> bytes:
        if self.key_file.is_file():
            key = self.key_file.read_bytes()
            if len(key) != 32:
                raise ValueError(f"Corrupt keyfile (expected 32 bytes): {self.key_file}")
            return key
        key = secrets.token_bytes(32)
        atomic_write_bytes(self.key_file, key, restrict_acl=True)
        logger.info("Created new 256-bit local vault keyfile: %s", self.key_file)
        return key

    def _load(self) -> None:
        if not self.vault_file.is_file():
            self.records = {}
            self._rebuild_index()
            return

        blob = self.vault_file.read_bytes()
        header_len = len(VAULT_MAGIC) + 1 + SALT_LEN + NONCE_LEN
        if len(blob) < header_len + 16 or blob[:4] != VAULT_MAGIC:
            raise ValueError(f"Invalid or corrupted vault file: {self.vault_file}")

        mode = blob[4]
        salt = blob[5 : 5 + SALT_LEN]
        nonce = blob[5 + SALT_LEN : header_len]
        ciphertext = blob[header_len:]
        aad = blob[: 5 + SALT_LEN]

        if mode == MODE_PASSPHRASE:
            pw = self.passphrase
            if pw is None and not self._prompt:
                raise VaultPassphraseRequired("This vault is locked with a passphrase.")
            if pw is None:
                pw = getpass.getpass("Enter vault passphrase: ")
                self.passphrase = pw
            key = self._derive_key(pw, salt)
        elif mode == MODE_KEYFILE:
            if not self.key_file.is_file():
                raise FileNotFoundError(
                    f"Vault is keyfile-encrypted but keyfile is missing: {self.key_file}"
                )
            key = self._get_or_create_keyfile()
        else:
            raise ValueError(f"Unsupported vault encryption mode: {mode}")

        try:
            plaintext = AESGCM(key).decrypt(nonce, ciphertext, aad)
        except InvalidTag as exc:
            raise PermissionError(
                "Vault decryption failed (wrong passphrase/keyfile or tampered file)."
            ) from exc

        data = json.loads(plaintext.decode("utf-8"))
        loaded: dict[str, IdentityRecord] = {}
        for key_id, entry in data.get("identities", {}).items():
            embs = [
                l2_normalize(np.frombuffer(base64.b64decode(b64), dtype=np.float32))
                for b64 in entry["embeddings_b64"]
            ]
            if embs:
                sid = str(entry.get("student_id") or key_id)
                first = str(entry.get("first_name") or "").strip()
                last = str(entry.get("last_name") or "").strip()
                if not first and not last:
                    # Backward compatibility with v1 vaults keyed by single name
                    parts = str(key_id).split(" ", 1)
                    first = parts[0]
                    last = parts[1] if len(parts) > 1 else ""
                loaded[sid] = IdentityRecord(
                    student_id=sid,
                    first_name=first,
                    last_name=last,
                    embeddings=embs,
                    created_at=entry.get("created_at", ""),
                    updated_at=entry.get("updated_at", ""),
                )
        self.records = loaded
        self._rebuild_index()

    def save(self) -> None:
        payload = {
            "version": 2,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "identities": {
                sid: {
                    "student_id": rec.student_id,
                    "first_name": rec.first_name,
                    "last_name": rec.last_name,
                    "created_at": rec.created_at,
                    "updated_at": rec.updated_at,
                    "dim": int(rec.embeddings[0].shape[0]),
                    "embeddings_b64": [
                        base64.b64encode(e.astype("<f4").tobytes()).decode("ascii")
                        for e in rec.embeddings
                    ],
                }
                for sid, rec in sorted(self.records.items())
            },
        }
        plaintext = json.dumps(payload, separators=(",", ":")).encode("utf-8")

        if self.passphrase is not None:
            mode = MODE_PASSPHRASE
            salt = secrets.token_bytes(SALT_LEN)
            key = self._derive_key(self.passphrase, salt)
        else:
            mode = MODE_KEYFILE
            salt = secrets.token_bytes(SALT_LEN)
            key = self._get_or_create_keyfile()

        nonce = secrets.token_bytes(NONCE_LEN)
        aad = VAULT_MAGIC + bytes([mode]) + salt
        ciphertext = AESGCM(key).encrypt(nonce, plaintext, aad)
        atomic_write_bytes(self.vault_file, aad + nonce + ciphertext, restrict_acl=True)

    def _rebuild_index(self) -> None:
        """Pre-stack normalized centroids and sample embeddings for fast CPU SIMD matching."""
        if not self.records:
            self._gallery = None
            return
        ids: list[str] = []
        starts: list[int] = []
        vectors: list[np.ndarray] = []
        for sid, rec in sorted(self.records.items()):
            # Include both centroid and individual samples for pose robustness
            ids.append(sid)
            starts.append(len(vectors))
            vectors.append(rec.centroid)
            vectors.extend(rec.embeddings)
        self._gallery = (ids, np.asarray(starts), np.stack(vectors, axis=0).astype(np.float32))

    def _commit(self, records: dict[str, IdentityRecord]) -> None:
        """Swap in new records and save them; restore the old ones if saving fails."""
        previous = self.records
        self.records = records
        try:
            self.save()
        except Exception:
            self.records = previous
            raise
        self._rebuild_index()

    def _check_same_person(self, student_id: str, embedding: np.ndarray) -> None:
        """
        Refuse samples that would corrupt recognition: a different face under an existing
        student ID, or an already enrolled face under a second ID (both IDs would then
        fail the 2nd-best margin and be shown as Unknown).
        """
        for sid, rec in self.records.items():
            sim = float(np.max(np.stack(rec.embeddings) @ embedding))
            if sid == student_id and sim < DIFFERENT_PERSON_SIM:
                raise ValueError(
                    f"Student ID {sid} already belongs to {rec.full_name}, and this face does not match. "
                    "Check the ID, or delete that student from the vault first."
                )
            if sid != student_id and sim >= SAME_PERSON_SIM:
                raise ValueError(
                    f"This face is already enrolled as {rec.display_label}. "
                    "Use that ID, or delete that student from the vault first."
                )

    def add_embedding(
        self,
        first_name: str,
        last_name: str,
        student_id: str,
        embedding: np.ndarray,
        max_samples: int = 15,
    ) -> int:
        """Add a normalized face embedding keyed by Student ID and persist encrypted vault."""
        safe_first = sanitize_person_name(first_name, "First Name")
        safe_last = sanitize_person_name(last_name, "Last Name")
        safe_sid = sanitize_student_id(student_id)
        emb = l2_normalize(embedding)
        now = datetime.now(timezone.utc).isoformat()
        self._check_same_person(safe_sid, emb)
        old = self.records.get(safe_sid)
        if old is not None:
            rec = replace(
                old,
                first_name=safe_first,
                last_name=safe_last,
                embeddings=[*old.embeddings, emb][-max_samples:],
                updated_at=now,
            )
        else:
            rec = IdentityRecord(
                student_id=safe_sid,
                first_name=safe_first,
                last_name=safe_last,
                embeddings=[emb],
                created_at=now,
                updated_at=now,
            )
        self._commit({**self.records, safe_sid: rec})
        return len(rec.embeddings)

    def delete_identity(self, student_id: str) -> bool:
        safe_sid = sanitize_student_id(student_id)
        if safe_sid not in self.records:
            return False
        self._commit({sid: rec for sid, rec in self.records.items() if sid != safe_sid})
        return True

    def match_record(
        self,
        embedding: np.ndarray,
        threshold: float = DEFAULT_SIM_THRESHOLD,
        margin: float = DEFAULT_MARGIN_THRESHOLD,
    ) -> tuple[str, float, Optional[IdentityRecord]]:
        """
        Match a single L2-normalized embedding against the encrypted gallery.
        Returns (display_label, similarity, matched IdentityRecord or None).
        """
        gallery = self._gallery
        if gallery is None:
            return "Unknown", 0.0, None
        ids, starts, matrix = gallery

        # Single BLAS matrix-vector product, then the best sample per student_id
        sims = np.maximum.reduceat(matrix @ l2_normalize(embedding), starts)
        best_idx = int(np.argmax(sims))
        best_sid, best_score = ids[best_idx], float(sims[best_idx])

        if best_score < threshold:
            return "Unknown", best_score, None

        if len(ids) > 1:
            second_score = float(np.partition(sims, -2)[-2])
            if (best_score - second_score) < margin:
                # Ambiguous match between two enrolled students -> fail closed
                return "Unknown", best_score, None

        rec = self.records.get(best_sid)
        if rec is None:
            return "Unknown", best_score, None
        return rec.display_label, best_score, rec

    def match(
        self,
        embedding: np.ndarray,
        threshold: float = DEFAULT_SIM_THRESHOLD,
        margin: float = DEFAULT_MARGIN_THRESHOLD,
    ) -> tuple[str, float]:
        label, score, _ = self.match_record(embedding, threshold=threshold, margin=margin)
        return label, score


# ---------------------------------------------------------------------------
# Hardware-Tuned Local AI Engine (Ryzen 5 5500U CPU + RTX 3050 4GB GPU)
# ---------------------------------------------------------------------------
@dataclass
class DetectedFace:
    bbox: np.ndarray                        # [x1, y1, x2, y2]
    det_score: float
    kps: Optional[np.ndarray]               # 5 facial keypoints
    embedding: np.ndarray                   # 512-D L2-normalized vector
    name: str = "Unknown"
    similarity: float = 0.0
    student_id: str = ""
    first_name: str = ""
    last_name: str = ""
    landmark_2d_106: Optional[np.ndarray] = None  # Dense 106-pt landmarks for liveness/EAR
    velocity: Optional[np.ndarray] = None   # Box motion [x, y, x, y] in px/s, set by the tracker


class LocalFaceEngine:
    """
    InsightFace SCRFD + ArcFace engine optimized for:
      - RTX 3050 4GB Laptop GPU via ONNX Runtime CUDAExecutionProvider
        (bounded VRAM arena, HEURISTIC cuDNN search, detection+recognition only)
      - Ryzen 5 5500U CPU via tuned intra/inter-op threads and OpenCV thread cap
    """

    def __init__(
        self,
        model_name: str = "buffalo_l",
        model_dir: Optional[str] = None,
        use_gpu: bool = True,
        vram_limit_mb: int = RTX3050_VRAM_LIMIT_MB,
        det_size: int = 640,
        det_thresh: float = DEFAULT_DET_THRESHOLD,
        cpu_threads: int = RYZEN_PHYSICAL_CORES,
        verify_manifest: Optional[Path] = None,
    ) -> None:
        # Tune OpenCV thread pool so it doesn't contend with ONNX Runtime / CUDA
        cv2.setNumThreads(OPENCV_WORKER_THREADS)
        cv2.setUseOptimized(True)

        self.model_path = resolve_local_model_dir(model_name, model_dir)
        if verify_manifest is not None:
            verify_model_manifest(self.model_path, verify_manifest)
            logger.info("Local ONNX model SHA-256 integrity verified.")

        # Preload bundled NVIDIA CUDA/cuDNN DLLs on Windows so ORT finds them
        if use_gpu and hasattr(ort, "preload_dlls"):
            try:
                ort.preload_dlls()
            except Exception as exc:
                logger.warning("ort.preload_dlls() warning: %s", exc)

        # Configure ONNX Runtime SessionOptions for Ryzen 5 5500U
        sess_options = ort.SessionOptions()
        sess_options.intra_op_num_threads = max(1, min(cpu_threads, os.cpu_count() or 6))
        sess_options.inter_op_num_threads = 2
        sess_options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        sess_options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess_options.enable_mem_pattern = True
        sess_options.enable_cpu_mem_arena = True

        # Configure providers with strict 4 GB VRAM discipline for RTX 3050 Laptop
        available = ort.get_available_providers()
        providers: list[Any] = []
        if use_gpu and "CUDAExecutionProvider" in available:
            cuda_options = {
                "device_id": 0,
                "gpu_mem_limit": int(vram_limit_mb) * 1024 * 1024,
                "arena_extend_strategy": "kSameAsRequested",
                "cudnn_conv_algo_search": "HEURISTIC",
                "do_copy_in_default_stream": True,
                "tunable_op_enable": False,
            }
            providers.append(("CUDAExecutionProvider", cuda_options))
        providers.append("CPUExecutionProvider")

        on_gpu = len(providers) > 1
        if on_gpu:
            # The GPU does the work, so CPU threads should sleep instead of spinning while they wait
            sess_options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self._session_args: dict[str, Any] = {"sess_options": sess_options, "providers": providers}

        # Load detection + recognition + lightweight 4.8 MB 2d106det landmarks
        # (landmarks run ONLY during live registration liveness checks, zero CCTV FPS cost)
        self._models = self._load_models()
        self._det_model = self._models["detection"]
        self._rec_model = self._models.get("recognition")
        self._lmk_model = self._models.get("landmark_2d_106")
        for task, model in self._models.items():
            if task == "detection":
                model.prepare(0 if on_gpu else -1, input_size=(det_size, det_size), det_thresh=det_thresh)
            else:
                model.prepare(0 if on_gpu else -1)

        # CUDA re-tunes itself (~150 ms) whenever the input shape of a session changes.
        # So on the GPU every picture shape, and the face batch, gets its own session.
        self._det_sessions: dict[tuple[int, int], Any] = {}
        self._det_spare: Optional[Any] = self._det_model.session
        self._rec_batch: Optional[Any] = None
        # uint8 pixel -> detector input, same as (pixel - mean) / std
        self._det_lut = (
            (np.arange(256, dtype=np.float32) - self._det_model.input_mean) / self._det_model.input_std
        ).astype(np.float32)

        self.active_providers = self._inspect_active_providers()
        self.using_gpu = any("CUDAExecutionProvider" in p for p in self.active_providers.values())
        logger.info(
            "Loaded local model '%s' (det_size=%dx%d, vram_cap=%dMB, cpu_threads=%d) | Active providers: %s",
            self.model_path.name,
            det_size,
            det_size,
            vram_limit_mb,
            sess_options.intra_op_num_threads,
            self.active_providers,
        )

        # Warm up with a blank 16:9 picture and blank faces to eliminate first-frame lag
        if self.using_gpu:
            self._detect(np.zeros((1080, 1920, 3), dtype=np.uint8))
            if self._rec_model is not None:
                blank = np.zeros((112, 112, 3), dtype=np.uint8)
                self._embed([blank])
                try:
                    self._rec_batch = ort.InferenceSession(self._rec_model.model_file, **self._session_args)
                    self._embed([blank] * RECOGNITION_BATCH)
                except Exception as exc:
                    self._rec_batch = None
                    logger.warning("Crowd mode is off, faces are recognized one by one: %s", exc)

    def _load_models(self) -> dict[str, Any]:
        """Open the three models this program uses, and skip the others in the folder."""
        # Imported here because it takes seconds: the console window can open meanwhile
        from insightface.model_zoo import model_zoo

        ort.set_default_logger_severity(3)
        wanted = ("detection", "recognition", "landmark_2d_106")
        models: dict[str, Any] = {}
        for path in sorted(self.model_path.glob("*.onnx")):
            if path.name in UNUSED_MODEL_FILES:
                continue
            if "detection" in models and path.stem.endswith("_fp16"):
                continue  # Lower-precision copy of the detector
            model = model_zoo.get_model(str(path), **self._session_args)
            if model is not None and model.taskname in wanted and model.taskname not in models:
                models[model.taskname] = model
            if len(models) == len(wanted):
                break
        if "detection" not in models:
            raise FileNotFoundError(f"No face detection model found in {self.model_path}")
        return models

    def _inspect_active_providers(self) -> dict[str, list[str]]:
        info: dict[str, list[str]] = {}
        for taskname, model in self._models.items():
            sess = getattr(model, "session", None)
            if sess is not None and hasattr(sess, "get_providers"):
                info[taskname] = list(sess.get_providers())
        return info

    def _detector_for(self, shape: tuple[int, int]) -> Optional[Any]:
        """Session kept for one (height, width) input, or None when there are too many shapes."""
        if not self.using_gpu:
            return self._det_model.session  # Only CUDA re-tunes itself
        session = self._det_sessions.get(shape)
        if session is None and len(self._det_sessions) < MAX_DETECTOR_SHAPES:
            session = self._det_spare or ort.InferenceSession(self._det_model.model_file, **self._session_args)
            self._det_spare = None
            self._det_sessions[shape] = session
        return session

    def _detect(self, frame: np.ndarray, max_faces: int = 0) -> tuple[np.ndarray, np.ndarray]:
        """
        Find faces. Returns (N, 5) boxes with scores and (N, 5, 2) keypoints, best first.
        Same as InsightFace's detector, except that the picture is not padded to a square:
        searching the black bars of a 16:9 picture takes 40% of the work and finds nothing.
        """
        det = self._det_model
        if det.static_input_size is not None or not det.use_kps:
            boxes, kps = det.detect(frame, max_num=max_faces, metric="default")
            return boxes, (np.empty((0, 5, 2), np.float32) if kps is None else kps)

        h, w = frame.shape[:2]
        size = det.input_size[0]
        if h > w:
            new_h, new_w = size, max(1, int(size / (h / w)))
        else:
            new_w, new_h = size, max(1, int(size * (h / w)))
        scale = new_h / h
        in_h, in_w = -(-new_h // 32) * 32, -(-new_w // 32) * 32  # The network needs multiples of 32
        session = self._detector_for((in_h, in_w))
        if session is None:
            return det.detect(frame, max_num=max_faces, metric="default")

        canvas = np.zeros((in_h, in_w, 3), dtype=np.uint8)
        canvas[:new_h, :new_w] = cv2.resize(frame, (new_w, new_h))
        blob = np.empty((1, 3, in_h, in_w), dtype=np.float32)
        for channel in range(3):  # BGR -> RGB
            cv2.LUT(cv2.extractChannel(canvas, 2 - channel), self._det_lut, blob[0, channel])
        outputs = session.run(det.output_names, {det.input_name: blob})

        boxes_list, kps_list = [], []
        for i, stride in enumerate(det._feat_stride_fpn):
            scores = outputs[i].reshape(-1)
            hits = np.flatnonzero(scores >= det.det_thresh)
            if not hits.size:
                continue
            rows, cols = np.divmod(hits // det._num_anchors, in_w // stride)
            centers = np.column_stack((cols, rows)).astype(np.float32) * stride
            reach = outputs[i + det.fmc].reshape(-1, 4)[hits] * stride
            points = outputs[i + det.fmc * 2].reshape(-1, 5, 2)[hits] * stride
            corners = np.hstack((centers - reach[:, :2], centers + reach[:, 2:])) / scale
            boxes_list.append(np.hstack((corners, scores[hits, None])))
            kps_list.append((points + centers[:, None]) / scale)
        if not boxes_list:
            return np.empty((0, 5), np.float32), np.empty((0, 5, 2), np.float32)

        boxes = np.vstack(boxes_list).astype(np.float32)
        kps = np.vstack(kps_list)
        order = np.argsort(-boxes[:, 4], kind="stable")
        boxes, kps = boxes[order], kps[order]
        keep = det.nms(boxes)
        boxes, kps = boxes[keep], kps[keep]
        if 0 < max_faces < len(boxes):
            # Prefer large faces near the center
            sides = boxes[:, 2:4] - boxes[:, :2]
            offset = (boxes[:, :2] + boxes[:, 2:4]) / 2 - (w // 2, h // 2)
            best = np.argsort(sides.prod(axis=1) - 2.0 * (offset**2).sum(axis=1))[::-1][:max_faces]
            boxes, kps = boxes[best], kps[best]
        return boxes, kps

    def _embed(self, crops: list[np.ndarray]) -> np.ndarray:
        """Turn aligned 112x112 faces into (N, 512) vectors. Crowds run in batches of a fixed size."""
        model = self._rec_model
        results: list[np.ndarray] = []
        start = 0
        while start < len(crops):
            group = crops[start : start + RECOGNITION_BATCH]
            if self._rec_batch is None or len(group) < RECOGNITION_BATCH - 1:
                # One or two faces are faster one by one
                results.append(model.get_feat(group[0]))
                start += 1
                continue
            padded = group + [group[-1]] * (RECOGNITION_BATCH - len(group))
            blob = cv2.dnn.blobFromImages(
                padded, 1.0 / model.input_std, model.input_size, (model.input_mean,) * 3, swapRB=True
            )
            vectors = self._rec_batch.run(model.output_names, {model.input_name: blob})[0]
            results.append(vectors[: len(group)])
            start += len(group)
        return np.vstack(results)

    def analyze(
        self,
        frame: np.ndarray,
        vault: Optional[EncryptedFaceVault] = None,
        threshold: float = DEFAULT_SIM_THRESHOLD,
        margin: float = DEFAULT_MARGIN_THRESHOLD,
        max_faces: int = 0,
        include_landmarks: bool = False,
    ) -> list[DetectedFace]:
        """
        Run local detection + embedding extraction + optional vault matching.
        Set include_landmarks=True during live registration for 106-pt eye-blink & 3D liveness;
        leave False during CCTV monitoring for maximum GPU FPS.
        """
        if self._rec_model is None:
            return []
        bboxes, kpss = self._detect(frame, max_faces)
        if bboxes.shape[0] == 0:
            return []
        embeddings = self._embed([align_face(frame, kps) for kps in kpss])

        results: list[DetectedFace] = []
        for i in range(bboxes.shape[0]):
            bbox = bboxes[i, 0:4]
            det_score = float(bboxes[i, 4])
            kps = kpss[i]
            lmk_106: Optional[np.ndarray] = None
            if include_landmarks and self._lmk_model is not None:
                from insightface.app.common import Face as InsightFaceObj

                face_obj = InsightFaceObj(bbox=bbox, kps=kps, det_score=det_score)
                lmk_106 = np.asarray(self._lmk_model.get(frame, face_obj), dtype=np.float32)

            emb = l2_normalize(embeddings[i])
            name, sim, rec = ("Unknown", 0.0, None)
            if vault is not None:
                name, sim, rec = vault.match_record(emb, threshold=threshold, margin=margin)
            results.append(
                DetectedFace(
                    bbox=np.asarray(bbox, dtype=np.float32),
                    det_score=det_score,
                    kps=np.asarray(kps, dtype=np.float32),
                    embedding=emb,
                    name=name,
                    similarity=sim,
                    student_id=rec.student_id if rec else "",
                    first_name=rec.first_name if rec else "",
                    last_name=rec.last_name if rec else "",
                    landmark_2d_106=lmk_106,
                )
            )
        return results

    @staticmethod
    def identify(
        faces: list[DetectedFace],
        vault: EncryptedFaceVault,
        threshold: float = DEFAULT_SIM_THRESHOLD,
        margin: float = DEFAULT_MARGIN_THRESHOLD,
    ) -> list[DetectedFace]:
        """Name already analyzed faces, so a vault lock need not cover GPU inference."""
        for face in faces:
            face.name, face.similarity, rec = vault.match_record(face.embedding, threshold, margin)
            face.student_id = rec.student_id if rec else ""
            face.first_name = rec.first_name if rec else ""
            face.last_name = rec.last_name if rec else ""
        return faces


# ---------------------------------------------------------------------------
# Threaded Low-Latency Camera Capture & Temporal Smoothing (CPU/GPU Pipeline)
# ---------------------------------------------------------------------------
class ThreadedCamera:
    """
    Dedicated CPU capture thread so frame decoding never blocks GPU inference.
    Always serves the freshest frame (zero queue buildup / zero lag).
    Supports:
      - High-resolution USB webcams (including 4K 3840x2160 via MJPG on Windows)
      - Local LAN RTSP/RTSPS CCTV streams with automatic exponential-backoff reconnect
    The capture handle belongs to the capture thread, which also releases it.
    """

    USB_LOST_SEC = 3.0  # A webcam that delivers nothing for this long counts as unplugged

    def __init__(
        self,
        source: int | str = 0,
        width: int = 1280,
        height: int = 720,
        fps: int = 30,
        use_mjpg: bool = True,
        name: str = "Camera",
        auto_reconnect: bool = True,
        open_async: bool = False,
    ) -> None:
        self.source = source
        self.safe_source = redact_stream_url(source)
        self.name = name
        self.width = width
        self.height = height
        self.fps = fps
        self.use_mjpg = use_mjpg
        self.auto_reconnect = auto_reconnect
        self.is_rtsp = isinstance(source, str) and source.lower().startswith(("rtsp://", "rtsps://"))

        self._lock = threading.Lock()
        self._frame: Optional[np.ndarray] = None
        self._frame_id = 0
        self._connected = False
        self._stop_event = threading.Event()
        self.cap: Optional[cv2.VideoCapture] = None
        self.actual_resolution: tuple[int, int] = (width, height)

        # open_async: open in the capture thread, so one slow camera cannot hold up the others
        if not open_async and not self._open_capture() and not self.is_rtsp:
            raise RuntimeError(f"Could not open video source [{self.name}]: {self.safe_source}")

        self._first_attempt = open_async
        self._thread = threading.Thread(target=self._reader_loop, name=f"cap-{name}", daemon=True)
        self._thread.start()

    def _open_capture(self) -> bool:
        if self.cap is not None:
            try:
                self.cap.release()
            except Exception:
                pass
            self.cap = None

        if isinstance(self.source, int):
            backend = cv2.CAP_DSHOW if os.name == "nt" else cv2.CAP_ANY
            cap = cv2.VideoCapture(self.source, backend)
            if not cap.isOpened():
                cap = cv2.VideoCapture(self.source)
            if cap.isOpened():
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                if self.use_mjpg:
                    # MJPG unlocks 30 FPS on 4K USB webcams instead of 5 FPS raw YUY2
                    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.width)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.height)
                cap.set(cv2.CAP_PROP_FPS, self.fps)
        elif self.is_rtsp:
            cap = cv2.VideoCapture(
                self.source,
                cv2.CAP_FFMPEG,
                [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000],
            )
            if cap.isOpened():
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        else:
            cap = cv2.VideoCapture(self.source)

        if cap.isOpened():
            self.cap = cap
            aw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            ah = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            self.actual_resolution = (aw or self.width, ah or self.height)
            self._connected = True
            logger.info(
                "Connected [%s] (%s) at %dx%d",
                self.name,
                self.safe_source,
                self.actual_resolution[0],
                self.actual_resolution[1],
            )
            return True

        self._connected = False
        return False

    def _drop_connection(self) -> None:
        """Mark the source offline and forget its last frame, so nothing stale is shown."""
        self._connected = False
        with self._lock:
            self._frame = None

    def _reader_loop(self) -> None:
        try:
            self._read_until_stopped()
        except Exception as exc:
            logger.warning("Capture thread for [%s] ended: %s", self.name, exc)
        finally:
            self._drop_connection()
            if self.cap is not None:
                self.cap.release()

    def _read_until_stopped(self) -> None:
        backoff = 1.0
        consecutive_failures = 0
        last_good = time.monotonic()
        is_file = isinstance(self.source, str) and not self.is_rtsp
        next_due = 0.0
        while not self._stop_event.is_set():
            if self.cap is None or not self._connected:
                if self._first_attempt:
                    self._first_attempt = False
                elif not self.auto_reconnect:
                    break
                else:
                    logger.warning("Reconnecting [%s] (%s) in %.1fs...", self.name, self.safe_source, backoff)
                    if self._stop_event.wait(backoff):
                        break
                if self._open_capture():
                    consecutive_failures = 0
                    last_good = time.monotonic()
                else:
                    backoff = min(10.0, backoff * 1.8)
                continue

            ok, frame = self.cap.read()
            if not ok or frame is None:
                consecutive_failures += 1
                if self.is_rtsp:
                    lost = consecutive_failures >= 15
                elif is_file:
                    # Loop local test video files seamlessly
                    self.cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    lost = consecutive_failures >= 100
                else:
                    lost = (time.monotonic() - last_good) >= self.USB_LOST_SEC
                if lost:
                    logger.warning("Lost stream [%s] (%s).", self.name, self.safe_source)
                    self._drop_connection()
                self._stop_event.wait(0.015)
                continue

            consecutive_failures = 0
            backoff = 1.0
            last_good = time.monotonic()
            with self._lock:
                self._frame = frame
                self._frame_id += 1

            if is_file:
                # Play files at their own speed instead of as fast as the CPU can decode
                file_fps = self.cap.get(cv2.CAP_PROP_FPS)
                period = 1.0 / file_fps if 1.0 <= file_fps <= 240.0 else 1.0 / 30.0
                next_due = max(next_due + period, last_good)
                self._stop_event.wait(max(0.0, next_due - time.monotonic()))

    @property
    def connected(self) -> bool:
        return self._connected

    def read(self, last_id: int = -1) -> tuple[int, Optional[np.ndarray]]:
        """
        Return (frame_id, newest frame), or (frame_id, None) if last_id is still the newest.
        The frame is shared, not copied: every capture allocates a new array, and callers
        must not draw on it.
        """
        with self._lock:
            if self._frame is None:
                return 0, None
            return self._frame_id, None if self._frame_id == last_id else self._frame

    def request_close(self) -> None:
        """Ask the capture thread to stop without waiting for it."""
        self._stop_event.set()

    def close(self) -> None:
        self.request_close()
        self._thread.join(timeout=2.0)


class TemporalIdentityFilter:
    """
    Requires an identity to appear consistently across recent frames before
    confirming it on screen, reducing single-frame flickers and false positives.
    """

    def __init__(self, window: int = 4, min_votes: int = 2) -> None:
        self.window = window
        self.min_votes = min_votes
        self._tracks: list[dict[str, Any]] = []

    @staticmethod
    def _center(bbox: np.ndarray) -> np.ndarray:
        return (bbox[:2] + bbox[2:4]) * 0.5

    @staticmethod
    def _iou(a: np.ndarray, b: np.ndarray) -> float:
        x1 = max(float(a[0]), float(b[0]))
        y1 = max(float(a[1]), float(b[1]))
        x2 = min(float(a[2]), float(b[2]))
        y2 = min(float(a[3]), float(b[3]))
        inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        area_a = max(0.0, float(a[2] - a[0])) * max(0.0, float(a[3] - a[1]))
        area_b = max(0.0, float(b[2] - b[0])) * max(0.0, float(b[3] - b[1]))
        union = area_a + area_b - inter
        return inter / union if union > 1e-6 else 0.0

    @staticmethod
    def _predict(track: dict[str, Any], now: float) -> np.ndarray:
        """Where this track's box should be now if the person kept moving."""
        return track["bbox"] + track["velocity"] * (now - track["ts"])

    def update(self, faces: list[DetectedFace], frame_ts: Optional[float] = None) -> list[DetectedFace]:
        """Pass frame_ts (time.monotonic() at capture) for accurate motion estimates."""
        now = time.monotonic() if frame_ts is None else frame_ts
        # Drop stale tracks older than 1.5s
        self._tracks = [t for t in self._tracks if (now - t["ts"]) < 1.5]

        # Pair each face with one track, best overlap first. Two neighbouring faces must
        # never share a track, or one person's name could be shown on the other.
        pairs = sorted(
            (
                (self._iou(face.bbox, self._predict(tr, now)), fi, ti)
                for fi, face in enumerate(faces)
                for ti, tr in enumerate(self._tracks)
            ),
            reverse=True,
        )
        matched: dict[int, dict[str, Any]] = {}
        used: set[int] = set()
        for iou, fi, ti in pairs:
            if iou <= 0.25:
                break
            if fi not in matched and ti not in used:
                matched[fi] = self._tracks[ti]
                used.add(ti)

        for fi, face in enumerate(faces):
            best_track = matched.get(fi)
            if best_track is None:
                best_track = {
                    "bbox": face.bbox.copy(),
                    "center": self._center(face.bbox),
                    "velocity": np.zeros(4, dtype=np.float32),
                    "history": deque(maxlen=self.window),
                    "ts": now,
                }
                self._tracks.append(best_track)
            else:
                dt = now - best_track["ts"]
                center = self._center(face.bbox)
                if dt > 1e-3:
                    speed = (center - best_track["center"]) / dt
                    # Ignore detector jitter on people who stand still
                    if float(np.hypot(*speed)) < 0.15 * float(face.bbox[2] - face.bbox[0]):
                        speed = np.zeros(2, dtype=np.float32)
                    best_track["velocity"] = 0.4 * best_track["velocity"] + 0.6 * np.tile(speed, 2)
                # Smooth bounding box jitter (EMA) around the predicted position, so the
                # box does not trail behind someone who walks
                best_track["bbox"] = 0.65 * face.bbox + 0.35 * self._predict(best_track, now)
                best_track["center"] = center
                best_track["ts"] = now
            face.velocity = best_track["velocity"]

            best_track["history"].append(
                (face.name, face.student_id, face.first_name, face.last_name, face.similarity)
            )
            face.bbox = best_track["bbox"].copy()

            # Majority vote excluding "Unknown"
            votes: dict[str, int] = {}
            meta_map: dict[str, tuple[str, str, str, float]] = {}
            for label, sid, fn, ln, sim in best_track["history"]:
                if label != "Unknown":
                    votes[label] = votes.get(label, 0) + 1
                    meta_map[label] = (sid, fn, ln, sim)

            if votes:
                top_label, count = max(votes.items(), key=lambda kv: kv[1])
                if count >= self.min_votes:
                    face.name = top_label
                    # The score shown must belong to the name shown, not to this one frame
                    face.student_id, face.first_name, face.last_name, face.similarity = meta_map[top_label]
                else:
                    face.name = "Verifying..."
                    face.student_id = ""
                    face.first_name = ""
                    face.last_name = ""
            else:
                face.name = "Unknown"
                face.student_id = ""
                face.first_name = ""
                face.last_name = ""
        return faces


# ---------------------------------------------------------------------------
# Local Audit Logging (Metadata Only — Never Stores Images or Embeddings)
# ---------------------------------------------------------------------------
class LocalAuditLogger:
    def __init__(self, log_path: Path = DEFAULT_AUDIT_LOG, cooldown_sec: float = 5.0) -> None:
        self.log_path = log_path
        self.cooldown_sec = cooldown_sec
        self._last_logged: dict[str, float] = {}
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        self._acl_done = False

    def log_event(self, event: str, identity: str, score: float, extra: Optional[dict[str, Any]] = None) -> None:
        now = time.monotonic()
        cam_tag = extra.get("camera", "") if extra else ""
        key = f"{event}:{cam_tag}:{identity}"
        last = self._last_logged.get(key)
        if last is not None and (now - last) < self.cooldown_sec:
            return
        self._last_logged[key] = now
        entry: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "event": event,
            "identity": identity,
            "similarity": round(float(score), 4),
        }
        if extra:
            entry.update(extra)
        with self.log_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, separators=(",", ":")) + "\n")
        if not self._acl_done:
            # Starts a Windows program (~25 ms), so once per run instead of once per entry
            restrict_file_permissions(self.log_path)
            self._acl_done = True


# ---------------------------------------------------------------------------
# Visualization Helpers
# ---------------------------------------------------------------------------
def _shade_box(canvas: np.ndarray, x1: int, y1: int, x2: int, y2: int) -> None:
    """Blend a dark HUD background into one region (not the whole frame)."""
    roi = canvas[y1 : y2 + 1, x1 : x2 + 1]
    if roi.size:
        cv2.addWeighted(np.full_like(roi, 15), 0.72, roi, 0.28, 0, roi)


def scale_faces(faces: list[DetectedFace], scale: float) -> list[DetectedFace]:
    """Copy faces with their boxes scaled to a resized frame."""
    if scale == 1.0:
        return faces
    return [replace(f, bbox=f.bbox * scale) for f in faces]


def advance_faces(faces: list[DetectedFace], seconds: float) -> list[DetectedFace]:
    """Move boxes along with their owners when drawing on a newer frame than the analyzed one."""
    return [f if f.velocity is None else replace(f, bbox=f.bbox + f.velocity * seconds) for f in faces]


def render_preview(
    frame: np.ndarray, faces: list[DetectedFace], max_width: int, max_height: int = 0, **draw_options: Any
) -> np.ndarray:
    """
    Resize first, then draw. Much cheaper than annotating the full camera frame, and
    labels stay readable in a small view. Never modifies the input frame.
    """
    small, scale = fit_frame(frame, max_width, max_height)
    return draw_faces(small, scale_faces(faces, scale), in_place=small is not frame, **draw_options)


def draw_faces(
    frame: np.ndarray,
    faces: list[DetectedFace],
    blur_unknown: bool = False,
    fps: Optional[float] = None,
    device_label: str = "",
    camera_label: str = "",
    in_place: bool = False,
) -> np.ndarray:
    canvas = frame if in_place else frame.copy()
    h, w = canvas.shape[:2]
    # Scale strokes & fonts proportionally so 4K frames remain crisp after display scaling
    ui_scale = max(1.0, w / 1280.0)
    box_thick = max(2, int(round(2 * ui_scale)))
    font_scale = 0.58 * ui_scale
    font_thick = max(2, int(round(2 * ui_scale)))

    for face in faces:
        x1, y1, x2, y2 = [int(round(v)) for v in face.bbox]
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w - 1, x2), min(h - 1, y2)

        is_known = face.name not in ("Unknown", "Verifying...")
        if blur_unknown and not is_known and x2 > x1 and y2 > y1:
            roi = canvas[y1:y2, x1:x2]
            k = max(21, ((x2 - x1) // 3) | 1)
            canvas[y1:y2, x1:x2] = cv2.GaussianBlur(roi, (k, k), 0)

        if is_known:
            color = (138, 195, 76)    # Toned emerald #4cc38a (BGR)
            label = f"{face.name}  {face.similarity * 100:.1f}%"
        elif face.name == "Verifying...":
            color = (59, 169, 229)    # Toned amber #e5a93b (BGR)
            label = "Verifying"
        else:
            color = (77, 72, 229)     # Toned red #e5484d (BGR)
            label = f"Unknown  {face.det_score * 100:.0f}%"

        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, box_thick)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, font_thick)
        pad = int(round(6 * ui_scale))
        ty = max(th + pad * 2, y1 - pad)
        cv2.rectangle(canvas, (x1, ty - th - pad), (x1 + tw + pad * 2, ty + pad // 2), color, -1)
        cv2.putText(
            canvas,
            label,
            (x1 + pad, ty - pad // 3),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            (15, 15, 16) if (is_known or face.name == "Verifying...") else (245, 245, 245),
            font_thick,
            cv2.LINE_AA,
        )

    if fps is not None or camera_label:
        parts = []
        if camera_label:
            parts.append(camera_label)
        if device_label:
            parts.append(device_label)
        if fps is not None:
            parts.append(f"{fps:.1f} fps")
        parts.append(f"{len(faces)} face{'s' if len(faces) != 1 else ''}")
        if blur_unknown:
            parts.append("Blur active")
        hud = "  |  ".join(parts)
        hud_scale = 0.48 * ui_scale
        hud_thick = max(1, int(round(1.3 * ui_scale)))
        (hw, hh), _ = cv2.getTextSize(hud, cv2.FONT_HERSHEY_SIMPLEX, hud_scale, hud_thick)
        pad = int(round(8 * ui_scale))
        _shade_box(canvas, pad, pad, pad * 3 + hw, pad * 3 + hh)
        cv2.putText(
            canvas,
            hud,
            (pad * 2, pad * 2 + hh),
            cv2.FONT_HERSHEY_SIMPLEX,
            hud_scale,
            (237, 237, 237),
            hud_thick,
            cv2.LINE_AA,
        )
    return canvas


def make_offline_tile(width: int, height: int, camera_name: str, detail: str = "Reconnecting to local stream") -> np.ndarray:
    """Render a clean matte graphite placeholder tile when one CCTV stream is offline."""
    tile = np.full((height, width, 3), 18, dtype=np.uint8)
    cv2.putText(tile, camera_name, (24, height // 2 - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (237, 237, 237), 1, cv2.LINE_AA)
    cv2.putText(tile, detail, (24, height // 2 + 22), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (161, 161, 166), 1, cv2.LINE_AA)
    return tile


# ---------------------------------------------------------------------------
# CLI Commands
# ---------------------------------------------------------------------------
def get_passphrase_if_requested(args: argparse.Namespace) -> Optional[str]:
    if not getattr(args, "passphrase", False):
        return None
    env_pw = os.environ.get("FACE_VAULT_PASSPHRASE")
    if env_pw:
        return env_pw
    pw = getpass.getpass("Vault passphrase: ")
    if not pw:
        raise ValueError("Passphrase cannot be empty.")
    return pw


def build_engine_from_args(args: argparse.Namespace) -> LocalFaceEngine:
    manifest = Path(args.manifest) if getattr(args, "verify_models", False) else None
    return LocalFaceEngine(
        model_name=args.model,
        model_dir=args.model_dir,
        use_gpu=not args.cpu,
        vram_limit_mb=args.vram_mb,
        det_size=args.det_size,
        det_thresh=args.det_thresh,
        cpu_threads=args.cpu_threads,
        verify_manifest=manifest,
    )


def cmd_enroll(args: argparse.Namespace) -> int:
    first_name = sanitize_person_name(args.first_name, "First Name")
    last_name = sanitize_person_name(args.last_name, "Last Name")
    student_id = sanitize_student_id(args.student_id)
    display_label = f"{first_name} {last_name} ({student_id})"

    image_paths = [validate_image_path(p) for p in args.image]
    engine = build_engine_from_args(args)
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )

    enrolled = 0
    for img_path in image_paths:
        img = read_image_unicode(img_path)
        faces = engine.analyze(img)
        if len(faces) == 0:
            logger.warning("Skipping %s: no face detected.", img_path.name)
            continue
        if len(faces) > 1:
            logger.warning(
                "Skipping %s: %d faces detected (enrollment requires exactly 1 face).",
                img_path.name,
                len(faces),
            )
            continue

        face = faces[0]
        bw = float(face.bbox[2] - face.bbox[0])
        bh = float(face.bbox[3] - face.bbox[1])
        sharp = face_sharpness(img, face.bbox)
        if min(bw, bh) < MIN_FACE_SIZE_PX and not args.force:
            logger.warning(
                "Skipping %s: face too small (%.0fx%.0f px < %d px). Use --force to override.",
                img_path.name,
                bw,
                bh,
                MIN_FACE_SIZE_PX,
            )
            continue
        if sharp < MIN_SHARPNESS_LAPLACIAN and not args.force:
            logger.warning(
                "Skipping %s: face too blurry (sharpness=%.1f < %.1f). Use --force to override.",
                img_path.name,
                sharp,
                MIN_SHARPNESS_LAPLACIAN,
            )
            continue

        total = vault.add_embedding(first_name, last_name, student_id, face.embedding)
        enrolled += 1
        logger.info(
            "Enrolled '%s' from %s (det=%.2f, sharpness=%.1f, total_samples=%d)",
            display_label,
            img_path.name,
            face.det_score,
            sharp,
            total,
        )

    if enrolled == 0:
        logger.error("No valid face samples were enrolled.")
        return 1
    logger.info("Encrypted vault saved securely to: %s", vault.vault_file)
    return 0


ENROLL_POSE_PROMPTS = [
    "Look straight at the camera",
    "Turn head slightly LEFT (15-20 deg)",
    "Turn head slightly RIGHT (15-20 deg)",
    "Tilt chin slightly DOWN (matches high CCTV angle)",
    "Natural expression / slight angle",
]


@dataclass
class FrameQualityReport:
    accepted: bool
    score: float            # 0..100 composite biometric quality score
    reason: str
    sharpness: float = 0.0
    brightness: float = 0.0
    contrast: float = 0.0
    roll_deg: float = 0.0
    yaw_ratio: float = 0.0
    center_dist: float = 1.0
    face_size: float = 0.0


def select_center_registration_face(
    faces: list[DetectedFace],
    frame_shape: tuple[int, ...],
    max_center_dist: float = 0.45,
) -> tuple[Optional[DetectedFace], list[DetectedFace]]:
    """
    When multiple faces appear during registration, prioritize the person closest
    to the center of the frame (with a mild foreground-size tie-breaker) and ignore
    off-center / background bystanders.
    """
    if not faces:
        return None, []

    h, w = frame_shape[:2]
    cx_frame, cy_frame = w * 0.5, h * 0.5
    half_w, half_h = max(1.0, w * 0.5), max(1.0, h * 0.5)

    areas = [
        max(1.0, float(f.bbox[2] - f.bbox[0])) * max(1.0, float(f.bbox[3] - f.bbox[1]))
        for f in faces
    ]
    max_area = max(areas)

    best_idx: Optional[int] = None
    best_cost = float("inf")

    for idx, (face, area) in enumerate(zip(faces, areas)):
        bw = float(face.bbox[2] - face.bbox[0])
        bh = float(face.bbox[3] - face.bbox[1])
        if min(bw, bh) < MIN_FACE_SIZE_PX * 0.75:
            continue
        fx = float(face.bbox[0] + face.bbox[2]) * 0.5
        fy = float(face.bbox[1] + face.bbox[3]) * 0.5
        dx = (fx - cx_frame) / half_w
        dy = (fy - cy_frame) / half_h
        dist = float(np.hypot(dx, dy))
        if dist > max_center_dist:
            continue
        # Center proximity dominates; foreground face area breaks ties cleanly
        rel_size = min(1.0, area / max_area)
        cost = dist - 0.14 * rel_size
        if cost < best_cost:
            best_cost = cost
            best_idx = idx

    if best_idx is None:
        return None, list(faces)

    primary = faces[best_idx]
    ignored = [f for i, f in enumerate(faces) if i != best_idx]
    return primary, ignored


def assess_enrollment_frame(
    frame: np.ndarray,
    face: DetectedFace,
    existing_embeddings: Optional[list[np.ndarray]] = None,
) -> FrameQualityReport:
    """
    Evaluate a candidate registration frame across confidence, resolution, sharpness,
    lighting/contrast, head roll/yaw geometry, centering, and intra-session identity
    consistency to automatically select the lowest-error frames.
    """
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in face.bbox]
    bw, bh = max(1.0, x2 - x1), max(1.0, y2 - y1)
    min_side = min(bw, bh)

    fx, fy = (x1 + x2) * 0.5, (y1 + y2) * 0.5
    center_dist = float(np.hypot((fx - w * 0.5) / max(1.0, w * 0.5), (fy - h * 0.5) / max(1.0, h * 0.5)))

    # 1. Border clipping check
    margin_px = 6.0
    if x1 < margin_px or y1 < margin_px or x2 > (w - margin_px) or y2 > (h - margin_px):
        return FrameQualityReport(False, 10.0, "Keep entire face inside the frame", center_dist=center_dist, face_size=min_side)

    # 2. Detector confidence & minimum face size
    if face.det_score < ENROLL_MIN_DET_SCORE:
        return FrameQualityReport(
            False, 20.0, f"Low face confidence ({face.det_score * 100:.0f}%) — face camera clearly",
            center_dist=center_dist, face_size=min_side,
        )
    if min_side < MIN_FACE_SIZE_PX:
        return FrameQualityReport(
            False, 25.0, f"Move closer ({bw:.0f}x{bh:.0f}px < {MIN_FACE_SIZE_PX}px)",
            center_dist=center_dist, face_size=min_side,
        )

    # 3. Crop luminance, contrast & scale-normalized sharpness
    ix1, iy1 = max(0, int(round(x1))), max(0, int(round(y1)))
    ix2, iy2 = min(w, int(round(x2))), min(h, int(round(y2)))
    crop = frame[iy1:iy2, ix1:ix2]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    brightness = float(np.mean(gray))
    contrast = float(np.std(gray))
    sharpness = face_sharpness(frame, face.bbox)

    if sharpness < MIN_SHARPNESS_LAPLACIAN:
        return FrameQualityReport(
            False, 30.0, f"Hold still — frame slightly blurry (sharpness {sharpness:.0f})",
            sharpness=sharpness, brightness=brightness, contrast=contrast, center_dist=center_dist, face_size=min_side,
        )
    if brightness < 45.0:
        return FrameQualityReport(
            False, 32.0, "Lighting too dark — face a light source",
            sharpness=sharpness, brightness=brightness, contrast=contrast, center_dist=center_dist, face_size=min_side,
        )
    if brightness > 228.0:
        return FrameQualityReport(
            False, 32.0, "Face overexposed — reduce direct glare",
            sharpness=sharpness, brightness=brightness, contrast=contrast, center_dist=center_dist, face_size=min_side,
        )
    if contrast < 18.0:
        return FrameQualityReport(
            False, 35.0, "Low facial contrast — improve lighting",
            sharpness=sharpness, brightness=brightness, contrast=contrast, center_dist=center_dist, face_size=min_side,
        )

    # 4. Landmark pose geometry check (eye roll & yaw sanity from 5 keypoints)
    roll_deg = 0.0
    yaw_ratio = 0.0
    if face.kps is not None and face.kps.shape == (5, 2):
        left_eye, right_eye, nose = face.kps[0], face.kps[1], face.kps[2]
        eye_dx = float(right_eye[0] - left_eye[0])
        eye_dy = float(right_eye[1] - left_eye[1])
        eye_dist = max(1.0, float(np.hypot(eye_dx, eye_dy)))
        roll_deg = float(np.degrees(np.arctan2(eye_dy, eye_dx)))
        eye_mid_x = 0.5 * float(left_eye[0] + right_eye[0])
        yaw_ratio = abs(float(nose[0]) - eye_mid_x) / eye_dist

        if abs(roll_deg) > 22.0:
            return FrameQualityReport(
                False, 38.0, f"Keep head upright (tilted {roll_deg:+.0f} deg)",
                sharpness=sharpness, brightness=brightness, contrast=contrast,
                roll_deg=roll_deg, yaw_ratio=yaw_ratio, center_dist=center_dist, face_size=min_side,
            )
        if yaw_ratio > 0.48:
            return FrameQualityReport(
                False, 40.0, "Face turned too far sideways — turn slightly toward camera",
                sharpness=sharpness, brightness=brightness, contrast=contrast,
                roll_deg=roll_deg, yaw_ratio=yaw_ratio, center_dist=center_dist, face_size=min_side,
            )

    # 5. Anti-person-swap consistency check against earlier samples in this session
    if existing_embeddings:
        sims = [float(np.dot(face.embedding, prev)) for prev in existing_embeddings]
        if max(sims) < 0.42:
            return FrameQualityReport(
                False, 0.0, "Different person detected in center — ignoring to prevent mix-up",
                sharpness=sharpness, brightness=brightness, contrast=contrast,
                roll_deg=roll_deg, yaw_ratio=yaw_ratio, center_dist=center_dist, face_size=min_side,
            )

    # 6. Composite Biometric Quality Score (0..100)
    det_pts = min(1.0, max(0.0, (face.det_score - 0.65) / 0.28)) * 25.0
    sharp_pts = min(1.0, max(0.0, (sharpness - MIN_SHARPNESS_LAPLACIAN) / 140.0)) * 30.0
    # Ideal mid-tone face luminance around ~130
    light_pts = max(0.0, 1.0 - abs(brightness - 130.0) / 95.0) * 10.0 + min(1.0, contrast / 55.0) * 5.0
    center_pts = max(0.0, 1.0 - center_dist / 0.45) * 15.0
    pose_pts = max(0.0, 1.0 - abs(roll_deg) / 22.0) * 8.0 + max(0.0, 1.0 - yaw_ratio / 0.48) * 7.0
    score = round(det_pts + sharp_pts + light_pts + center_pts + pose_pts, 1)

    accepted = score >= RECOMMENDED_QUALITY_SCORE
    reason = (
        f"Recommended frame (Quality {score:.0f}/100 | Sharp {sharpness:.0f})"
        if accepted
        else f"Waiting for sharper/clearer frame (Quality {score:.0f}/100)"
    )
    return FrameQualityReport(
        accepted=accepted,
        score=score,
        reason=reason,
        sharpness=sharpness,
        brightness=brightness,
        contrast=contrast,
        roll_deg=roll_deg,
        yaw_ratio=yaw_ratio,
        center_dist=center_dist,
        face_size=min_side,
    )


# ---------------------------------------------------------------------------
# 4-Layer Local Anti-Spoofing & Active Liveness Engine (Blocks Photos & Videos)
# ---------------------------------------------------------------------------
LEFT_EYE_106_IDX = [33, 34, 35, 36, 37, 38, 39, 40, 41, 42]
RIGHT_EYE_106_IDX = [87, 88, 89, 90, 91, 92, 93, 94, 95, 96]


@dataclass
class PassiveSpoofReport:
    is_real: bool
    spoof_score: float       # 0.0 (real skin) .. 1.0 (spoof screen/photo)
    reason: str
    moire_score: float = 0.0
    screen_glare_score: float = 0.0
    bezel_score: float = 0.0
    skin_chroma_score: float = 0.0
    static_freeze_score: float = 0.0


@dataclass
class LivenessState:
    is_live_verified: bool
    passive_ok: bool
    head_turn_ok: bool
    blink_ok: bool
    spoof_blocked: bool
    stage: str               # "CENTERING" | "TURN_LEFT" | "TURN_RIGHT" | "BLINK" | "VERIFIED" | "SPOOF_BLOCKED"
    prompt: str              # Clear sentence-case instruction for the student
    spoof_score: float = 0.0
    ear: float = 0.0
    yaw: float = 0.0


def _single_eye_ear(pts: np.ndarray) -> float:
    """Compute rotation-invariant Eye Aspect Ratio (height / width) from an eye landmark cluster."""
    # Find the two farthest points as the horizontal eye axis
    diff = pts[:, None, :] - pts[None, :, :]
    dists = np.hypot(diff[:, :, 0], diff[:, :, 1])
    i, j = np.unravel_index(int(np.argmax(dists)), dists.shape)
    axis = pts[j] - pts[i]
    width = float(np.linalg.norm(axis))
    if width < 1e-4:
        return 0.0
    u = axis / width
    n = np.array([-u[1], u[0]], dtype=np.float32)
    centered = pts - pts[i]
    perp = centered @ n
    height = float(np.max(perp) - np.min(perp))
    return height / width


def compute_eye_aspect_ratio(landmark_2d_106: Optional[np.ndarray]) -> Optional[float]:
    """Compute mean Eye Aspect Ratio across both eyes using local 2d106det landmarks."""
    if landmark_2d_106 is None or landmark_2d_106.shape[0] < 97:
        return None
    left_ear = _single_eye_ear(landmark_2d_106[LEFT_EYE_106_IDX, :2])
    right_ear = _single_eye_ear(landmark_2d_106[RIGHT_EYE_106_IDX, :2])
    if left_ear <= 0.0 or right_ear <= 0.0:
        return None
    return 0.5 * (left_ear + right_ear)


def compute_signed_yaw_ratio(face: DetectedFace) -> float:
    """
    Estimate signed horizontal head yaw from 5-point landmarks.
    Negative = head turned left (in image coords), Positive = head turned right.
    """
    if face.kps is None or face.kps.shape != (5, 2):
        return 0.0
    left_eye, right_eye, nose = face.kps[0], face.kps[1], face.kps[2]
    eye_dist = max(1.0, float(np.hypot(right_eye[0] - left_eye[0], right_eye[1] - left_eye[1])))
    eye_mid_x = 0.5 * float(left_eye[0] + right_eye[0])
    return float(nose[0] - eye_mid_x) / eye_dist


def analyze_passive_anti_spoof(
    frame: np.ndarray,
    face: DetectedFace,
    prev_face_gray: Optional[np.ndarray] = None,
    static_streak: int = 0,
) -> tuple[PassiveSpoofReport, Optional[np.ndarray], int]:
    """
    Passive local presentation-attack detector (100% offline, zero downloads):
      1. 2D FFT high-frequency periodic Moire / screen subpixel grid spikes
      2. Screen glare / blue-cast + YCrCb natural human skin chrominance gamut
      3. Rectangular phone/tablet/paper bezel edges framing the face crop
      4. Temporal static-photo freeze detection across consecutive frames
    """
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = [int(round(v)) for v in face.bbox]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)
    if (x2 - x1) < 40 or (y2 - y1) < 40:
        return PassiveSpoofReport(True, 0.0, "Face too small for spoof check"), None, 0

    crop = frame[y1:y2, x1:x2]
    crop_128 = cv2.resize(crop, (128, 128), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(crop_128, cv2.COLOR_BGR2GRAY)

    # 1. 2D FFT high-frequency periodic screen Moire / scanline spike detection
    # Use native-pixel center crop (no anti-aliasing downscale) so OLED/LCD Moire grids remain intact
    ch, cw = crop.shape[:2]
    if ch >= 128 and cw >= 128:
        cy0, cx0 = (ch - 128) // 2, (cw - 128) // 2
        fft_gray = cv2.cvtColor(crop[cy0 : cy0 + 128, cx0 : cx0 + 128], cv2.COLOR_BGR2GRAY)
    else:
        fft_gray = gray
    win = np.outer(np.hanning(128), np.hanning(128))
    f_mag = np.abs(np.fft.fftshift(np.fft.fft2((fft_gray.astype(np.float32) - np.mean(fft_gray)) * win)))
    yy, xx = np.ogrid[:128, :128]
    rr = np.hypot(xx - 64, yy - 64)
    hf_mask = (rr >= 18) & (rr <= 58)
    hf_vals = f_mag[hf_mask]
    hf_median = float(np.median(hf_vals)) + 1e-6
    hf_max = float(np.max(hf_vals))
    peak_ratio = hf_max / hf_median
    # Real natural skin has smooth radial falloff (peak_ratio ~8-16); periodic LCD/OLED grids spike sharply (>25)
    moire_score = float(np.clip((peak_ratio - 20.0) / 28.0, 0.0, 1.0))

    # 2. Screen specular glare + YCrCb human skin chrominance check
    ycrcb = cv2.cvtColor(crop_128, cv2.COLOR_BGR2YCrCb)
    y_ch, cr_ch, cb_ch = ycrcb[:, :, 0], ycrcb[:, :, 1], ycrcb[:, :, 2]
    specular_frac = float(np.mean(y_ch > 246))
    hsv = cv2.cvtColor(crop_128, cv2.COLOR_BGR2HSV)
    # Screens often show washed-out glare or narrow artificial blue/cyan cast
    b_ch, g_ch, r_ch = crop_128[:, :, 0].astype(np.float32), crop_128[:, :, 1].astype(np.float32), crop_128[:, :, 2].astype(np.float32)
    blue_excess = float(np.mean((b_ch - r_ch) > 28.0))
    screen_glare_score = float(np.clip((specular_frac - 0.06) / 0.14 + max(0.0, blue_excess - 0.22) * 1.4, 0.0, 1.0))

    # Natural skin Cr/Cb chrominance variance (printed/grayscale photos flatten chroma)
    skin_mask = (cr_ch >= 125) & (cr_ch <= 180) & (cb_ch >= 75) & (cb_ch <= 135)
    skin_frac = float(np.mean(skin_mask))
    chroma_std = float(np.std(cr_ch)) + float(np.std(cb_ch))
    skin_chroma_score = 0.0
    if skin_frac < 0.25 or chroma_std < 7.0:
        skin_chroma_score = float(np.clip((0.30 - skin_frac) * 2.5 + max(0.0, 8.0 - chroma_std) * 0.12, 0.0, 1.0))
    if float(np.mean(hsv[:, :, 1])) < 14.0:
        # Grayscale / monochrome printed sheet
        skin_chroma_score = max(skin_chroma_score, 0.85)

    # 3. Rectangular phone/tablet/paper bezel edge concentration around outer ring
    bw, bh = x2 - x1, y2 - y1
    ox1, oy1 = max(0, x1 - int(bw * 0.35)), max(0, y1 - int(bh * 0.35))
    ox2, oy2 = min(w, x2 + int(bw * 0.35)), min(h, y2 + int(bh * 0.35))
    bezel_score = 0.0
    if (ox2 - ox1) > bw + 24 and (oy2 - oy1) > bh + 24:
        outer = cv2.resize(frame[oy1:oy2, ox1:ox2], (160, 160), interpolation=cv2.INTER_AREA)
        outer_gray = cv2.cvtColor(outer, cv2.COLOR_BGR2GRAY)
        edges = cv2.Canny(outer_gray, 70, 160)
        # Mask out the inner face region so we only inspect the framing bezel ring
        ring = edges.copy()
        ring[32:128, 32:128] = 0
        lines = cv2.HoughLinesP(ring, 1, np.pi / 180, threshold=42, minLineLength=44, maxLineGap=8)
        horiz, vert = 0, 0
        if lines is not None:
            for ln in np.asarray(lines).reshape(-1, 4):
                ang = abs(np.degrees(np.arctan2(float(ln[3] - ln[1]), float(ln[2] - ln[0]))))
                if ang < 10.0 or ang > 170.0:
                    horiz += 1
                elif 80.0 < ang < 100.0:
                    vert += 1
        # A phone or printed photo held up creates BOTH horizontal and vertical straight bezel edges
        if horiz >= 2 and vert >= 2:
            bezel_score = float(np.clip((min(horiz, vert) - 1) / 3.0, 0.0, 1.0))

    # 4. Temporal static-photo freeze check (live skin + camera sensor exhibits natural micro-motion)
    new_static_streak = 0
    static_freeze_score = 0.0
    if prev_face_gray is not None and prev_face_gray.shape == gray.shape:
        mad = float(np.mean(np.abs(gray.astype(np.float32) - prev_face_gray.astype(np.float32))))
        if mad < 0.75:
            new_static_streak = static_streak + 1
        else:
            new_static_streak = 0
        if new_static_streak >= 12:
            static_freeze_score = float(np.clip((new_static_streak - 10) / 10.0, 0.0, 1.0))

    # Weighted multi-signal fusion (avoids single-cue false alarms on real students)
    spoof_score = float(
        np.clip(
            0.34 * moire_score
            + 0.24 * screen_glare_score
            + 0.26 * bezel_score
            + 0.28 * skin_chroma_score
            + 0.45 * static_freeze_score,
            0.0,
            1.0,
        )
    )
    # Also trigger if any single signal is overwhelmingly high (e.g. grayscale print or strong Moire+bezel)
    is_spoof = (
        spoof_score >= 0.54
        or static_freeze_score >= 0.75
        or skin_chroma_score >= 0.80
        or (moire_score >= 0.65 and (bezel_score >= 0.40 or screen_glare_score >= 0.45))
    )

    if not is_spoof:
        reason = "Live skin texture verified"
    elif static_freeze_score >= 0.75:
        reason = "Static photo detected — present a real live person"
    elif skin_chroma_score >= 0.80:
        reason = "Printed photo or unnatural screen color detected"
    elif moire_score >= 0.55 or screen_glare_score >= 0.55:
        reason = "Phone or screen replay detected — real person required"
    else:
        reason = "Photo or screen border detected — real person required"

    return (
        PassiveSpoofReport(
            is_real=not is_spoof,
            spoof_score=round(spoof_score, 3),
            reason=reason,
            moire_score=round(moire_score, 3),
            screen_glare_score=round(screen_glare_score, 3),
            bezel_score=round(bezel_score, 3),
            skin_chroma_score=round(skin_chroma_score, 3),
            static_freeze_score=round(static_freeze_score, 3),
        ),
        gray,
        new_static_streak,
    )


class LiveLivenessGate:
    """
    Enforces BOTH Passive Anti-Spoofing (blocks photos/screens) AND
    Cryptographically Randomized Active Challenge-Response (blocks pre-recorded videos):
      Step 1: Calibrate personal neutral baseline (yaw + open-eye EAR)
      Step 2: Randomized head turn (LEFT or RIGHT via secrets.choice) with 3D parallax check
      Step 3: Real natural eye blink (EAR drop + reopen on 106-pt landmarks)
    """

    def __init__(self, require_active_challenge: bool = True) -> None:
        self.require_active_challenge = require_active_challenge
        self._turn_direction = secrets.choice(["LEFT", "RIGHT"])
        self._baseline_yaws: list[float] = []
        self._baseline_ears: list[float] = []
        self._baseline_yaw: Optional[float] = None
        self._baseline_ear: Optional[float] = None

        self._prev_face_gray: Optional[np.ndarray] = None
        self._static_streak = 0
        self._spoof_hits = 0

        self.passive_ok = False
        self.head_turn_ok = not require_active_challenge
        self.blink_ok = not require_active_challenge
        self._blink_closed_seen = False
        self._blink_closed_ts = 0.0
        self._session_anchor_emb: Optional[np.ndarray] = None

    @property
    def turn_direction(self) -> str:
        return self._turn_direction

    @property
    def is_live_verified(self) -> bool:
        return self.passive_ok and self.head_turn_ok and self.blink_ok

    def reset_challenges(self) -> None:
        self._turn_direction = secrets.choice(["LEFT", "RIGHT"])
        self._baseline_yaws.clear()
        self._baseline_ears.clear()
        self._baseline_yaw = None
        self._baseline_ear = None
        self.head_turn_ok = not self.require_active_challenge
        self.blink_ok = not self.require_active_challenge
        self._blink_closed_seen = False
        self._session_anchor_emb = None

    def update(
        self,
        frame: np.ndarray,
        face: DetectedFace,
        now_ts: Optional[float] = None,
    ) -> LivenessState:
        now = time.monotonic() if now_ts is None else now_ts

        # 1. Continuous Passive Anti-Spoof Check (blocks photos, prints, phone/tablet screens)
        passive, self._prev_face_gray, self._static_streak = analyze_passive_anti_spoof(
            frame, face, self._prev_face_gray, self._static_streak
        )
        if not passive.is_real:
            self._spoof_hits += 1
            self.passive_ok = False
            if self._spoof_hits >= 4:
                # Repeated spoof signal resets active progress so an attacker cannot swap a photo in
                self.reset_challenges()
            return LivenessState(
                is_live_verified=False,
                passive_ok=False,
                head_turn_ok=self.head_turn_ok,
                blink_ok=self.blink_ok,
                spoof_blocked=True,
                stage="SPOOF_BLOCKED",
                prompt=passive.reason,
                spoof_score=passive.spoof_score,
            )

        self._spoof_hits = max(0, self._spoof_hits - 1)
        self.passive_ok = True

        # Ensure the same person stays centered throughout the entire liveness sequence
        if self._session_anchor_emb is None:
            self._session_anchor_emb = face.embedding
        elif float(np.dot(face.embedding, self._session_anchor_emb)) < 0.42:
            self.reset_challenges()
            self._session_anchor_emb = face.embedding
            return LivenessState(
                is_live_verified=False,
                passive_ok=True,
                head_turn_ok=False,
                blink_ok=False,
                spoof_blocked=False,
                stage="CENTERING",
                prompt="Subject changed — restarting liveness verification",
                spoof_score=passive.spoof_score,
            )

        yaw = compute_signed_yaw_ratio(face)
        ear = compute_eye_aspect_ratio(face.landmark_2d_106)

        if not self.require_active_challenge:
            return LivenessState(
                is_live_verified=True,
                passive_ok=True,
                head_turn_ok=True,
                blink_ok=True,
                spoof_blocked=False,
                stage="VERIFIED",
                prompt="Live person verified — capturing recommended frames",
                spoof_score=passive.spoof_score,
                ear=ear or 0.0,
                yaw=yaw,
            )

        # 2. Calibrate personal neutral baseline (first 4 clean frames)
        if self._baseline_yaw is None:
            if abs(yaw) < 0.22:
                self._baseline_yaws.append(yaw)
                if ear is not None and ear > 0.14:
                    self._baseline_ears.append(ear)
            if len(self._baseline_yaws) >= 4:
                self._baseline_yaw = float(np.median(self._baseline_yaws))
                self._baseline_ear = float(np.median(self._baseline_ears)) if self._baseline_ears else 0.26
            else:
                return LivenessState(
                    is_live_verified=False,
                    passive_ok=True,
                    head_turn_ok=False,
                    blink_ok=False,
                    spoof_blocked=False,
                    stage="CENTERING",
                    prompt="Look straight at the camera for liveness calibration",
                    spoof_score=passive.spoof_score,
                    ear=ear or 0.0,
                    yaw=yaw,
                )

        # 3. Challenge Step 1: Randomized Head Turn (defeats pre-recorded video replay + flat photos)
        if not self.head_turn_ok:
            delta_yaw = yaw - self._baseline_yaw
            # Note: webcam previews may or may not be mirrored; accept clear turn >= 0.14 in requested signed direction
            if self._turn_direction == "LEFT":
                if delta_yaw <= -0.14:
                    self.head_turn_ok = True
                else:
                    return LivenessState(
                        is_live_verified=False,
                        passive_ok=True,
                        head_turn_ok=False,
                        blink_ok=False,
                        spoof_blocked=False,
                        stage="TURN_LEFT",
                        prompt="Liveness check 1 of 2: turn head gently left",
                        spoof_score=passive.spoof_score,
                        ear=ear or 0.0,
                        yaw=yaw,
                    )
            else:
                if delta_yaw >= 0.14:
                    self.head_turn_ok = True
                else:
                    return LivenessState(
                        is_live_verified=False,
                        passive_ok=True,
                        head_turn_ok=False,
                        blink_ok=False,
                        spoof_blocked=False,
                        stage="TURN_RIGHT",
                        prompt="Liveness check 1 of 2: turn head gently right",
                        spoof_score=passive.spoof_score,
                        ear=ear or 0.0,
                        yaw=yaw,
                    )

        # 4. Challenge Step 2: Real Eye Blink (via 106-pt EAR relative to student's own open baseline)
        if not self.blink_ok:
            if ear is not None:
                base_ear = self._baseline_ear or 0.26
                # Update rolling open baseline while eyes are clearly open
                if not self._blink_closed_seen and ear > base_ear * 0.90:
                    self._baseline_ear = 0.85 * base_ear + 0.15 * ear
                    base_ear = self._baseline_ear
                if not self._blink_closed_seen and ear <= base_ear * 0.80:
                    self._blink_closed_seen = True
                    self._blink_closed_ts = now
                elif self._blink_closed_seen:
                    if (now - self._blink_closed_ts) > 1.2:
                        # Eyes kept shut too long -> reset blink window
                        self._blink_closed_seen = False
                    elif ear >= base_ear * 0.87:
                        self.blink_ok = True
            if not self.blink_ok:
                return LivenessState(
                    is_live_verified=False,
                    passive_ok=True,
                    head_turn_ok=True,
                    blink_ok=False,
                    spoof_blocked=False,
                    stage="BLINK",
                    prompt="Liveness check 2 of 2: look forward and blink once",
                    spoof_score=passive.spoof_score,
                    ear=ear or 0.0,
                    yaw=yaw,
                )

        return LivenessState(
            is_live_verified=True,
            passive_ok=True,
            head_turn_ok=True,
            blink_ok=True,
            spoof_blocked=False,
            stage="VERIFIED",
            prompt="Live person verified — capturing recommended frames",
            spoof_score=passive.spoof_score,
            ear=ear or 0.0,
            yaw=yaw,
        )


class SmartAutoEnrollmentSelector:
    """
    Automatically prioritizes the centered person, enforces 4-layer anti-spoofing +
    randomized live liveness verification (blocking photos & videos), evaluates frames
    across burst windows, and commits ONLY the highest-quality recommended frames.
    """

    def __init__(
        self,
        target_samples: int = 5,
        window_sec: float = 0.85,
        min_window_frames: int = 3,
        duplicate_sim_thresh: float = 0.965,
        max_wait_sec: float = 2.0,
        require_liveness: bool = True,
    ) -> None:
        self.target_samples = target_samples
        self.window_sec = window_sec
        self.min_window_frames = min_window_frames
        self.duplicate_sim_thresh = duplicate_sim_thresh
        self.max_wait_sec = max_wait_sec
        self.require_liveness = require_liveness

        self.liveness = LiveLivenessGate(require_active_challenge=require_liveness)
        self.last_liveness_state = LivenessState(
            is_live_verified=not require_liveness,
            passive_ok=False,
            head_turn_ok=not require_liveness,
            blink_ok=not require_liveness,
            spoof_blocked=False,
            stage="CENTERING",
            prompt="Position face inside the center reticle",
        )

        self.committed_embeddings: list[np.ndarray] = []
        self._window_start: Optional[float] = None
        self._window_candidates: list[tuple[float, DetectedFace, FrameQualityReport]] = []
        self._fallback_best: Optional[tuple[float, DetectedFace, FrameQualityReport]] = None

    @property
    def captured_count(self) -> int:
        return len(self.committed_embeddings)

    @property
    def is_complete(self) -> bool:
        return len(self.committed_embeddings) >= self.target_samples

    def _reset_window(self) -> None:
        self._window_start = None
        self._window_candidates.clear()
        self._fallback_best = None

    def process_frame(
        self,
        frame: np.ndarray,
        faces: list[DetectedFace],
        auto_enabled: bool = True,
        force_now: bool = False,
        now_ts: Optional[float] = None,
    ) -> tuple[Optional[DetectedFace], list[DetectedFace], FrameQualityReport, Optional[tuple[DetectedFace, FrameQualityReport]]]:
        """
        Process a frame and return:
          (primary_face, ignored_faces, quality_report, chosen_sample_or_None)
        """
        now = time.monotonic() if now_ts is None else now_ts
        primary, ignored = select_center_registration_face(faces, frame.shape)

        if primary is None:
            msg = (
                "Step into the center reticle (background faces ignored)"
                if ignored
                else "No face detected — step into the center reticle"
            )
            self.last_liveness_state = LivenessState(
                is_live_verified=self.liveness.is_live_verified,
                passive_ok=False,
                head_turn_ok=self.liveness.head_turn_ok,
                blink_ok=self.liveness.blink_ok,
                spoof_blocked=False,
                stage="CENTERING",
                prompt=msg,
            )
            return None, ignored, FrameQualityReport(False, 0.0, msg), None

        # Always run Anti-Spoof & Liveness Gate BEFORE accepting ANY registration sample
        live_state = self.liveness.update(frame, primary, now_ts=now)
        self.last_liveness_state = live_state
        if live_state.spoof_blocked:
            self._reset_window()
            return (
                primary,
                ignored,
                FrameQualityReport(False, 0.0, live_state.prompt),
                None,
            )

        if self.require_liveness and not live_state.is_live_verified:
            self._reset_window()
            return (
                primary,
                ignored,
                FrameQualityReport(False, 0.0, live_state.prompt),
                None,
            )

        report = assess_enrollment_frame(frame, primary, self.committed_embeddings)
        if self.is_complete:
            return primary, ignored, report, None

        # Manual Spacebar capture still requires live verification + quality gates
        if force_now and report.accepted:
            self.committed_embeddings.append(primary.embedding)
            self._reset_window()
            return primary, ignored, report, (primary, report)

        if not auto_enabled or not report.accepted:
            return primary, ignored, report, None

        # Diversity bonus: prefer slightly varied angles/expressions over frozen duplicates
        is_diverse = True
        if self.committed_embeddings:
            max_sim = max(float(np.dot(primary.embedding, prev)) for prev in self.committed_embeddings)
            if max_sim >= self.duplicate_sim_thresh:
                is_diverse = False

        if self._window_start is None:
            self._window_start = now

        if self._fallback_best is None or report.score > self._fallback_best[0]:
            self._fallback_best = (report.score, primary, report)

        if is_diverse:
            self._window_candidates.append((report.score, primary, report))

        elapsed = now - self._window_start
        if len(self._window_candidates) >= self.min_window_frames and elapsed >= self.window_sec:
            _, best_face, best_report = max(self._window_candidates, key=lambda item: item[0])
            self.committed_embeddings.append(best_face.embedding)
            self._reset_window()
            return primary, ignored, best_report, (best_face, best_report)

        if elapsed >= self.max_wait_sec and self._fallback_best is not None:
            _, best_face, best_report = self._fallback_best
            self.committed_embeddings.append(best_face.embedding)
            self._reset_window()
            return primary, ignored, best_report, (best_face, best_report)

        status_msg = (
            f"Selecting sharpest live frame (quality {report.score:.0f}/100)"
            if is_diverse
            else f"Shift angle slightly for better CCTV coverage (quality {report.score:.0f}/100)"
        )
        live_report = FrameQualityReport(
            accepted=True,
            score=report.score,
            reason=status_msg,
            sharpness=report.sharpness,
            brightness=report.brightness,
            contrast=report.contrast,
            roll_deg=report.roll_deg,
            yaw_ratio=report.yaw_ratio,
            center_dist=report.center_dist,
            face_size=report.face_size,
        )
        return primary, ignored, live_report, None


def draw_registration_overlay(
    frame: np.ndarray,
    primary: Optional[DetectedFace],
    ignored: list[DetectedFace],
    report: FrameQualityReport,
    captured: int,
    target: int,
    fps: Optional[float] = None,
    device_label: str = "",
    liveness_state: Optional[LivenessState] = None,
    max_width: int = 0,
    max_height: int = 0,
) -> np.ndarray:
    """Draw quiet instrument-grade optical reticle, liveness state, and background masks."""
    src_h, src_w = frame.shape[:2]
    small, scale = fit_frame(frame, max_width or src_w, max_height)
    canvas = frame.copy() if small is frame else small
    ignored = scale_faces(ignored, scale)
    if primary is not None:
        primary = scale_faces([primary], scale)[0]
    h, w = canvas.shape[:2]
    ui_scale = max(1.0, w / 1280.0)
    thick = max(2, int(round(2 * ui_scale)))
    font_scale = 0.52 * ui_scale
    font_thick = max(1, int(round(1.6 * ui_scale)))

    spoof_blocked = liveness_state is not None and liveness_state.spoof_blocked
    live_ok = liveness_state is None or liveness_state.is_live_verified

    # Optical center reticle (calm hairline brackets; semantic color only when meaningful)
    gx1, gy1 = int(w * 0.28), int(h * 0.14)
    gx2, gy2 = int(w * 0.72), int(h * 0.86)
    corner = int(30 * ui_scale)
    if spoof_blocked:
        guide_col = (77, 72, 229)       # Toned red (BGR)
    elif primary is not None and live_ok and report.accepted:
        guide_col = (138, 195, 76)      # Toned emerald #4cc38a (BGR)
    elif primary is not None and not live_ok:
        guide_col = (59, 169, 229)      # Toned amber #e5a93b (BGR)
    else:
        guide_col = (180, 180, 185)     # Quiet neutral silver

    for (cx, cy, dx, dy) in (
        (gx1, gy1, 1, 1),
        (gx2, gy1, -1, 1),
        (gx1, gy2, 1, -1),
        (gx2, gy2, -1, -1),
    ):
        cv2.line(canvas, (cx, cy), (cx + dx * corner, cy), guide_col, thick, cv2.LINE_AA)
        cv2.line(canvas, (cx, cy), (cx, cy + dy * corner), guide_col, thick, cv2.LINE_AA)

    # Ignored background bystanders in quiet muted gray
    for bg in ignored:
        x1, y1, x2, y2 = [int(round(v)) for v in bg.bbox]
        cv2.rectangle(canvas, (x1, y1), (x2, y2), (105, 105, 112), max(1, thick - 1))
        cv2.putText(
            canvas,
            "Ignored",
            (max(4, x1), max(22, y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.44 * ui_scale,
            (150, 150, 158),
            max(1, font_thick),
            cv2.LINE_AA,
        )

    # Primary centered subject box
    if primary is not None:
        x1, y1, x2, y2 = [int(round(v)) for v in primary.bbox]
        if spoof_blocked:
            col = (77, 72, 229)
            label = "Spoof blocked"
            fg = (245, 245, 245)
        elif not live_ok:
            col = (59, 169, 229)
            label = "Verifying liveness"
            fg = (18, 18, 20)
        elif report.accepted:
            col = (138, 195, 76)
            label = f"Live subject  {report.score:.0f}/100  ({captured}/{target})"
            fg = (15, 15, 16)
        else:
            col = (180, 180, 185)
            label = f"Adjusting  {report.score:.0f}/100"
            fg = (15, 15, 16)

        cv2.rectangle(canvas, (x1, y1), (x2, y2), col, thick)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, font_thick)
        pad = int(round(6 * ui_scale))
        ty = max(th + pad * 2, y1 - pad)
        cv2.rectangle(canvas, (x1, ty - th - pad), (x1 + tw + pad * 2, ty + pad // 2), col, -1)
        cv2.putText(canvas, label, (x1 + pad, ty - pad // 3), cv2.FONT_HERSHEY_SIMPLEX, font_scale, fg, font_thick, cv2.LINE_AA)

    # Subtle translucent graphite telemetry pill in top-left
    res_tag = f"{src_w}x{src_h}"
    hud_parts = [res_tag]
    if device_label:
        hud_parts.append(device_label)
    if fps is not None:
        hud_parts.append(f"{fps:.1f} fps")
    if ignored:
        hud_parts.append(f"{len(ignored)} bg ignored")
    hud = "  |  ".join(hud_parts)
    hud_scale = 0.48 * ui_scale
    hud_thick = max(1, int(round(1.3 * ui_scale)))
    (hw, hh), _ = cv2.getTextSize(hud, cv2.FONT_HERSHEY_SIMPLEX, hud_scale, hud_thick)
    pad = int(round(8 * ui_scale))
    _shade_box(canvas, pad, pad, pad * 3 + hw, pad * 3 + hh)
    cv2.putText(canvas, hud, (pad * 2, pad * 2 + hh), cv2.FONT_HERSHEY_SIMPLEX, hud_scale, (237, 237, 237), hud_thick, cv2.LINE_AA)
    return canvas


def cmd_enroll_cam(args: argparse.Namespace) -> int:
    first_name = sanitize_person_name(args.first_name, "First Name")
    last_name = sanitize_person_name(args.last_name, "Last Name")
    student_id = sanitize_student_id(args.student_id)
    display_label = f"{first_name} {last_name} ({student_id})"

    engine = build_engine_from_args(args)
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )
    cap_w = 3840 if args.four_k else args.width
    cap_h = 2160 if args.four_k else args.height
    cam = ThreadedCamera(
        source=args.camera,
        width=cap_w,
        height=cap_h,
        use_mjpg=True,
        name="EnrollCam",
    )
    target = args.samples
    selector = SmartAutoEnrollmentSelector(target_samples=target)
    auto_mode = not args.manual
    fps_meter = FpsMeter()
    last_frame_id = -1

    logger.info(
        "Smart auto-registration for '%s' (%dx%d): automatically prioritizes centered face & selects best frames (%d samples). SPACE=manual, A=toggle auto, Q=quit.",
        display_label,
        cam.actual_resolution[0],
        cam.actual_resolution[1],
        target,
    )

    try:
        while not selector.is_complete:
            # Skip repeats: judging one frame twice looks like a frozen photo to the spoof check
            frame_id, frame = cam.read(last_frame_id)
            if frame is None:
                if not cam.connected and cv2.waitKey(1) & 0xFF in (ord("q"), 27):
                    break
                time.sleep(0.004)
                continue
            last_frame_id = frame_id

            faces = engine.analyze(frame, include_landmarks=True)
            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27):
                break
            if key == ord("a"):
                auto_mode = not auto_mode

            primary, ignored, report, chosen = selector.process_frame(
                frame,
                faces,
                auto_enabled=auto_mode,
                force_now=(key == ord(" ")),
            )

            if chosen is not None:
                best_face, best_report = chosen
                total = vault.add_embedding(first_name, last_name, student_id, best_face.embedding)
                logger.info(
                    "Auto-saved live sample %d/%d for '%s' (quality=%.0f/100, sharpness=%.0f, total=%d)",
                    selector.captured_count,
                    target,
                    display_label,
                    best_report.score,
                    best_report.sharpness,
                    total,
                )

            fps = fps_meter.tick()

            annotated = draw_registration_overlay(
                frame,
                primary,
                ignored,
                report,
                captured=selector.captured_count,
                target=target,
                fps=fps,
                device_label="RTX 3050 CUDA" if engine.using_gpu else "Ryzen CPU",
                liveness_state=selector.last_liveness_state,
                max_width=args.preview_width,
            )
            display = annotated
            pose_hint = ENROLL_POSE_PROMPTS[selector.captured_count % len(ENROLL_POSE_PROMPTS)]
            status = (
                f"Enroll '{display_label}': {selector.captured_count}/{target} | {pose_hint} | "
                f"{report.reason} | A=Auto({'ON' if auto_mode else 'OFF'}) Q=Quit"
            )
            cv2.rectangle(display, (8, display.shape[0] - 40), (display.shape[1] - 8, display.shape[0] - 8), (20, 20, 20), -1)
            cv2.putText(display, status, (16, display.shape[0] - 18), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (240, 240, 240), 1, cv2.LINE_AA)
            cv2.imshow("Secure Local Face Registration", display)
    finally:
        cam.close()
        cv2.destroyAllWindows()

    logger.info("Enrollment complete: %d/%d recommended samples saved to encrypted vault.", selector.captured_count, target)
    return 0 if selector.captured_count > 0 else 1


def cmd_recognize(args: argparse.Namespace) -> int:
    img_path = validate_image_path(args.image)
    engine = build_engine_from_args(args)
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )

    img = read_image_unicode(img_path)
    t0 = time.perf_counter()
    faces = engine.analyze(img, vault=vault, threshold=args.threshold, margin=args.margin)
    dt_ms = (time.perf_counter() - t0) * 1000.0

    logger.info("Detected %d face(s) in %.1f ms:", len(faces), dt_ms)
    for i, face in enumerate(faces, 1):
        bbox_int = [int(round(v)) for v in face.bbox]
        print(
            f"  [{i}] name={face.name:<18} similarity={face.similarity:.4f} "
            f"det_score={face.det_score:.3f} bbox={bbox_int}"
        )

    if args.output:
        out_path = Path(args.output).expanduser().resolve()
        annotated = draw_faces(img, faces, blur_unknown=args.blur_unknown)
        ok, buf = cv2.imencode(out_path.suffix or ".jpg", annotated)
        if not ok:
            raise RuntimeError(f"Failed to encode annotated image to {out_path}")
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(buf.tobytes())
        logger.info("Saved annotated image to: %s", out_path)
    return 0


def cmd_webcam(args: argparse.Namespace) -> int:
    engine = build_engine_from_args(args)
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )
    audit = LocalAuditLogger(Path(args.audit_log)) if args.audit else None
    smoother = TemporalIdentityFilter(window=4, min_votes=2)
    cap_w = 3840 if args.four_k else args.width
    cap_h = 2160 if args.four_k else args.height
    cam = ThreadedCamera(source=args.camera, width=cap_w, height=cap_h, use_mjpg=True, name="Webcam")

    device_label = "RTX 3050 CUDA" if engine.using_gpu else "Ryzen 5 5500U CPU"
    blur_unknown = args.blur_unknown
    stride = max(1, args.stride)
    last_faces: list[DetectedFace] = []
    last_frame_id = -1
    frame_counter = 0
    fps_meter = FpsMeter()

    logger.info(
        "Live local recognition started (%s, %dx%d, stride=%d, identities=%d). Press 'b' to toggle privacy blur, 'q' to quit.",
        device_label,
        cam.actual_resolution[0],
        cam.actual_resolution[1],
        stride,
        len(vault.records),
    )

    try:
        while True:
            frame_id, frame = cam.read(last_frame_id)
            if frame is None:
                if not cam.connected:
                    last_faces = []
                    if cv2.waitKey(1) & 0xFF in (ord("q"), 27):
                        break
                time.sleep(0.002)
                continue
            last_frame_id = frame_id
            frame_counter += 1

            # Run GPU inference every `stride` frames; keep smooth preview on intermediate frames
            if frame_counter % stride == 0 or blur_unknown:
                faces = engine.analyze(
                    frame,
                    vault=vault,
                    threshold=args.threshold,
                    margin=args.margin,
                )
                last_faces = smoother.update(faces)
                if audit is not None:
                    for f in last_faces:
                        if f.name != "Verifying...":
                            audit.log_event(
                                "recognition",
                                f.name,
                                f.similarity,
                                extra={
                                    "camera": "Webcam",
                                    "student_id": f.student_id,
                                    "first_name": f.first_name,
                                    "last_name": f.last_name,
                                },
                            )

            fps = fps_meter.tick()

            display = render_preview(
                frame,
                last_faces,
                args.preview_width,
                blur_unknown=blur_unknown,
                fps=fps,
                device_label=device_label,
            )
            cv2.imshow("Secure Local Face Recognition (Q=Quit, B=Blur)", display)
            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27):
                break
            if key == ord("b"):
                blur_unknown = not blur_unknown
    finally:
        cam.close()
        cv2.destroyAllWindows()
    return 0


def cmd_cctv(args: argparse.Namespace) -> int:
    """
    Multi-CCTV room recognition using ONE shared RTX 3050 GPU engine +
    dedicated CPU capture threads per camera (ideal for 2 room CCTVs on 4 GB VRAM).
    """
    cam_specs: list[dict[str, Any]] = []
    if args.config:
        cam_specs = load_cctv_config(Path(args.config))
    elif args.cameras:
        for idx, raw in enumerate(args.cameras, 1):
            cam_specs.append({"name": f"CCTV-{idx}", "source": parse_camera_source(raw), "width": 1920, "height": 1080})
    else:
        # Check environment variables CCTV_CAM1_URL / CCTV_CAM2_URL
        for idx in (1, 2, 3, 4):
            env_val = os.environ.get(f"CCTV_CAM{idx}_URL")
            if env_val:
                cam_specs.append({"name": f"CCTV-{idx}", "source": parse_camera_source(env_val), "width": 1920, "height": 1080})
        if not cam_specs and DEFAULT_CAMERAS_CONFIG.is_file():
            cam_specs = load_cctv_config(DEFAULT_CAMERAS_CONFIG)

    if not cam_specs:
        raise ValueError(
            "No CCTV sources provided. Pass --cameras <url1> <url2>, --config cameras.json, "
            "or set CCTV_CAM1_URL / CCTV_CAM2_URL environment variables."
        )

    # Validate LAN-only security policy on every stream before opening
    for spec in cam_specs:
        spec["source"] = validate_cctv_source(spec["source"], allow_non_lan=args.allow_non_lan)

    engine = build_engine_from_args(args)
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )
    audit = LocalAuditLogger(Path(args.audit_log)) if (args.audit or args.headless) else None

    cameras: list[ThreadedCamera] = []
    states: list[dict[str, Any]] = []
    try:
        for spec in cam_specs:
            cam = ThreadedCamera(
                source=spec["source"],
                width=spec.get("width", 1920),
                height=spec.get("height", 1080),
                use_mjpg=True,
                name=spec["name"],
                auto_reconnect=True,
                # One dead stream must not delay the rest; a wrong webcam index still fails at once
                open_async=isinstance(spec["source"], str),
            )
            cameras.append(cam)
            states.append(
                {
                    "name": spec["name"],
                    "smoother": TemporalIdentityFilter(window=4, min_votes=2),
                    "last_frame_id": -1,
                    "frame_counter": 0,
                    "last_frame": None,
                    "last_faces": [],
                    "fps": FpsMeter(),
                }
            )

        device_label = "RTX 3050 CUDA" if engine.using_gpu else "Ryzen 5 5500U CPU"
        blur_unknown = args.blur_unknown
        stride = max(1, args.stride)
        tile_w = args.tile_width
        tile_h = int(round(tile_w * 9 / 16))
        room_presence: dict[str, tuple[str, float]] = {}  # identity -> (camera_name, monotonic_ts)

        logger.info(
            "Dual/Multi-CCTV Room Monitor started (%d cameras, %s, det_size=%d, stride=%d, identities=%d, headless=%s).",
            len(cameras),
            device_label,
            args.det_size,
            stride,
            len(vault.records),
            args.headless,
        )

        while True:
            did_work = False
            now_mono = time.monotonic()

            # Round-robin across cameras through the ONE shared GPU engine
            for cam, st in zip(cameras, states):
                if not cam.connected and st["last_frame"] is not None:
                    st["last_frame"] = None
                    st["last_faces"] = []
                    st["smoother"] = TemporalIdentityFilter(window=4, min_votes=2)
                    st["fps"].reset()
                frame_id, frame = cam.read(st["last_frame_id"])
                if frame is None:
                    continue
                did_work = True
                st["last_frame_id"] = frame_id
                st["last_frame"] = frame
                st["frame_counter"] += 1

                if st["frame_counter"] % stride == 0 or blur_unknown:
                    faces = engine.analyze(
                        frame,
                        vault=vault,
                        threshold=args.threshold,
                        margin=args.margin,
                    )
                    st["last_faces"] = st["smoother"].update(faces)
                    now_mono = time.monotonic()
                    for f in st["last_faces"]:
                        if f.name not in ("Unknown", "Verifying..."):
                            room_presence[f.name] = (st["name"], now_mono)
                        if audit is not None and f.name != "Verifying...":
                            audit.log_event(
                                "cctv_recognition",
                                f.name,
                                f.similarity,
                                extra={
                                    "camera": st["name"],
                                    "student_id": f.student_id,
                                    "first_name": f.first_name,
                                    "last_name": f.last_name,
                                },
                            )

                st["fps"].tick()

            # Expire room presence entries unseen for > 5 seconds
            room_presence = {k: v for k, v in room_presence.items() if (now_mono - v[1]) <= 5.0}

            if args.headless:
                if not did_work:
                    time.sleep(0.01)
                continue

            # Build side-by-side CCTV dashboard
            tiles: list[np.ndarray] = []
            for cam, st in zip(cameras, states):
                if st["last_frame"] is None or not cam.connected:
                    tiles.append(make_offline_tile(tile_w, tile_h, st["name"]))
                    continue
                annotated = render_preview(
                    st["last_frame"],
                    st["last_faces"],
                    tile_w,
                    blur_unknown=blur_unknown,
                    fps=st["fps"].value,
                    device_label=device_label,
                    camera_label=st["name"],
                )
                tiles.append(cv2.resize(annotated, (tile_w, tile_h), interpolation=cv2.INTER_AREA))

            # Arrange 2 cameras side-by-side (or 2-column grid for 3-4 cameras)
            if len(tiles) == 1:
                grid = tiles[0]
            else:
                if len(tiles) % 2 == 1:
                    tiles.append(np.full((tile_h, tile_w, 3), 18, dtype=np.uint8))
                rows = [np.hstack(tiles[i : i + 2]) for i in range(0, len(tiles), 2)]
                grid = np.vstack(rows)

            # Top room-wide presence status bar
            bar_h = 38
            bar = np.full((bar_h, grid.shape[1], 3), 18, dtype=np.uint8)
            if room_presence:
                present_str = ", ".join(f"{name} ({cam_n})" for name, (cam_n, _) in sorted(room_presence.items()))
                bar_color = (80, 230, 120)
            else:
                present_str = "None"
                bar_color = (200, 200, 200)
            summary = f"ROOM MONITOR ({len(cameras)} CCTVs | {device_label})  |  Recognized in Room: {present_str}"
            cv2.putText(bar, summary, (14, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.56, bar_color, 1, cv2.LINE_AA)
            dashboard = np.vstack([bar, grid])

            cv2.imshow("Secure Local Multi-CCTV Room Recognition (Q=Quit, B=Blur)", dashboard)
            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27):
                break
            if key == ord("b"):
                blur_unknown = not blur_unknown
            if not did_work:
                time.sleep(0.005)
    finally:
        for cam in cameras:
            cam.request_close()
        for cam in cameras:
            cam.close()
        if not args.headless:
            cv2.destroyAllWindows()
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )
    if not vault.records:
        print("Vault is empty (0 students enrolled).")
        return 0
    print(f"Encrypted vault: {vault.vault_file} ({len(vault.records)} student(s))")
    print(f"{'Student ID':<14} {'First Name':<18} {'Last Name':<18} {'Samples':>7}  {'Updated (UTC)'}")
    print("-" * 86)
    for sid, rec in sorted(vault.records.items()):
        print(f"{rec.student_id:<14} {rec.first_name:<18} {rec.last_name:<18} {len(rec.embeddings):>7}  {rec.updated_at}")
    return 0


def cmd_delete(args: argparse.Namespace) -> int:
    vault = EncryptedFaceVault(
        vault_file=Path(args.vault),
        key_file=Path(args.keyfile),
        passphrase=get_passphrase_if_requested(args),
    )
    if vault.delete_identity(args.student_id):
        logger.info("Deleted student ID '%s' from encrypted vault.", args.student_id)
        return 0
    logger.warning("Student ID '%s' not found in vault.", args.student_id)
    return 1


def cmd_verify_models(args: argparse.Namespace) -> int:
    model_path = resolve_local_model_dir(args.model, args.model_dir)
    manifest_file = Path(args.manifest)
    if args.init:
        hashes = build_model_manifest(model_path, manifest_file)
        logger.info("Saved SHA-256 manifest for %d local ONNX model(s) -> %s", len(hashes), manifest_file)
        for fname, digest in hashes.items():
            print(f"  {fname:<22} {digest}")
        return 0
    verify_model_manifest(model_path, manifest_file)
    logger.info("ALL local ONNX models match trusted SHA-256 manifest (%s).", manifest_file)
    return 0


def cmd_benchmark(args: argparse.Namespace) -> int:
    """Measure local GPU/CPU throughput and latency on synthetic or real frames."""
    engine = build_engine_from_args(args)
    if args.image:
        frame = read_image_unicode(validate_image_path(args.image))
    else:
        rng = np.random.default_rng(42)
        h, w = (2160, 3840) if args.four_k else (1080, 1920)
        frame = rng.integers(0, 255, size=(h, w, 3), dtype=np.uint8)

    # Warm-up
    for _ in range(3):
        engine.analyze(frame)

    runs = max(5, args.runs)
    times_ms: list[float] = []
    for _ in range(runs):
        t0 = time.perf_counter()
        engine.analyze(frame)
        times_ms.append((time.perf_counter() - t0) * 1000.0)

    avg_ms = float(np.mean(times_ms))
    p50_ms = float(np.percentile(times_ms, 50))
    p95_ms = float(np.percentile(times_ms, 95))
    fps = 1000.0 / avg_ms if avg_ms > 0 else 0.0

    print("\n=== Local Face AI Hardware Benchmark ===")
    print(f"  Model       : {engine.model_path.name} (offline: {engine.model_path})")
    print(f"  Device      : {'GPU (CUDAExecutionProvider)' if engine.using_gpu else 'CPU (CPUExecutionProvider)'}")
    print(f"  Providers   : {engine.active_providers}")
    print(f"  Frame Size  : {frame.shape[1]}x{frame.shape[0]} | det_size={args.det_size}x{args.det_size}")
    print(f"  Runs        : {runs}")
    print(f"  Avg Latency : {avg_ms:.2f} ms ({fps:.1f} FPS)")
    print(f"  P50 / P95   : {p50_ms:.2f} ms / {p95_ms:.2f} ms")
    return 0


# ---------------------------------------------------------------------------
# Argument Parser
# ---------------------------------------------------------------------------
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Secure, 100% Local Face Detection & Recognition (Ryzen 5 5500U + RTX 3050 4GB)",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    # Global hardware & security flags
    parser.add_argument(
        "--model",
        default="buffalo_l",
        choices=["buffalo_l", "buffalo_s"],
        help="Local InsightFace model pack: buffalo_l (high accuracy) or buffalo_s (ultra-fast/low-power).",
    )
    parser.add_argument("--model-dir", default=None, help="Explicit local directory containing .onnx models.")
    parser.add_argument("--cpu", action="store_true", help="Force CPU-only inference (Ryzen 5 5500U).")
    parser.add_argument("--vram-mb", type=int, default=RTX3050_VRAM_LIMIT_MB, help="GPU VRAM limit in MB (RTX 3050 4GB safe cap).")
    parser.add_argument("--cpu-threads", type=int, default=RYZEN_PHYSICAL_CORES, help="ONNX Runtime CPU intra-op threads.")
    parser.add_argument(
        "--det-size",
        type=int,
        default=640,
        choices=[320, 480, 640, 960, 1280],
        help="Detector input resolution (640 standard; 960 recommended for distant faces on room CCTVs).",
    )
    parser.add_argument("--det-thresh", type=float, default=DEFAULT_DET_THRESHOLD, help="Minimum face detection confidence.")
    parser.add_argument("--threshold", type=float, default=DEFAULT_SIM_THRESHOLD, help="Cosine similarity recognition threshold.")
    parser.add_argument("--margin", type=float, default=DEFAULT_MARGIN_THRESHOLD, help="Min similarity gap over 2nd-best identity.")
    parser.add_argument("--vault", default=str(DEFAULT_VAULT_FILE), help="Path to AES-256-GCM encrypted face vault.")
    parser.add_argument("--keyfile", default=str(DEFAULT_KEY_FILE), help="Path to local 256-bit keyfile.")
    parser.add_argument("--passphrase", action="store_true", help="Protect/unlock vault with a passphrase (Scrypt + AES-256-GCM).")
    parser.add_argument("--verify-models", action="store_true", help="Verify local .onnx SHA-256 hashes before loading.")
    parser.add_argument("--manifest", default=str(DEFAULT_MANIFEST_FILE), help="Path to model SHA-256 manifest file.")

    sub = parser.add_subparsers(dest="command", required=True)

    p_enroll = sub.add_parser("enroll", help="Enroll a student's face from one or more local image files.")
    p_enroll.add_argument("--first-name", required=True, help="Student's first name.")
    p_enroll.add_argument("--last-name", required=True, help="Student's last name.")
    p_enroll.add_argument("--student-id", required=True, help="Student ID (e.g. 1234567).")
    p_enroll.add_argument("--image", required=True, nargs="+", help="One or more image paths containing only that student.")
    p_enroll.add_argument("--force", action="store_true", help="Bypass minimum size/sharpness quality gates.")
    p_enroll.set_defaults(func=cmd_enroll)

    p_ecam = sub.add_parser("enroll-cam", help="Enroll a student live from a webcam (supports 4K MJPG registration).")
    p_ecam.add_argument("--first-name", required=True, help="Student's first name.")
    p_ecam.add_argument("--last-name", required=True, help="Student's last name.")
    p_ecam.add_argument("--student-id", required=True, help="Student ID (e.g. 1234567).")
    p_ecam.add_argument("--samples", type=int, default=5, help="Number of multi-angle face samples to capture.")
    p_ecam.add_argument("--camera", type=int, default=0, help="Webcam index.")
    p_ecam.add_argument("--4k", dest="four_k", action="store_true", help="Capture at 4K (3840x2160 MJPG) for ultra-crisp enrollment.")
    p_ecam.add_argument("--width", type=int, default=1920, help="Capture width (ignored if --4k is set).")
    p_ecam.add_argument("--height", type=int, default=1080, help="Capture height (ignored if --4k is set).")
    p_ecam.add_argument("--preview-width", type=int, default=1280, help="Max display window width so 4K fits laptop screen.")
    p_ecam.add_argument("--manual", action="store_true", help="Disable auto-registration and require pressing SPACE for each sample.")
    p_ecam.set_defaults(func=cmd_enroll_cam)

    p_rec = sub.add_parser("recognize", help="Detect and recognize faces in a local image.")
    p_rec.add_argument("--image", required=True, help="Path to input image.")
    p_rec.add_argument("--output", default=None, help="Optional output path for annotated image.")
    p_rec.add_argument("--blur-unknown", action="store_true", help="Blur unrecognized faces in output image.")
    p_rec.set_defaults(func=cmd_recognize)

    p_web = sub.add_parser("webcam", help="Test real-time local face detection & recognition from a single webcam (supports 4K).")
    p_web.add_argument("--camera", type=int, default=0, help="Camera index (default 0).")
    p_web.add_argument("--4k", dest="four_k", action="store_true", help="Capture at 4K (3840x2160 MJPG).")
    p_web.add_argument("--width", type=int, default=1280, help="Capture width (ignored if --4k is set).")
    p_web.add_argument("--height", type=int, default=720, help="Capture height (ignored if --4k is set).")
    p_web.add_argument("--preview-width", type=int, default=1280, help="Max display window width.")
    p_web.add_argument("--stride", type=int, default=1, help="Run GPU inference every N frames (use 2 for quieter/cooler laptop).")
    p_web.add_argument("--blur-unknown", action="store_true", help="Start with privacy blur enabled for unknown faces.")
    p_web.add_argument("--audit", action="store_true", help="Log local recognition events (no images) to audit.jsonl.")
    p_web.add_argument("--audit-log", default=str(DEFAULT_AUDIT_LOG), help="Path to local JSONL audit log.")
    p_web.set_defaults(func=cmd_webcam)

    p_cctv = sub.add_parser("cctv", help="Run real-time local recognition across 2+ room CCTV cameras sharing the RTX 3050 GPU.")
    p_cctv.add_argument("--cameras", nargs="+", default=None, help="Two or more RTSP URLs, USB indices, or local video paths.")
    p_cctv.add_argument("--config", default=None, help="Path to local JSON camera config file (recommended to keep RTSP passwords out of shell history).")
    p_cctv.add_argument("--stride", type=int, default=2, help="Run GPU inference every N frames per camera (2 is ideal for 2 CCTVs on RTX 3050).")
    p_cctv.add_argument("--tile-width", type=int, default=640, help="Display width per camera tile in side-by-side view.")
    p_cctv.add_argument("--blur-unknown", action="store_true", help="Start with privacy blur enabled for unknown faces.")
    p_cctv.add_argument("--headless", action="store_true", help="Run without GUI window (logs local recognition events to audit.jsonl).")
    p_cctv.add_argument("--audit", action="store_true", help="Log local recognition events (no images) to audit.jsonl.")
    p_cctv.add_argument("--audit-log", default=str(DEFAULT_AUDIT_LOG), help="Path to local JSONL audit log.")
    p_cctv.add_argument("--allow-non-lan", action="store_true", help="Allow non-LAN RTSP hosts (disabled by default for local-only security).")
    p_cctv.set_defaults(func=cmd_cctv)

    p_list = sub.add_parser("list", help="List enrolled identities in the encrypted vault.")
    p_list.set_defaults(func=cmd_list)

    p_del = sub.add_parser("delete", help="Delete a student from the encrypted vault by Student ID.")
    p_del.add_argument("--student-id", required=True, help="Student ID to delete (e.g. 1234567).")
    p_del.set_defaults(func=cmd_delete)

    p_ver = sub.add_parser("verify-models", help="Create or verify SHA-256 integrity hashes for local ONNX models.")
    p_ver.add_argument("--init", action="store_true", help="Compute and save trusted hashes for current local models.")
    p_ver.set_defaults(func=cmd_verify_models)

    p_bench = sub.add_parser("benchmark", help="Benchmark local GPU/CPU detection & recognition performance.")
    p_bench.add_argument("--runs", type=int, default=30, help="Number of timed inference frames.")
    p_bench.add_argument("--4k", dest="four_k", action="store_true", help="Benchmark on 4K (3840x2160) frames instead of 1080p.")
    p_bench.add_argument("--image", default=None, help="Optional real image path to benchmark on.")
    p_bench.set_defaults(func=cmd_benchmark)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return int(args.func(args))
    except KeyboardInterrupt:
        logger.info("Interrupted by user.")
        return 130
    except Exception as exc:
        logger.error("Error: %s", exc)
        return 1


if __name__ == "__main__":
    sys.exit(main())
