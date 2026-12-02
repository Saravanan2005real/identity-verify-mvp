"""
Aadhaar Card OCR + eKYC portal (in-process on port 8080)
"""

import os
import sys

# Force UTF-8 encoding for stdout/stderr to prevent DeepFace emoji logging crashes on Windows
if sys.stdout.encoding != 'utf-8':
    sys.stdout.reconfigure(encoding='utf-8')
if sys.stderr.encoding != 'utf-8':
    sys.stderr.reconfigure(encoding='utf-8')

# Ensure engine directory is on sys.path for sibling module imports
_this_dir = os.path.dirname(os.path.abspath(__file__))
if _this_dir not in sys.path:
    sys.path.insert(0, _this_dir)

from types import ModuleType
from importlib.machinery import ModuleSpec
from unittest.mock import MagicMock

# Dynamically intercept and mock all torch imports to bypass broken Windows PyTorch DLLs
class TorchMockFinder:
    def find_spec(self, fullname, path, target=None):
        if fullname == 'torch' or fullname.startswith('torch.'):
            return ModuleSpec(fullname, self, is_package=True)
        return None

    def create_module(self, spec):
        class MockModule(ModuleType):
            def __getattr__(self, name):
                if name == 'jit':
                    class JitMock:
                        class TracerWarning(Warning): pass
                    return JitMock
                m = MagicMock()
                m.__path__ = []
                return m
        mod = MockModule(spec.name)
        mod.__path__ = []
        return mod

    def exec_module(self, module):
        pass

sys.meta_path.insert(0, TorchMockFinder())
_TORCH_MOCK_FINDER = sys.meta_path[0]

# Disable oneDNN/MKLDNN and PIR to prevent ConvertPirAttribute2RuntimeAttribute bug on CPU
os.environ['FLAGS_use_mkldnn'] = '0'
os.environ['PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT'] = '0'
os.environ['FLAGS_enable_pir_api'] = '0'
os.environ['FLAGS_enable_pir_in_executor'] = '0'
# Suppress TensorFlow C++ logs
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'
os.environ['TF_ENABLE_ONEDNN_OPTS'] = '0'
import platform
if platform.system() == "Windows":
    # Skip CUDA discovery on Windows (avoids: "Could not find files for the given pattern(s).")
    os.environ.setdefault('CUDA_VISIBLE_DEVICES', '-1')
    os.environ.setdefault('NVIDIA_VISIBLE_DEVICES', 'void')
    os.environ.setdefault('FLAGS_use_gpu', '0')
else:
    os.environ.setdefault('FLAGS_use_gpu', '1')

# Windows `where nvcc` / CUDA glob prints to the real console, bypassing Python stdout.
import subprocess as _subprocess
_orig_popen = _subprocess.Popen

class _QuietCudaPopen(_subprocess.Popen):
    def __init__(self, args, *a, **kw):
        blob = " ".join(str(x) for x in args) if isinstance(args, (list, tuple)) else str(args)
        low = blob.lower()
        if "where" in low or "nvcc" in low or "nvidia-smi" in low:
            kw.setdefault("stdout", _subprocess.DEVNULL)
            kw.setdefault("stderr", _subprocess.DEVNULL)
        super().__init__(args, *a, **kw)

_subprocess.Popen = _QuietCudaPopen
_orig_system = os.system

def _quiet_system(cmd):
    low = str(cmd).lower()
    if "where" in low or "nvcc" in low or "nvidia-smi" in low:
        return 1
    return _orig_system(cmd)

os.system = _quiet_system

import warnings
warnings.filterwarnings("ignore")
import logging
import warnings
warnings.filterwarnings("ignore")
logging.getLogger('ppocr').setLevel(logging.ERROR)

# Suppress stdout/stderr during heavy imports to keep terminal clean
import sys, io
_old_stdout, _old_stderr = sys.stdout, sys.stderr
_sup_out, _sup_err = io.StringIO(), io.StringIO()
sys.stdout, sys.stderr = _sup_out, _sup_err
try:
    import json
    import re
    import uuid
    import cv2
    import numpy as np
    import base64
    from datetime import datetime
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse, HTMLResponse, FileResponse
    from fastapi.middleware.cors import CORSMiddleware
    from starlette.concurrency import run_in_threadpool
    from PIL import Image
    import paddle
    from paddleocr import PaddleOCR

    # TensorFlow + RetinaFace BEFORE ultralytics/YOLO.
    # YOLO's torch mock can leave import state messy; load faces first.
    try:
        import tensorflow as _tf  # noqa: F401
        try:
            _gpus = _tf.config.list_physical_devices('GPU')
            if _gpus:
                for _g in _gpus:
                    _tf.config.experimental.set_memory_growth(_g, True)
                _sup_out.write(f"[GPU] TensorFlow detected GPU: {_gpus}\n")
            else:
                _sup_out.write("[GPU] TensorFlow running on CPU (no GPU visible)\n")
        except Exception as _ge:
            _sup_out.write(f"[GPU] TensorFlow GPU init: {_ge}\n")
        # Touch keras so tensorflow.keras submodule path resolves for RetinaFace.
        from tensorflow.keras.models import Model as _KerasModel  # noqa: F401
    except Exception as e:
        _sup_err.write(f"TensorFlow preload failed: {e}\n")

    try:
        from retinaface import RetinaFace

        _sup_err.write("RetinaFace loaded OK\n")
    except Exception as e:
        RetinaFace = None
        _sup_err.write(f"RetinaFace load failed: {e}\n")

    try:
        from deepface import DeepFace
        _sup_err.write("DeepFace loaded OK\n")
    except Exception as e:
        DeepFace = None
        _sup_err.write(f"DeepFace load failed: {e}\n")
finally:
    sys.stdout, sys.stderr = _old_stdout, _old_stderr
    _subprocess.Popen = _orig_popen
    os.system = _orig_system
    captured = (_sup_err.getvalue() or "") + (_sup_out.getvalue() or "")
    for line in (captured or "").splitlines():
        if "RetinaFace" in line or "DeepFace" in line or "TensorFlow preload" in line or "[GPU]" in line:
            print(line, file=sys.stderr)
    fatal = any(k in captured.lower() for k in ("traceback", "error:", "exception"))
    if fatal and ("RetinaFace load failed" in captured or "DeepFace load failed" in captured):
        print(captured[-2000:], file=sys.stderr)


def _release_torch_mock():
    """Drop the Paddle-only torch mock so EyeTracker can import real PyTorch."""
    try:
        sys.meta_path.remove(_TORCH_MOCK_FINDER)
    except ValueError:
        pass
    for finder in list(sys.meta_path):
        if finder.__class__.__name__ == "TorchMockFinder":
            try:
                sys.meta_path.remove(finder)
            except ValueError:
                pass
    for key in list(sys.modules):
        if key == "torch" or key.startswith("torch."):
            sys.modules.pop(key, None)


_release_torch_mock()

# YOLO is optional for ID-region crop; contour warp is the reliable fallback.
yolo_model = None

# Suppress paddlex logger
import logging
paddlex_logger = logging.getLogger('paddlex')
paddlex_logger.setLevel(logging.ERROR)
for handler in paddlex_logger.handlers:
    paddlex_logger.removeHandler(handler)

def secure_filename(filename: str) -> str:
    """Sanitize uploaded/requested filenames against path traversal without Werkzeug."""
    s = str(filename or "").strip()
    for sep in ("/", "\\"):
        s = s.replace(sep, " ")
    parts = [p for p in s.split() if p]
    cleaned = "_".join(re.sub(r"[^A-Za-z0-9_.-]", "", p) for p in parts).lstrip(".")
    return "" if cleaned in ("", ".", "..") else cleaned


app = FastAPI(title="Verifyyy AI OCR & Biometrics Engine", version="1.0.0")
import auth_validator

# Validate security configuration immediately at application initialization
auth_validator.validate_startup_secrets()
# Security: Enforce explicit CORS allowed origins and request body limits
ALLOWED_ORIGINS = [
    "http://localhost:8081",
    "http://localhost:8082",
    "http://localhost:5174",
    "http://127.0.0.1:8081",
    "http://127.0.0.1:8082",
    "http://127.0.0.1:5174",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=r"https?://.*\.loca\.lt",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 10MB Request payload limit to prevent memory exhaustion / DoS
MAX_CONTENT_LENGTH = 10 * 1024 * 1024


@app.middleware("http")
async def enforce_max_content_length(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_CONTENT_LENGTH:
                return JSONResponse(
                    {"status": "error", "message": "Request payload exceeds 10MB limit"},
                    status_code=413,
                )
        except ValueError:
            pass
    return await call_next(request)


# Ensure upload directory exists — use an absolute path so the folder is always
# python_backend/ocr_uploads/ regardless of the working directory at launch time.
UPLOAD_FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ocr_uploads')
UPLOAD_FOLDER = os.path.abspath(UPLOAD_FOLDER)
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
app.state.upload_folder = UPLOAD_FOLDER


def _save_jpg(path: str, img) -> bool:
    try:
        ok = cv2.imwrite(path, img)
        return bool(ok) and os.path.exists(path) and os.path.getsize(path) > 0
    except Exception:
        return False


def _json_safe(obj):
    """Convert numpy / nested RetinaFace values into plain JSON types."""
    if obj is None or isinstance(obj, (str, bool, int)):
        return obj
    if isinstance(obj, float):
        return float(obj)
    # numpy scalars (float32, int64, bool_, etc.)
    if isinstance(obj, np.generic):
        return obj.item()
    if isinstance(obj, np.ndarray):
        return _json_safe(obj.tolist())
    if isinstance(obj, dict):
        return {str(k): _json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json_safe(v) for v in obj]
    # Fallback: stringify unknown objects rather than crash jsonify
    try:
        json.dumps(obj)
        return obj
    except Exception:
        return str(obj)

HTML_TEMPLATE = """
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Aadhaar / PAN OCR Processing Portal</title>
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;800&display=swap" rel="stylesheet">
    <style>
        :root {
            --bg-color: #0d0f14;
            --card-bg: rgba(22, 28, 45, 0.4);
            --border-color: rgba(255, 255, 255, 0.08);
            --accent-color: #4f46e5;
            --text-color: #e2e8f0;
            --text-muted: #94a3b8;
        }

        body {
            background-color: var(--bg-color);
            color: var(--text-color);
            font-family: 'Outfit', sans-serif;
            margin: 0;
            padding: 40px 20px;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            background-image: radial-gradient(circle at 10% 20%, rgba(79, 70, 229, 0.15) 0%, transparent 40%),
                              radial-gradient(circle at 90% 80%, rgba(99, 102, 241, 0.1) 0%, transparent 45%);
        }

        .container {
            max-width: 950px;
            width: 100%;
            background: var(--card-bg);
            backdrop-filter: blur(16px);
            border: 1px solid var(--border-color);
            border-radius: 24px;
            padding: 40px;
            box-shadow: 0 20px 40px rgba(0, 0, 0, 0.3);
        }

        h1 {
            font-size: 2.5rem;
            font-weight: 800;
            margin-bottom: 8px;
            background: linear-gradient(135deg, #ffffff 0%, #a5b4fc 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }

        p.subtitle {
            color: var(--text-muted);
            margin-top: 0;
            margin-bottom: 40px;
            font-size: 1.1rem;
        }

        .grid {
            display: grid;
            grid-template-columns: 1fr 1.2fr;
            gap: 40px;
        }

        .upload-section {
            border: 2px dashed rgba(255, 255, 255, 0.15);
            border-radius: 16px;
            padding: 30px;
            text-align: center;
            cursor: pointer;
            transition: all 0.3s ease;
            position: relative;
        }

        .upload-section:hover {
            border-color: var(--accent-color);
            background: rgba(79, 70, 229, 0.05);
        }

        .upload-section input[type="file"] {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            opacity: 0;
            cursor: pointer;
        }

        .upload-icon {
            font-size: 3rem;
            margin-bottom: 15px;
            color: #818cf8;
        }

        .btn {
            background: var(--accent-color);
            color: white;
            border: none;
            padding: 12px 30px;
            border-radius: 8px;
            font-weight: 600;
            cursor: pointer;
            transition: opacity 0.2s;
            margin-top: 20px;
            width: 100%;
        }

        .btn:hover {
            opacity: 0.9;
        }

        .preview-box {
            margin-top: 20px;
            display: none;
            border-radius: 12px;
            overflow: hidden;
            border: 1px solid var(--border-color);
        }

        .preview-box img {
            width: 100%;
            display: block;
        }

        .result-section {
            display: flex;
            flex-direction: column;
            gap: 20px;
        }

        .card {
            background: rgba(0, 0, 0, 0.2);
            border: 1px solid var(--border-color);
            border-radius: 16px;
            padding: 24px;
        }

        .card-title {
            font-weight: 600;
            color: #a5b4fc;
            margin-bottom: 15px;
            font-size: 1.1rem;
            text-transform: uppercase;
            letter-spacing: 1px;
        }

        .field {
            display: flex;
            justify-content: space-between;
            border-bottom: 1px solid rgba(255, 255, 255, 0.05);
            padding: 10px 0;
        }

        .field:last-child {
            border-bottom: none;
        }

        .field-name {
            color: var(--text-muted);
        }

        .field-val {
            font-weight: 600;
        }

        .badge {
            padding: 4px 10px;
            border-radius: 6px;
            font-size: 0.85rem;
            font-weight: 600;
        }

        .badge-success { background: rgba(16, 185, 129, 0.2); color: #34d399; }
        .badge-error { background: rgba(239, 68, 68, 0.2); color: #f87171; }

        pre {
            background: rgba(0,0,0,0.3);
            padding: 15px;
            border-radius: 8px;
            overflow-x: auto;
            border: 1px solid var(--border-color);
            font-size: 0.9rem;
            margin: 0;
            color: #a7f3d0;
        }

        .loader {
            display: none;
            text-align: center;
            padding: 20px;
            color: var(--text-muted);
        }

        .loader::after {
            content: "";
            display: inline-block;
            width: 30px;
            height: 30px;
            border: 3px solid rgba(255,255,255,.3);
            border-radius: 50%;
            border-top-color: var(--accent-color);
            animation: spin 1s ease-in-out infinite;
            margin-left: 10px;
            vertical-align: middle;
        }

        @keyframes spin {
            to { transform: rotate(360deg); }
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>Aadhaar / PAN OCR Portal</h1>
        <p class="subtitle" style="margin-bottom: 10px;">Step 1: Upload &amp; Verify Aadhaar or PAN Document</p>
        <div style="display:flex; gap:10px; margin-bottom: 30px;">
            <div style="flex:1; height:6px; border-radius:3px; background: var(--accent-color);"></div>
            <div style="flex:1; height:6px; border-radius:3px; background: rgba(255,255,255,0.1);"></div>
        </div>
        
        <div class="grid">
            <div>
                <form id="upload-form">
                    <div class="upload-section">
                        <div class="upload-icon">📁</div>
                        <h3>Choose or drag image here</h3>
                        <p style="color: var(--text-muted); font-size: 0.9rem;">Supports Aadhaar or PAN Card (JPG, PNG) — document type is auto-detected</p>
                        <input type="file" id="file-input" name="file" accept="image/*" required>
                    </div>
                    <button type="submit" class="btn">Process Image</button>
                </form>

                <div class="preview-box" id="preview-box">
                    <h4 style="margin: 15px; color: #a5b4fc;">Original Upload:</h4>
                    <img id="image-preview" src="">
                </div>
            </div>

            <div class="result-section">
                <div class="loader" id="loader">Running Pipeline...</div>
                
                <div id="results" style="display: none;">
                    <div class="card">
                        <div class="card-title">Parsed Output &nbsp; <span class="badge" id="doc-type-badge">-</span></div>
                        <div class="field">
                            <span class="field-name">Name</span>
                            <span class="field-val" id="res-name">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Date of Birth</span>
                            <span class="field-val" id="res-dob">-</span>
                        </div>
                        <div class="field" id="gender-row">
                            <span class="field-name">Gender</span>
                            <span class="field-val" id="res-gender">-</span>
                        </div>
                        <div class="field" id="father-row" style="display: none;">
                            <span class="field-name">Father's Name</span>
                            <span class="field-val" id="res-father">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name" id="id-num-label">Aadhaar Number</span>
                            <span class="field-val" id="res-idnum">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name" id="check-label">Verhoeff Check</span>
                            <span id="res-valid">-</span>
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-title">Quality & Pipeline</div>
                        <div class="field">
                            <span class="field-name">Resolution</span>
                            <span class="field-val" id="res-dim">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Blur Score</span>
                            <span class="field-val" id="res-blur">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Lighting</span>
                            <span class="field-val" id="res-light">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Face Detected</span>
                            <span class="field-val" id="res-face">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Half Card Check</span>
                            <span class="field-val" id="res-half">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Warp Corrected</span>
                            <span class="field-val" id="res-warp">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">OCR Confidence</span>
                            <span class="field-val" id="res-conf">-</span>
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-title">Raw Text Lines</div>
                        <pre id="raw-text"></pre>
                    </div>

                    <div class="card" id="processed-card" style="display: none;">
                        <div class="card-title">Corrected/Enhanced Image</div>
                        <img id="processed-image" src="" style="width:100%; border-radius:8px; border: 1px solid var(--border-color);">
                    </div>

                    <div class="card" id="face-card" style="display: none;">
                        <div class="card-title">Extracted Face (112x112)</div>
                        <div style="text-align: center; padding: 10px;">
                            <img id="extracted-face" src="" style="width:112px; height:112px; border-radius:8px; border: 2px solid var(--accent-color); object-fit: cover;">
                        </div>
                    </div>

                    <button id="proceed-btn" class="btn" style="display: none; background: #10b981;">Step 1 Passed &check; &nbsp; Proceed to Step 2: Live Verification &rarr;</button>
                </div>
            </div>
        </div>
    </div>

    <script>
        let step1FaceFilename = "";
        const fileInput = document.getElementById('file-input');
        const imgPreview = document.getElementById('image-preview');
        const previewBox = document.getElementById('preview-box');
        const uploadForm = document.getElementById('upload-form');
        const loader = document.getElementById('loader');
        const results = document.getElementById('results');

        fileInput.addEventListener('change', function() {
            const file = this.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = function(e) {
                    imgPreview.src = e.target.result;
                    previewBox.style.display = 'block';
                }
                reader.readAsDataURL(file);
            }
        });

        uploadForm.addEventListener('submit', async function(e) {
            e.preventDefault();
            const formData = new FormData(this);
            
            loader.style.display = 'block';
            results.style.display = 'none';

            try {
                const resp = await fetch('/api/v1/ocr', {
                    method: 'POST',
                    body: formData
                });
                const data = await resp.json();

                if (data.status === 'success') {
                    // Populate fields
                    const docType = data.parsed_fields.document_type || 'UNKNOWN';
                    const docBadge = document.getElementById('doc-type-badge');
                    docBadge.innerText = docType === 'PAN' ? 'PAN CARD' : (docType === 'AADHAAR' ? 'AADHAAR CARD' : 'UNKNOWN');
                    docBadge.className = 'badge ' + (docType === 'UNKNOWN' ? 'badge-error' : 'badge-success');

                    document.getElementById('res-name').innerText = data.parsed_fields.name || 'Not Found';
                    document.getElementById('res-dob').innerText = data.parsed_fields.dob || 'Not Found';

                    let isValid = false;
                    let idNumber = '';
                    if (docType === 'PAN') {
                        document.getElementById('gender-row').style.display = 'none';
                        document.getElementById('father-row').style.display = 'flex';
                        document.getElementById('res-father').innerText = data.parsed_fields.father_name || 'Not Found';
                        document.getElementById('id-num-label').innerText = 'PAN Number';
                        document.getElementById('check-label').innerText = 'Format Check';
                        idNumber = data.parsed_fields.pan_number;
                        isValid = data.parsed_fields.pan_number_validated;
                    } else {
                        document.getElementById('gender-row').style.display = 'flex';
                        document.getElementById('father-row').style.display = 'none';
                        document.getElementById('res-gender').innerText = data.parsed_fields.gender || 'Not Found';
                        document.getElementById('id-num-label').innerText = 'Aadhaar Number';
                        document.getElementById('check-label').innerText = 'Verhoeff Check';
                        idNumber = data.parsed_fields.aadhaar_number;
                        isValid = data.parsed_fields.aadhaar_number_validated;
                    }
                    document.getElementById('res-idnum').innerText = idNumber || 'Not Found';

                    const validBadge = document.getElementById('res-valid');
                    validBadge.className = isValid ? 'badge badge-success' : 'badge badge-error';
                    validBadge.innerText = isValid ? 'VALID' : 'INVALID';

                    document.getElementById('res-dim').innerText = data.quality_check.dimensions;
                    document.getElementById('res-blur').innerText = `${data.quality_check.blur_variance} (${data.quality_check.blur_status})`;
                    document.getElementById('res-light').innerText = data.quality_check.brightness_status;
                    
                    const faceStatus = data.quality_check.face_visible ? 
                        (data.quality_check.face_not_cropped && data.quality_check.face_not_too_small ? 'OK' : 'CROPPED/SMALL') : 'NOT FOUND';
                    document.getElementById('res-face').innerText = faceStatus;
                    document.getElementById('res-half').innerText = data.quality_check.is_half_card ? 'YES (Rejected)' : 'NO (OK)';

                    document.getElementById('res-warp').innerText = data.perspective_corrected ? 'Yes' : 'No';
                    document.getElementById('res-conf').innerText = `${data.ocr_confidence}%`;

                    document.getElementById('raw-text').innerText = data.raw_text.join('\\n') || 'Empty';

                    if (data.processed_image_url) {
                        const procImg = document.getElementById('processed-image');
                        procImg.src = data.processed_image_url;
                        document.getElementById('processed-card').style.display = 'block';
                    } else {
                        document.getElementById('processed-card').style.display = 'none';
                    }

                    if (data.face_image_url) {
                        step1FaceFilename = data.face_image_url.split('/').pop();
                        const faceImg = document.getElementById('extracted-face');
                        faceImg.src = data.face_image_url;
                        document.getElementById('face-card').style.display = 'block';
                    } else {
                        document.getElementById('face-card').style.display = 'none';
                    }

                    results.style.display = 'block';
                    
                    // Always persist the uploaded face crop for live cross-verify.
                    if (step1FaceFilename) {
                        localStorage.setItem('step1FaceFilename', step1FaceFilename);
                    }
                    // Show proceed button if validation passes
                    if (isValid) {
                        document.getElementById('proceed-btn').style.display = 'block';
                    } else {
                        document.getElementById('proceed-btn').style.display = 'none';
                    }
                } else {
                    alert('OCR Error: ' + (data.error || 'Unknown error'));
                }
            } catch (err) {
                alert('Connection Error: ' + err.message);
            } finally {
                loader.style.display = 'none';
            }
        });

        // --- STEP 2 LOGIC ---
        document.getElementById('proceed-btn').addEventListener('click', () => {
            window.location.href = '/live';
        });
    </script>
</body>
</html>
"""

STEP2_HTML_TEMPLATE = """
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Live Verification - Step 2</title>
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;800&display=swap" rel="stylesheet">
    <style>
        :root {
            --bg-color: #0d0f14;
            --card-bg: rgba(22, 28, 45, 0.4);
            --border-color: rgba(255, 255, 255, 0.08);
            --accent-color: #4f46e5;
            --text-color: #e2e8f0;
            --text-muted: #94a3b8;
        }

        body {
            background-color: var(--bg-color);
            color: var(--text-color);
            font-family: 'Outfit', sans-serif;
            margin: 0;
            padding: 40px 20px;
            display: flex;
            justify-content: center;
            align-items: flex-start;
            min-height: 100vh;
            background-image: radial-gradient(circle at 10% 20%, rgba(79, 70, 229, 0.15) 0%, transparent 40%),
                              radial-gradient(circle at 90% 80%, rgba(99, 102, 241, 0.1) 0%, transparent 45%);
        }

        .container {
            max-width: 950px;
            width: 100%;
            background: var(--card-bg);
            backdrop-filter: blur(16px);
            border: 1px solid var(--border-color);
            border-radius: 24px;
            padding: 40px;
            box-shadow: 0 20px 40px rgba(0, 0, 0, 0.3);
        }

        h1 {
            font-size: 2.5rem;
            font-weight: 800;
            margin-bottom: 8px;
            background: linear-gradient(135deg, #ffffff 0%, #a5b4fc 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }

        p.subtitle {
            color: var(--text-muted);
            margin-top: 0;
            margin-bottom: 10px;
            font-size: 1.1rem;
        }

        .grid {
            display: grid;
            grid-template-columns: 1fr 1.2fr;
            gap: 40px;
        }

        .video-container {
            position: relative;
            width: 100%;
            border-radius: 16px;
            overflow: hidden;
            border: 2px solid var(--border-color);
            background: #000;
        }

        video {
            width: 100%;
            display: block;
            transform: scaleX(-1); /* Mirror effect */
        }

        .btn {
            background: var(--accent-color);
            color: white;
            border: none;
            padding: 12px 30px;
            border-radius: 8px;
            font-weight: 600;
            cursor: pointer;
            transition: opacity 0.2s;
            margin-top: 20px;
            width: 100%;
            text-align: center;
            text-decoration: none;
            display: block;
            box-sizing: border-box;
        }

        .btn:hover {
            opacity: 0.9;
        }

        .result-section {
            display: flex;
            flex-direction: column;
            gap: 20px;
        }

        .card {
            background: rgba(0, 0, 0, 0.2);
            border: 1px solid var(--border-color);
            border-radius: 16px;
            padding: 24px;
        }

        .card-title {
            font-weight: 600;
            color: #a5b4fc;
            margin-bottom: 15px;
            font-size: 1.1rem;
            text-transform: uppercase;
            letter-spacing: 1px;
        }

        .field {
            display: flex;
            justify-content: space-between;
            border-bottom: 1px solid rgba(255, 255, 255, 0.05);
            padding: 10px 0;
        }

        .field:last-child {
            border-bottom: none;
        }

        .field-name {
            color: var(--text-muted);
        }

        .field-val {
            font-weight: 600;
        }

        .badge {
            padding: 4px 10px;
            border-radius: 6px;
            font-size: 0.85rem;
            font-weight: 600;
        }

        .badge-success { background: rgba(16, 185, 129, 0.2); color: #34d399; }
        .badge-error { background: rgba(239, 68, 68, 0.2); color: #f87171; }

        .loader {
            display: none;
            text-align: center;
            padding: 20px;
            color: var(--text-muted);
        }

        .loader::after {
            content: "";
            display: inline-block;
            width: 30px;
            height: 30px;
            border: 3px solid rgba(255,255,255,.3);
            border-radius: 50%;
            border-top-color: var(--accent-color);
            animation: spin 1s ease-in-out infinite;
            margin-left: 10px;
            vertical-align: middle;
        }

        @keyframes spin {
            to { transform: rotate(360deg); }
        }

        .warning-box {
            background: rgba(239, 68, 68, 0.1);
            border: 1px solid rgba(239, 68, 68, 0.3);
            color: #f87171;
            padding: 20px;
            border-radius: 12px;
            text-align: center;
            margin-bottom: 20px;
        }
    </style>
</head>
<body>
    <div class="container">
        <div style="display: flex; justify-content: space-between; align-items: center;">
            <h1>Live Verification</h1>
            <a href="/" class="btn" style="width: auto; margin-top: 0;">&larr; Back to Step 1</a>
        </div>
        <p class="subtitle" style="margin-bottom: 10px;">Step 2: Live Face &amp; Document Match</p>
        <div style="display:flex; gap:10px; margin-bottom: 30px;">
            <div style="flex:1; height:6px; border-radius:3px; background: var(--accent-color);"></div>
            <div style="flex:1; height:6px; border-radius:3px; background: var(--accent-color);"></div>
        </div>
        <p class="subtitle">Hold your Aadhaar or PAN card next to your face and click Capture</p>
        
        <div class="grid">
            <div>
                <div class="video-container">
                    <video id="webcam" autoplay playsinline></video>
                </div>
                <button id="capture-btn" class="btn">Capture &amp; Verify</button>
                <canvas id="canvas" style="display: none;"></canvas>
            </div>
            
            <div class="result-section">
                <div class="loader" id="loader">Processing Frame...</div>
                
                <div id="results" style="display: none;">
                    <div class="card" id="face-card">
                        <div class="card-title">Live Face Extracted</div>
                        <div style="text-align: center; padding: 10px;">
                            <img id="extracted-face" src="" style="width:112px; height:112px; border-radius:8px; border: 2px solid var(--accent-color); object-fit: cover;">
                        </div>
                    </div>

                    <div class="card" id="live-doc-card" style="display: none;">
                        <div class="card-title">Analyzed Document</div>
                        <img id="live-doc-image" src="" style="width:100%; border-radius:8px; border: 1px solid var(--border-color);">
                    </div>

                    <div class="card">
                        <div class="card-title">Extracted ID Details &nbsp; <span class="badge" id="doc-type-badge">-</span></div>
                        <div class="field">
                            <span class="field-name" id="id-num-label">ID Number</span>
                            <span class="field-val" id="res-idnum">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name" id="check-label">Format Check</span>
                            <span id="res-valid">-</span>
                        </div>
                        <div class="field">
                            <span class="field-name">Face Match (Step 1 vs Live)</span>
                            <span id="res-face-match">-</span>
                        </div>
                    </div>

                    <button id="finish-btn" class="btn" style="display: none; background: #10b981;">Verification Complete &check;</button>
                </div>
            </div>
        </div>
    </div>

    <script>
        const video = document.getElementById('webcam');
        const canvas = document.getElementById('canvas');
        const captureBtn = document.getElementById('capture-btn');
        const loader = document.getElementById('loader');
        const results = document.getElementById('results');
        const finishBtn = document.getElementById('finish-btn');

        // Request webcam access
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } } })
            .then(stream => { 
                video.srcObject = stream; 
            })
            .catch(err => { 
                alert("Webcam access denied or unavailable: " + err); 
            });

        captureBtn.addEventListener('click', async () => {
            // Draw video frame to canvas
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            
            // Draw normally without mirroring so OCR can read the text correctly
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            
            // Convert to base64
            const base64Image = canvas.toDataURL('image/jpeg', 0.9);
            
            loader.style.display = 'block';
            results.style.display = 'none';
            finishBtn.style.display = 'none';
            
            try {
                const resp = await fetch('/api/v1/live_verify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ 
                        image: base64Image,
                        step1_face: localStorage.getItem('step1FaceFilename') || ''
                    })
                });
                const data = await resp.json();
                
                if (data.status === 'success') {
                    const docType = data.parsed_fields.document_type || 'UNKNOWN';
                    const docBadge = document.getElementById('doc-type-badge');
                    docBadge.innerText = docType === 'PAN' ? 'PAN CARD' : (docType === 'AADHAAR' ? 'AADHAAR CARD' : 'UNKNOWN');
                    docBadge.className = 'badge ' + (docType === 'UNKNOWN' ? 'badge-error' : 'badge-success');

                    let isValid = false;
                    let idNumber = '';
                    if (docType === 'PAN') {
                        document.getElementById('id-num-label').innerText = 'PAN Number';
                        document.getElementById('check-label').innerText = 'Format Check';
                        idNumber = data.parsed_fields.pan_number;
                        isValid = data.parsed_fields.pan_number_validated;
                    } else {
                        document.getElementById('id-num-label').innerText = 'Aadhaar Number';
                        document.getElementById('check-label').innerText = 'Verhoeff Check';
                        idNumber = data.parsed_fields.aadhaar_number;
                        isValid = data.parsed_fields.aadhaar_number_validated;
                    }
                    document.getElementById('res-idnum').innerText = idNumber || 'Not Found';

                    const validBadge = document.getElementById('res-valid');
                    validBadge.className = isValid ? 'badge badge-success' : 'badge badge-error';
                    validBadge.innerText = isValid ? 'VALID' : 'INVALID';
                    
                    const faceMatchBadge = document.getElementById('res-face-match');
                    if (data.face_match === true) {
                        faceMatchBadge.className = 'badge badge-success';
                        faceMatchBadge.innerText = 'MATCHED';
                    } else if (data.face_match === false) {
                        faceMatchBadge.className = 'badge badge-error';
                        faceMatchBadge.innerText = 'NOT MATCHED';
                    } else {
                        faceMatchBadge.className = 'badge';
                        faceMatchBadge.innerText = 'N/A (no uploaded face)';
                    }
                    
                    if (data.face_image_url) {
                        document.getElementById('extracted-face').src = data.face_image_url;
                        document.getElementById('face-card').style.display = 'block';
                    } else {
                        document.getElementById('face-card').style.display = 'none';
                    }
                    
                    if (data.processed_image_url) {
                        document.getElementById('live-doc-image').src = data.processed_image_url;
                        document.getElementById('live-doc-card').style.display = 'block';
                    } else {
                        document.getElementById('live-doc-card').style.display = 'none';
                    }
                    
                    results.style.display = 'block';

                    if (isValid) {
                        finishBtn.style.display = 'block';
                    }
                } else {
                    alert('Verification Error: ' + (data.error || 'Unknown error'));
                }
            } catch (err) {
                alert('Connection Error: ' + err.message);
            } finally {
                loader.style.display = 'none';
            }
        });

        finishBtn.addEventListener('click', () => {
            alert('eKYC Verification completed successfully!');
        });
    </script>
</body>
</html>
"""

# Initialize PaddleOCR (auto-detects CUDA GPU with graceful CPU fallback)
_paddle_use_gpu = False
try:
    if paddle.device.is_compiled_with_cuda() and paddle.device.cuda.device_count() > 0:
        _paddle_use_gpu = True
        print(f"[GPU] PaddleOCR running on GPU: {paddle.device.get_device()}", flush=True)
    else:
        print("[GPU] PaddleOCR running in CPU mode (no GPU detected)", flush=True)
except Exception as _pe:
    print(f"[GPU] Paddle device check fallback to CPU: {_pe}", flush=True)

if _paddle_use_gpu:
    try:
        paddle.set_device("gpu")
    except Exception:
        paddle.set_device("cpu")
else:
    try:
        paddle.set_device("cpu")
    except Exception:
        pass

from concurrent.futures import ThreadPoolExecutor

_OCR_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="paddleocr")


def _init_paddle_ocr():
    return PaddleOCR(use_textline_orientation=True, lang="en", enable_mkldnn=False)


# Initialize PaddleOCR inside its dedicated single-worker thread so C++ thread-local
# predictor state always executes on the same OS thread that created it (safe under ASGI & Windows).
ocr = _OCR_EXECUTOR.submit(_init_paddle_ocr).result()


def _ocr_infer(image_path: str):
    return _OCR_EXECUTOR.submit(lambda: ocr.ocr(image_path)).result()



# Verhoeff Algorithm for Aadhaar Validation
VERHOEFF_TABLE_D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
]

VERHOEFF_TABLE_P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
]

VERHOEFF_TABLE_INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9]

def validate_verhoeff(num_str: str) -> bool:
    try:
        numbers = [int(x) for x in num_str]
        numbers.reverse()
        c = 0
        for i, val in enumerate(numbers):
            c = VERHOEFF_TABLE_D[c][VERHOEFF_TABLE_P[i % 8][val]]
        return c == 0
    except ValueError:
        return False

# Image Quality Check
def check_image_quality(img_np):
    gray = cv2.cvtColor(img_np, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    img_area = h * w
    
    # 1. Size and Aspect Ratio (Half card check)
    size_ok = (h >= 400 and w >= 400)
    aspect_ratio = max(w, h) / min(w, h)
    # Aadhaar card is ~1.58. If it's < 1.2 or > 2.2, it might be a half card or badly cropped
    is_half_card = aspect_ratio < 1.2 or aspect_ratio > 2.2
    
    # 2. Blurry check (Laplacian variance)
    laplacian_var = cv2.Laplacian(gray, cv2.CV_64F).var()
    blur_status = "OK" if laplacian_var > 100.0 else "BLURRY"
    
    # 3. Brightness/Contrast (Overexposed / Too Dark)
    avg_brightness = np.mean(gray)
    brightness_status = "OK"
    if avg_brightness < 40:
        brightness_status = "TOO_DARK"
    elif avg_brightness > 220:
        brightness_status = "OVEREXPOSED"

    # 4. Face Detection (Visible, Not Cropped, Not Too Small)
    face_visible = False
    face_not_cropped = True
    face_not_too_small = True
    faces = []
    if hasattr(cv2, "CascadeClassifier"):
        haar_path = os.path.join(
            os.path.dirname(__file__),
            "..",
            "eye_tracking",
            "fgi_eye_tracker",
            "data",
            "haarcascade_frontalface_default.xml",
        )
        haar_path = os.path.abspath(haar_path)
        if not os.path.isfile(haar_path):
            haar_dir = getattr(getattr(cv2, "data", None), "haarcascades", "") or ""
            haar_path = os.path.join(haar_dir, "haarcascade_frontalface_default.xml")
        try:
            face_cascade = cv2.CascadeClassifier(haar_path)
            if not face_cascade.empty():
                faces = face_cascade.detectMultiScale(
                    gray, scaleFactor=1.1, minNeighbors=5, minSize=(30, 30)
                )
        except Exception:
            faces = []

    if len(faces) > 0:
        face_visible = True
        # Get the largest face
        fx, fy, fw, fh = max(faces, key=lambda rect: rect[2] * rect[3])
        face_area = fw * fh

        # Check if too small (e.g., face is less than 0.5% of the image)
        if (face_area / img_area) < 0.005:
            face_not_too_small = False

        # Check if cropped (too close to the edge)
        margin = int(min(w, h) * 0.02) # 2% margin
        if fx < margin or fy < margin or (fx + fw) > (w - margin) or (fy + fh) > (h - margin):
            face_not_cropped = False

    # 5. Compression Artifacts
    # We use blur_variance and resolution as a proxy for heavy compression/bad screenshots
    # If it's very blurry and small, it's likely a bad screenshot.
    
    passed = (
        size_ok and
        not is_half_card and
        blur_status == "OK" and
        brightness_status == "OK" and
        face_visible and
        face_not_cropped and
        face_not_too_small
    )
        
    return {
        "dimensions": f"{w}x{h}",
        "resolution_ok": size_ok,
        "is_half_card": is_half_card,
        "blur_variance": round(laplacian_var, 2),
        "blur_status": blur_status,
        "average_brightness": round(avg_brightness, 2),
        "brightness_status": brightness_status,
        "face_visible": face_visible,
        "face_not_cropped": face_not_cropped,
        "face_not_too_small": face_not_too_small,
        "passed": passed
    }

# Document Detection & Perspective Correction (YOLO + Contour Fallback)
def detect_and_warp_document(img_np):
    h, w, _ = img_np.shape
    
    # YOLO Document Detection (if YOLO is available and trained)
    # We use a bounding box to crop the region of interest first
    if yolo_model is not None:
        try:
            results = yolo_model(img_np, verbose=False)
            if len(results) > 0 and len(results[0].boxes) > 0:
                # Get the highest confidence box
                box = results[0].boxes[0].xyxy[0].cpu().numpy()
                x1, y1, x2, y2 = map(int, box)
                
                # Add some padding
                pad = 20
                x1 = max(0, x1 - pad)
                y1 = max(0, y1 - pad)
                x2 = min(w, x2 + pad)
                y2 = min(h, y2 + pad)
                
                img_np = img_np[y1:y2, x1:x2]
                h, w, _ = img_np.shape
        except Exception as e:
            print(f"YOLO detection failed, falling back to full image: {e}")

    gray = cv2.cvtColor(img_np, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edged = cv2.Canny(blurred, 50, 150)
    
    contours, _ = cv2.findContours(edged.copy(), cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    contours = sorted(contours, key=cv2.contourArea, reverse=True)[:5]
    
    doc_contour = None
    img_area = h * w
    for c in contours:
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.02 * peri, True)
        if len(approx) == 4:
            area = cv2.contourArea(c)
            # Only warp if the detected rectangle is at least 20% of the image
            # This prevents cropping to tiny inner rectangles like a photo box in a scanned document
            if area > (img_area * 0.2):
                doc_contour = approx
                break
            
    if doc_contour is not None:
        # Perspective Correction (Warp)
        pts = doc_contour.reshape(4, 2)
        rect = np.zeros((4, 2), dtype="float32")
        
        s = pts.sum(axis=1)
        rect[0] = pts[np.argmin(s)]
        rect[2] = pts[np.argmax(s)]
        
        diff = np.diff(pts, axis=1)
        rect[1] = pts[np.argmin(diff)]
        rect[3] = pts[np.argmax(diff)]
        
        (tl, tr, br, bl) = rect
        widthA = np.sqrt(((br[0] - bl[0]) ** 2) + ((br[1] - bl[1]) ** 2))
        widthB = np.sqrt(((tr[0] - tl[0]) ** 2) + ((tr[1] - tl[1]) ** 2))
        maxWidth = max(int(widthA), int(widthB))
        
        heightA = np.sqrt(((tr[0] - br[0]) ** 2) + ((tr[1] - br[1]) ** 2))
        heightB = np.sqrt(((tl[0] - bl[0]) ** 2) + ((tl[1] - bl[1]) ** 2))
        maxHeight = max(int(heightA), int(heightB))
        
        dst = np.array([
            [0, 0],
            [maxWidth - 1, 0],
            [maxWidth - 1, maxHeight - 1],
            [0, maxHeight - 1]
        ], dtype="float32")
        
        M = cv2.getPerspectiveTransform(rect, dst)
        warped = cv2.warpPerspective(img_np, M, (maxWidth, maxHeight))
        return warped, True
    
    return img_np, False

def _apply_clahe(img_np, clip_limit=2.0):
    """Mild LAB CLAHE — strong enough for shadows, gentle enough for PaddleOCR."""
    lab = cv2.cvtColor(img_np, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(8, 8))
    cl = clahe.apply(l)
    limg = cv2.merge((cl, a, b))
    return cv2.cvtColor(limg, cv2.COLOR_LAB2BGR)


def _maybe_upscale_for_ocr(img_np):
    """Upscale only small/soft images. Aggressive FSRCNN on sharp scans hurts Latin OCR."""
    h, w = img_np.shape[:2]
    min_side = min(h, w)
    gray = cv2.cvtColor(img_np, cv2.COLOR_BGR2GRAY)
    blur_var = cv2.Laplacian(gray, cv2.CV_64F).var()

    # Already high-res and sharp — leave geometry alone
    if min_side >= 900 and blur_var >= 80:
        return img_np

    need_sr = min_side < 700 or blur_var < 60
    if not need_sr:
        if min_side < 1000:
            scale = 1.5
            return cv2.resize(
                img_np,
                (int(w * scale), int(h * scale)),
                interpolation=cv2.INTER_CUBIC,
            )
        return img_np

    try:
        sr = cv2.dnn_superres.DnnSuperResImpl_create()
        model_path = os.path.join(os.path.dirname(__file__), "FSRCNN_x2.pb")
        if os.path.exists(model_path):
            sr.readModel(model_path)
            sr.setModel("fsrcnn", 2)
            return sr.upsample(img_np)
    except Exception as e:
        print(f"Super-resolution failed, falling back to cubic resize: {e}")

    return cv2.resize(img_np, (w * 2, h * 2), interpolation=cv2.INTER_CUBIC)


def enhance_image_for_ocr(img_np):
    """
    OCR-safe enhancement.

    Post-integration Level-2 pipeline (always FSRCNN + heavy denoise + unsharp)
    corrupted Latin text on clear Aadhaar scans (e.g. 'Dinesh S' → 'UDSIL IFTHIBLD').
    Prefer mild CLAHE; only upscale/denoise when the source is small or soft.
    """
    img_np = _maybe_upscale_for_ocr(img_np)
    enhanced = _apply_clahe(img_np, clip_limit=2.0)

    gray = cv2.cvtColor(enhanced, cv2.COLOR_BGR2GRAY)
    blur_var = cv2.Laplacian(gray, cv2.CV_64F).var()
    # Light denoise only for noisy/soft sources — skip on sharp cards
    if blur_var < 120:
        enhanced = cv2.fastNlMeansDenoisingColored(enhanced, None, 6, 6, 7, 21)

    return enhanced


def prepare_ocr_candidates(img_np):
    """
    Build 1–2 images for PaddleOCR and keep the best read.
    Candidate A: mild enhance (primary).
    Candidate B: raw warped crop when primary text looks weak.
    """
    mild = enhance_image_for_ocr(img_np)
    return [("mild", mild), ("raw", img_np.copy())]

# Face Extraction & Alignment using RetinaFace + fallback
def _face_detection_candidates(primary_bgr, original_bgr=None):
    """
    Build candidate images for face extraction, from most likely to least likely.
    """
    candidates = []
    if primary_bgr is not None:
        candidates.append(("warped", primary_bgr))

        # Mild contrast enhancement can help on dim camera frames.
        try:
            candidates.append(("warped_clahe", _apply_clahe(primary_bgr, clip_limit=2.0)))
        except Exception:
            pass

    if original_bgr is not None:
        candidates.append(("original", original_bgr))
        try:
            candidates.append(("original_clahe", _apply_clahe(original_bgr, clip_limit=2.0)))
        except Exception:
            pass
    return candidates


def _square_face_crop_coords(x1, y1, x2, y2, iw, ih, mode="doc"):
    """
    mode=doc: generous crop for uploaded ID scans.
    mode=tight: live webcam — stay on the face so a held ID card is not included.
    """
    bw = max(1, int(x2 - x1))
    bh = max(1, int(y2 - y1))
    if mode == "tight":
        left_pad = int(bw * 0.10)
        right_pad = int(bw * 0.10)
        top_pad = int(bh * 0.16)
        bottom_pad = int(bh * 0.12)
        size_mult = 1.12
    else:
        left_pad = int(bw * 0.20)
        right_pad = int(bw * 0.20)
        top_pad = int(bh * 0.40)
        bottom_pad = int(bh * 0.30)
        size_mult = 1.5
    ex1 = int(x1) - left_pad
    ey1 = int(y1) - top_pad
    ex2 = int(x2) + right_pad
    ey2 = int(y2) + bottom_pad
    ew = max(1, ex2 - ex1)
    eh = max(1, ey2 - ey1)
    size = int(max(max(bw, bh) * size_mult, ew, eh))
    cx = (int(x1) + int(x2)) / 2.0
    cy = (int(y1) + int(y2)) / 2.0
    half = size / 2.0
    sx1 = int(round(cx - half))
    sy1 = int(round(cy - half))
    sx2 = sx1 + size
    sy2 = sy1 + size
    if sx1 < 0:
        sx2 -= sx1
        sx1 = 0
    if sy1 < 0:
        sy2 -= sy1
        sy1 = 0
    if sx2 > iw:
        sx1 -= (sx2 - iw)
        sx2 = iw
    if sy2 > ih:
        sy1 -= (sy2 - ih)
        sy2 = ih
    sx1 = max(0, sx1)
    sy1 = max(0, sy1)
    sx2 = min(iw, sx2)
    sy2 = min(ih, sy2)
    if sx2 <= sx1 or sy2 <= sy1:
        return None
    return sx1, sy1, sx2, sy2


def _save_debug_crop(crop):
    try:
        path = os.path.join(UPLOAD_FOLDER, "debug_crop.jpg")
        cv2.imwrite(path, crop)
    except Exception:
        pass


def _opencv_face_fallback(img_bgr):
    """
    Last-resort fallback if RetinaFace misses.
    """
    try:
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        face_cascade = cv2.CascadeClassifier(cascade_path)
        if face_cascade.empty():
            return None
        faces = face_cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(24, 24))
        if faces is None or len(faces) == 0:
            return None
        x, y, w, h = max(faces, key=lambda f: f[2] * f[3])
        ih, iw = img_bgr.shape[:2]
        box = _square_face_crop_coords(x, y, x + w, y + h, iw, ih, mode="tight")
        if box is None:
            return None
        x1, y1, x2, y2 = box
        crop = img_bgr[y1:y2, x1:x2]
        if crop.size == 0:
            return None
        _save_debug_crop(crop)
        return cv2.resize(crop, (112, 112), interpolation=cv2.INTER_AREA), {
            "source": "opencv_haar",
            "confidence": None,
            "bbox": [int(x1), int(y1), int(x2), int(y2)],
            "landmarks": None,
            "aligned": False,
        }
    except Exception:
        return None


def _to_3point(landmarks):
    if not isinstance(landmarks, dict):
        return None
    le = landmarks.get("left_eye")
    re = landmarks.get("right_eye")
    no = landmarks.get("nose")
    if not le or not re or not no:
        return None
    try:
        return np.float32([[float(le[0]), float(le[1])], [float(re[0]), float(re[1])], [float(no[0]), float(no[1])]])
    except Exception:
        return None


def _align_and_crop_from_detection(img_bgr, det, crop_mode="doc"):
    """
    Original image → RetinaFace bbox → expand → square crop
    → eye alignment on that crop → final square → 112×112.
    Never resize before padding/crop.
    """
    facial_area = det.get("facial_area") or det.get("bbox")
    landmarks = det.get("landmarks")
    if not facial_area or len(facial_area) != 4:
        return None, None

    x1, y1, x2, y2 = [int(v) for v in facial_area]
    ih, iw = img_bgr.shape[:2]
    if x2 <= x1 or y2 <= y1:
        return None, None

    box = _square_face_crop_coords(x1, y1, x2, y2, iw, ih, mode=crop_mode)
    if box is None:
        return None, None
    sx1, sy1, sx2, sy2 = box
    crop = img_bgr[sy1:sy2, sx1:sx2]
    if crop.size == 0:
        return None, None

    _save_debug_crop(crop)
    



    aligned = False
    three = _to_3point(landmarks)
    if three is not None:
        pts = three.copy()
        pts[:, 0] -= float(sx1)
        pts[:, 1] -= float(sy1)
        # Ignore RetinaFace L/R labels — swapped eyes produced a ~180° rotation.
        if pts[0][0] > pts[1][0]:
            pts[[0, 1]] = pts[[1, 0]]
        le_x, le_y = float(pts[0][0]), float(pts[0][1])
        re_x, re_y = float(pts[1][0]), float(pts[1][1])
        nose_x, nose_y = float(pts[2][0]), float(pts[2][1])
        eyes_y = (le_y + re_y) / 2.0
        # Image y grows downward; eyes must sit above the nose. Otherwise the
        # crop (or the whole frame) is inverted.
        if nose_y < eyes_y:
            crop = cv2.rotate(crop, cv2.ROTATE_180)
            ch, cw = crop.shape[:2]
            pts[:, 0] = cw - 1 - pts[:, 0]
            pts[:, 1] = ch - 1 - pts[:, 1]
            if pts[0][0] > pts[1][0]:
                pts[[0, 1]] = pts[[1, 0]]
            le_x, le_y = float(pts[0][0]), float(pts[0][1])
            re_x, re_y = float(pts[1][0]), float(pts[1][1])
            aligned = True
        dx = re_x - le_x
        dy = re_y - le_y
        angle = float(np.degrees(np.arctan2(dy, dx))) if (abs(dx) > 1e-3 or abs(dy) > 1e-3) else 0.0
        if 0.8 < abs(angle) <= 45.0:
            ch, cw = crop.shape[:2]
            M = cv2.getRotationMatrix2D((cw / 2.0, ch / 2.0), angle, 1.0)
            crop = cv2.warpAffine(
                crop, M, (cw, ch),
                flags=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_REPLICATE,
            )
            aligned = True

    # Final square crop from the (possibly rotated) expanded region.
    ch, cw = crop.shape[:2]
    side = min(ch, cw)
    y0 = (ch - side) // 2
    x0 = (cw - side) // 2
    final = crop[y0:y0 + side, x0:x0 + side]
    if final.size == 0:
        final = crop

    return cv2.resize(final, (112, 112), interpolation=cv2.INTER_AREA), aligned


def _detect_faces_on_image(img_bgr, source_label="frame", crop_mode="doc"):
    """
    Run RetinaFace (then OpenCV fallback) and return every face found.
    Each item: {"face": 112x112 BGR, "area": int, "meta": dict}
    Sorted largest-area first.
    """
    found = []
    if img_bgr is None or getattr(img_bgr, "size", 0) == 0:
        return found

    if RetinaFace is not None:
        try:
            rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
            detections = RetinaFace.detect_faces(rgb)
            if detections and isinstance(detections, dict):
                for _, det in detections.items():
                    if not isinstance(det, dict):
                        continue
                    area_box = det.get("facial_area") or [0, 0, 0, 0]
                    if len(area_box) != 4:
                        continue
                    x1, y1, x2, y2 = [int(v) for v in area_box]
                    area = max(0, x2 - x1) * max(0, y2 - y1)
                    if area <= 0:
                        continue
                    face112, aligned = _align_and_crop_from_detection(
                        img_bgr, det, crop_mode=crop_mode
                    )
                    if face112 is None:
                        continue
                    found.append({
                        "face": face112,
                        "area": area,
                        "meta": {
                            "source": f"retinaface:{source_label}",
                            "confidence": float(det.get("score")) if det.get("score") is not None else None,
                            "bbox": [x1, y1, x2, y2],
                            "landmarks": det.get("landmarks"),
                            "aligned": bool(aligned),
                        },
                    })
        except Exception as e:
            print(f"RetinaFace multi-face detection failed on {source_label}: {e}")

    if not found:
        fallback_res = _opencv_face_fallback(img_bgr)
        if fallback_res is not None:
            face112, meta = fallback_res
            bbox = meta.get("bbox") or [0, 0, 0, 0]
            area = max(0, bbox[2] - bbox[0]) * max(0, bbox[3] - bbox[1])
            found.append({
                "face": face112,
                "area": area,
                "meta": {**meta, "source": f"opencv:{source_label}"},
            })

    found.sort(key=lambda f: f["area"], reverse=True)
    return found


def _mask_out_bbox(img_bgr, bbox, pad_ratio=0.15):
    """Black-out a face bbox so a second pass can find the printed ID photo."""
    if img_bgr is None or not bbox or len(bbox) != 4:
        return img_bgr
    out = img_bgr.copy()
    h, w = out.shape[:2]
    x1, y1, x2, y2 = [int(v) for v in bbox]
    bw, bh = max(1, x2 - x1), max(1, y2 - y1)
    px, py = int(pad_ratio * bw), int(pad_ratio * bh)
    x1 = max(0, x1 - px)
    y1 = max(0, y1 - py)
    x2 = min(w, x2 + px)
    y2 = min(h, y2 + py)
    out[y1:y2, x1:x2] = 0
    return out


def _bbox_iou(a, b):
    if not a or not b or len(a) != 4 or len(b) != 4:
        return 0.0
    ax1, ay1, ax2, ay2 = [int(v) for v in a]
    bx1, by1, bx2, by2 = [int(v) for v in b]
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
    ua = max(1, (ax2 - ax1) * (ay2 - ay1)) + max(1, (bx2 - bx1) * (by2 - by1)) - inter
    return inter / float(ua)


def _nms_faces(faces, iou_thresh=0.40):
    kept = []
    for f in sorted(faces, key=lambda x: x.get("area") or 0, reverse=True):
        bb = (f.get("meta") or {}).get("bbox")
        if any(_bbox_iou(bb, (k.get("meta") or {}).get("bbox")) >= iou_thresh for k in kept):
            continue
        kept.append(f)
    return kept


def _scale_face_hit(hit, scale, ox=0, oy=0):
    """Map a detection from a scaled/cropped ROI back to full-frame coords."""
    meta = dict(hit.get("meta") or {})
    bb = meta.get("bbox")
    if bb and len(bb) == 4:
        meta["bbox"] = [
            int(bb[0] / scale) + ox,
            int(bb[1] / scale) + oy,
            int(bb[2] / scale) + ox,
            int(bb[3] / scale) + oy,
        ]
        x1, y1, x2, y2 = meta["bbox"]
        hit = dict(hit)
        hit["meta"] = meta
        hit["area"] = max(0, x2 - x1) * max(0, y2 - y1)
    return hit


def _opencv_all_faces(img_bgr, min_size=16):
    found = []
    try:
        if not hasattr(cv2, "CascadeClassifier"):
            return found
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        face_cascade = cv2.CascadeClassifier(cascade_path)
        if face_cascade.empty():
            return found
        faces = face_cascade.detectMultiScale(
            gray, scaleFactor=1.08, minNeighbors=3, minSize=(min_size, min_size)
        )
        if faces is None or len(faces) == 0:
            return found
        ih, iw = img_bgr.shape[:2]
        for x, y, w, h in faces:
            det = {"facial_area": [int(x), int(y), int(x + w), int(y + h)], "landmarks": None}
            face112, aligned = _align_and_crop_from_detection(img_bgr, det, crop_mode="tight")
            if face112 is None:
                continue
            found.append({
                "face": face112,
                "area": int(w) * int(h),
                "meta": {
                    "source": "opencv_haar",
                    "confidence": None,
                    "bbox": [int(x), int(y), int(x + w), int(y + h)],
                    "landmarks": None,
                    "aligned": bool(aligned),
                },
            })
    except Exception:
        return found
    return found


def _rois_excluding_holder(iw, ih, bbox, pad_ratio=0.30):
    """Left/right/top/bottom strips around the live face — where a held card sits."""
    x1, y1, x2, y2 = [int(v) for v in bbox]
    bw, bh = max(1, x2 - x1), max(1, y2 - y1)
    hx1 = max(0, x1 - int(bw * pad_ratio))
    hy1 = max(0, y1 - int(bh * pad_ratio))
    hx2 = min(iw, x2 + int(bw * pad_ratio))
    hy2 = min(ih, y2 + int(bh * pad_ratio))
    rois = []
    min_span = 28
    if hx1 >= min_span:
        rois.append((0, 0, hx1, ih, "left"))
    if iw - hx2 >= min_span:
        rois.append((hx2, 0, iw - hx2, ih, "right"))
    if hy1 >= min_span:
        rois.append((0, 0, iw, hy1, "top"))
    if ih - hy2 >= min_span:
        rois.append((0, hy2, iw, ih - hy2, "bottom"))
    return rois


def _face_crop_is_usable(img_bgr):
    """Reject flat/blurry patches that are not a real face photo."""
    if img_bgr is None or getattr(img_bgr, "size", 0) == 0:
        return False
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY) if len(img_bgr.shape) == 3 else img_bgr
    if gray.shape[0] < 40 or gray.shape[1] < 40:
        return False
    std = float(gray.std())
    sharp = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    # Beige wall / motion smear / Haar false-positive: almost no structure.
    return std >= 22.0 and sharp >= 18.0


def _is_retinaface_hit(hit):
    src = str((hit.get("meta") or {}).get("source") or "")
    return "retinaface" in src.lower()


def _pick_id_face(candidates, holder_bbox, holder_area):
    min_area = max(24 * 24, int(holder_area * 0.008))
    max_area = int(holder_area * 0.65)
    scored = []
    hcx = (holder_bbox[0] + holder_bbox[2]) / 2.0
    hcy = (holder_bbox[1] + holder_bbox[3]) / 2.0
    for f in candidates:
        if not _is_retinaface_hit(f):
            continue
        if not _face_crop_is_usable(f.get("face")):
            continue
        area = f.get("area") or 0
        bb = (f.get("meta") or {}).get("bbox") or [0, 0, 0, 0]
        if area < min_area or area > max_area:
            continue
        if _bbox_iou(bb, holder_bbox) >= 0.25:
            continue
        cx = (bb[0] + bb[2]) / 2.0
        cy = (bb[1] + bb[3]) / 2.0
        dist = ((cx - hcx) ** 2 + (cy - hcy) ** 2) ** 0.5
        scored.append((dist, area, f))
    if not scored:
        return None
    return max(scored, key=lambda t: (t[0], t[1]))[2]


def extract_holder_and_id_card_faces(full_bgr, doc_bgr=None, warped_ok=False):
    """
    Step 4.1: person holding an ID card in front of the camera.

      - largest face  → live holder (tight crop, no card in the thumbnail)
      - smaller face  → photo printed on the held ID card
    """
    empty_meta = {
        "source": "none",
        "confidence": None,
        "bbox": None,
        "landmarks": None,
        "aligned": False,
    }
    holder_face = None
    holder_meta = dict(empty_meta)
    id_face = None
    id_meta = dict(empty_meta)

    if full_bgr is None or getattr(full_bgr, "size", 0) == 0:
        return id_face, id_meta, holder_face, holder_meta

    ih, iw = full_bgr.shape[:2]
    collected = []
    collected.extend(_detect_faces_on_image(full_bgr, "frame", crop_mode="tight"))
    try:
        collected.extend(
            _detect_faces_on_image(_apply_clahe(full_bgr, clip_limit=2.0), "frame_clahe", crop_mode="tight")
        )
    except Exception:
        pass

    if max(ih, iw) <= 1400:
        up = cv2.resize(full_bgr, (iw * 2, ih * 2), interpolation=cv2.INTER_CUBIC)
        for hit in _detect_faces_on_image(up, "frame_x2", crop_mode="tight"):
            collected.append(_scale_face_hit(hit, 2.0))

    frame_faces = _nms_faces(collected)
    print(f"[Step4.1] detections={len(collected)} unique={len(frame_faces)}")

    if frame_faces:
        holder_face = frame_faces[0]["face"]
        holder_meta = {**frame_faces[0]["meta"], "role": "holder"}
        holder_area = max(1, frame_faces[0]["area"])
        holder_bbox = holder_meta.get("bbox") or [0, 0, 0, 0]
        pick = _pick_id_face(frame_faces[1:], holder_bbox, holder_area)
        if pick is not None:
            id_face = pick["face"]
            id_meta = {**pick["meta"], "role": "id_card"}

    # Dedicated search: hide the live face and scan the rest of the frame
    # (left/right strips where the user holds the card).
    if id_face is None and holder_meta.get("bbox"):
        holder_bbox = holder_meta["bbox"]
        holder_area = max(1, (holder_bbox[2] - holder_bbox[0]) * (holder_bbox[3] - holder_bbox[1]))
        extras = []
        masked = _mask_out_bbox(full_bgr, holder_bbox, pad_ratio=0.45)
        extras.extend(_detect_faces_on_image(masked, "masked", crop_mode="tight"))
        mh, mw = masked.shape[:2]
        up = cv2.resize(masked, (mw * 2, mh * 2), interpolation=cv2.INTER_CUBIC)
        extras.extend([_scale_face_hit(h, 2.0) for h in _detect_faces_on_image(up, "masked_x2", crop_mode="tight")])
        for ox, oy, rw, rh, tag in _rois_excluding_holder(iw, ih, holder_bbox):
            roi = full_bgr[oy:oy + rh, ox:ox + rw]
            if roi.size == 0 or min(roi.shape[:2]) < 24:
                continue
            for scale, slabel in ((1.0, tag), (2.0, f"{tag}_x2"), (3.0, f"{tag}_x3")):
                view = roi if scale == 1.0 else cv2.resize(
                    roi, (int(rw * scale), int(rh * scale)), interpolation=cv2.INTER_CUBIC
                )
                for hit in _detect_faces_on_image(view, slabel, crop_mode="tight"):
                    extras.append(_scale_face_hit(hit, scale, ox, oy))
        pick = _pick_id_face(_nms_faces(extras), holder_bbox, holder_area)
        if pick is not None:
            id_face = pick["face"]
            id_meta = {**pick["meta"], "role": "id_card"}
            print(f"[Step4.1] ID-card face from {id_meta.get('source')} area={pick['area']}")

    # Warped document crop (if perspective found the card)
    if id_face is None and warped_ok and doc_bgr is not None:
        dh, dw = doc_bgr.shape[:2]
        doc_variants = [("doc", doc_bgr, 1.0)]
        if min(dh, dw) < 700:
            doc_variants.insert(0, ("doc_x2", cv2.resize(doc_bgr, (dw * 2, dh * 2), interpolation=cv2.INTER_CUBIC), 2.0))
            doc_variants.insert(0, ("doc_x3", cv2.resize(doc_bgr, (dw * 3, dh * 3), interpolation=cv2.INTER_CUBIC), 3.0))
        try:
            doc_variants.append(("doc_clahe", _apply_clahe(doc_bgr, clip_limit=2.0), 1.0))
        except Exception:
            pass
        card_hits = []
        for source, candidate, scale in doc_variants:
            hits = _detect_faces_on_image(candidate, source, crop_mode="tight")
            card_area = candidate.shape[0] * candidate.shape[1]
            for pick in hits:
                if pick["area"] > card_area * 0.50:
                    continue
                if pick["area"] < 12 * 12:
                    continue
                card_hits.append(pick)
        if card_hits:
            card_hits.sort(key=lambda f: f["area"], reverse=True)
            pick = card_hits[0]
            id_face = pick["face"]
            id_meta = {**pick["meta"], "role": "id_card"}
            print(f"[Step4.1] ID-card face from warped doc {id_meta.get('source')}")

    print(
        f"[Step4.1] holder={'yes' if holder_face is not None else 'no'} "
        f"id_card={'yes' if id_face is not None else 'no'} "
        f"id_src={id_meta.get('source')}"
    )
    return id_face, id_meta, holder_face, holder_meta


def extract_and_align_face(primary_bgr, original_bgr=None):
    best_face = None
    best_area = 0
    best_meta = {
        "source": "none",
        "confidence": None,
        "bbox": None,
        "landmarks": None,
        "aligned": False,
    }

    # Try RetinaFace across multiple image variants.
    if RetinaFace is not None:
        for source, candidate in _face_detection_candidates(primary_bgr, original_bgr):
            try:
                # Per requested pipeline: preprocess candidate -> convert BGR to RGB
                # before RetinaFace detection.
                rgb_candidate = cv2.cvtColor(candidate, cv2.COLOR_BGR2RGB)
                detections = RetinaFace.detect_faces(rgb_candidate)
                if not detections or not isinstance(detections, dict):
                    continue
                for _, det in detections.items():
                    if not isinstance(det, dict):
                        continue
                    area_box = det.get("facial_area") or [0, 0, 0, 0]
                    if len(area_box) != 4:
                        continue
                    x1, y1, x2, y2 = [int(v) for v in area_box]
                    area = max(0, x2 - x1) * max(0, y2 - y1)
                    if area <= 0:
                        continue
                    face112, aligned = _align_and_crop_from_detection(candidate, det)
                    if face112 is None:
                        continue
                    if area > best_area:
                        best_area = area
                        best_face = face112
                        best_meta = {
                            "source": f"retinaface:{source}",
                            "confidence": float(det.get("score")) if det.get("score") is not None else None,
                            "bbox": [x1, y1, x2, y2],
                            "landmarks": det.get("landmarks"),
                            "aligned": bool(aligned),
                        }
            except Exception as e:
                print(f"RetinaFace face extraction failed on {source}: {e}")

    # Fallback: OpenCV Haar face detector.
    if best_face is None:
        for source, candidate in _face_detection_candidates(primary_bgr, original_bgr):
            fallback_res = _opencv_face_fallback(candidate)
            if fallback_res is not None:
                fallback_face, fallback_meta = fallback_res
                best_face = fallback_face
                best_meta = {
                    **fallback_meta,
                    "source": f"opencv:{source}",
                }
                break

    return best_face, best_meta

# Regex Parsing for Aadhaar Fields
def _digits_only(s: str) -> str:
    return re.sub(r"\D", "", s or "")


def _format_aadhaar_display(num12: str) -> str:
    if len(num12) != 12 or not num12.isdigit():
        return num12 or ""
    return f"{num12[:4]} {num12[4:8]} {num12[8:12]}"


def _pick_aadhaar_number(text_lines):
    """
    Pick the printed Aadhaar number from OCR lines.

    Rules:
    - Prefer classic spaced groups: XXXX XXXX XXXX (bottom of card).
    - Strip ALL non-digits before Verhoeff (spaces AND newlines).
    - Never invent alternate digits to "force" Verhoeff pass — that caused
      mismatched numbers to show as VALID after the Level-2 integration fix.
    """
    lines = [l.strip() for l in text_lines if l and str(l).strip()]
    spaced = re.compile(r"(?<!\d)(\d{4})[\s\-]+(\d{4})[\s\-]+(\d{4})(?!\d)")
    compact = re.compile(r"(?<!\d)(\d{12})(?!\d)")

    spaced_candidates = []
    for idx, line in enumerate(lines):
        for m in spaced.finditer(line):
            digits = m.group(1) + m.group(2) + m.group(3)
            spaced_candidates.append((idx, digits, m.group(0)))

    # Prefer the last spaced match — UID is printed near the bottom
    if spaced_candidates:
        spaced_candidates.sort(key=lambda t: t[0])
        digits = spaced_candidates[-1][1]
        return digits, validate_verhoeff(digits)

    compact_candidates = []
    for idx, line in enumerate(lines):
        for m in compact.finditer(line):
            compact_candidates.append((idx, m.group(1)))
        dline = _digits_only(line)
        if len(dline) == 12:
            compact_candidates.append((idx, dline))
        elif len(dline) > 12:
            # sliding 12 within a single line only (avoid cross-line DOB merges)
            for i in range(len(dline) - 11):
                compact_candidates.append((idx, dline[i : i + 12]))

    if compact_candidates:
        compact_candidates.sort(key=lambda t: t[0])
        digits = compact_candidates[-1][1]
        return digits, validate_verhoeff(digits)

    # Last resort: spaced pattern across full text, take last match
    full_text = "\n".join(lines)
    all_spaced = list(spaced.finditer(full_text))
    if all_spaced:
        m = all_spaced[-1]
        digits = m.group(1) + m.group(2) + m.group(3)
        return digits, validate_verhoeff(digits)

    return "", False


def _ocr_aadhaar_number_from_roi(img_np, upload_folder, filename_stem):
    """
    Level-2 style focused pass: OCR only the lower band where the UID is printed.
    Improves digit accuracy without the old aggressive full-frame FSRCNN/sharpen.
    """
    if img_np is None or img_np.size == 0:
        return "", False, []
    h, w = img_np.shape[:2]
    y0, y1 = int(h * 0.52), int(h * 0.88)
    roi = img_np[y0:y1, 0:w]
    if roi.size == 0:
        return "", False, []

    # Upscale ROI for clearer digits (cubic only — no denoise/unsharp)
    rh, rw = roi.shape[:2]
    if min(rh, rw) < 400:
        roi = cv2.resize(roi, (rw * 2, rh * 2), interpolation=cv2.INTER_CUBIC)
    roi = _apply_clahe(roi, clip_limit=1.8)

    tmp = os.path.join(upload_folder, f"_aadhaar_roi_{filename_stem}.jpg")
    try:
        cv2.imwrite(tmp, roi)
        ocr_result = _ocr_infer(tmp)
        lines, _scores = _extract_paddle_lines(ocr_result)
        num, valid = _pick_aadhaar_number(lines)
        return num, valid, lines
    except Exception as e:
        print(f"Aadhaar ROI OCR failed: {e}")
        return "", False, []
    finally:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            pass


def _max_consonant_run(word: str) -> int:
    run = max_run = 0
    for ch in word.lower():
        if ch.isalpha() and ch not in "aeiou":
            run += 1
            max_run = max(max_run, run)
        else:
            run = 0
    return max_run


def _is_plausible_english_name(line: str) -> bool:
    """Reject Tamil-script OCR garbage misread as Latin (e.g. 'UDSIL IFTHIBLD')."""
    if not line:
        return False
    # Must be mostly ASCII letters / spaces / dots
    if re.search(r"[^\x00-\x7F]", line):
        return False
    cleaned = re.sub(r"[^A-Za-z\s.']", "", line).strip()
    words = [w for w in re.split(r"\s+", cleaned) if w]
    if not (1 <= len(words) <= 5):
        return False
    if not all(re.match(r"^[A-Za-z][A-Za-z.']*$", w) for w in words):
        return False
    letters = re.sub(r"[^A-Za-z]", "", cleaned)
    if len(letters) < 2:
        return False
    vowels = sum(1 for ch in letters.lower() if ch in "aeiou")
    if vowels / len(letters) < 0.18 and len(letters) >= 6:
        return False

    # ALL-CAPS long tokens from Tamil OCR are usually junk — reject consonant soup
    titleish = any(w.istitle() or (len(w) == 1 and w.isupper()) for w in words)
    for w in words:
        if w.isupper() and len(w) >= 5 and not titleish:
            w_letters = re.sub(r"[^A-Za-z]", "", w)
            w_vowels = sum(1 for ch in w_letters.lower() if ch in "aeiou")
            if w_vowels / max(len(w_letters), 1) < 0.22:
                return False
            if _max_consonant_run(w) >= 3:
                return False

    skip = re.compile(
        r"(?i)^(government|india|unique|identification|authority|aadhaar|aadhar|uidai|"
        r"male|female|dob|birth|enrolment|enrollment|issue|date)$"
    )
    if skip.search(cleaned):
        return False
    if re.search(
        r"(?i)(government|india|unique|identification|authority|aadhaar|aadhar|uidai|enrolment)",
        cleaned,
    ):
        return False
    return True


def parse_aadhaar_text(text_lines):
    full_text = "\n".join(text_lines)

    # 1. Aadhaar Number (digit-only + Verhoeff-preferring)
    aadhaar_num, valid_aadhaar = _pick_aadhaar_number(text_lines)

    # 2. Gender
    gender = ""
    if re.search(r"(?i)\b(female|femle|fema)\b", full_text):
        gender = "FEMALE"
    elif re.search(r"(?i)\b(male|mle|mal)\b", full_text):
        gender = "MALE"

    # 3. Date of Birth
    dob = ""
    dob_match = re.search(
        r"(?i)(dob|birth|birthdate|year\s*of\s*birth)\s*:?\s*(\d{2}[/\-]\d{2}[/\-]\d{4}|\d{4})",
        full_text,
    )
    if dob_match:
        dob = dob_match.group(2)
    else:
        # Fallback: first DD/MM/YYYY that is not an issue-date-only cue nearby
        m = re.search(r"\b(\d{2}[/\-]\d{2}[/\-]\d{4})\b", full_text)
        if m:
            dob = m.group(1)

    # 4. Name — prefer English line immediately above DOB; never Tamil OCR junk
    name = ""
    lines = [l.strip() for l in text_lines if l.strip()]
    dob_idx = -1
    for idx, line in enumerate(lines):
        if re.search(r"(?i)(dob|birth|yob)", line) or (
            dob and dob in line
        ):
            dob_idx = idx
            break

    if dob_idx > 0:
        for back in range(1, min(4, dob_idx + 1)):
            candidate = lines[dob_idx - back]
            if re.search(r"(?i)(dob|birth|male|female|yob|father|husband|issue\s*date)", candidate):
                continue
            if _is_plausible_english_name(candidate):
                name = candidate
                break

    if not name:
        for line in lines:
            if re.search(
                r"(?i)(government|india|unique|identification|authority|enrolment|dob|birth|male|female|yob|father|husband|issue\s*date)",
                line,
            ):
                continue
            if _digits_only(line) and len(_digits_only(line)) >= 8:
                continue
            if _is_plausible_english_name(line):
                name = line
                break

    return {
        "document_type": "AADHAAR",
        "name": name,
        "dob": dob,
        "gender": gender,
        "aadhaar_number": _format_aadhaar_display(aadhaar_num) if aadhaar_num else "",
        "aadhaar_number_validated": valid_aadhaar,
    }

# PAN format validation: 5 letters + 4 digits + 1 letter (e.g., ABCDE1234F).
# PAN has no public checksum algorithm (unlike Aadhaar's Verhoeff), so validation
# is a structural/format check plus a sanity check on the 4th character (holder type).
PAN_HOLDER_TYPES = set("PCHABGJLFT")

def validate_pan_format(pan_str: str) -> bool:
    if not pan_str or len(pan_str) != 10:
        return False
    if not re.match(r'^[A-Z]{5}[0-9]{4}[A-Z]$', pan_str):
        return False
    return pan_str[3] in PAN_HOLDER_TYPES

def extract_and_correct_pan(text_lines):
    full_text = ' '.join(text_lines).upper()
    clean_text = re.sub(r'[,.\-_:;]', ' ', full_text)
    words = clean_text.split()
    
    # 1. Look for exact match in words
    for word in words:
        if re.match(r'^[A-Z]{5}[0-9]{4}[A-Z]$', word):
            return word
            
    # 2. Look for 10-char alphanumeric word and try to correct OCR mistakes
    for word in words:
        if len(word) == 10 and word.isalnum():
            corrected = ''
            for char in word[:5]:
                if char == '0': corrected += 'O'
                elif char == '1': corrected += 'I'
                elif char == '5': corrected += 'S'
                elif char == '8': corrected += 'B'
                else: corrected += char
            for char in word[5:9]:
                if char in ('O', 'Q', 'D'): corrected += '0'
                elif char in ('I', 'L'): corrected += '1'
                elif char == 'S': corrected += '5'
                elif char == 'B': corrected += '8'
                elif char == 'Z': corrected += '2'
                else: corrected += char
            char = word[9]
            if char == '0': corrected += 'O'
            elif char == '1': corrected += 'I'
            elif char == '5': corrected += 'S'
            elif char == '8': corrected += 'B'
            else: corrected += char
            
            if re.match(r'^[A-Z]{5}[0-9]{4}[A-Z]$', corrected):
                return corrected

    # 3. Remove all spaces and look for exact match (handles spaces inside PAN)
    text_no_space = re.sub(r'\s+', '', full_text)
    match = re.search(r'[A-Z]{5}[0-9]{4}[A-Z]', text_no_space)
    if match:
        return match.group(0)

    # 4. Sliding window of 10 chars on text_no_space with OCR correction
    text_no_space_clean = re.sub(r'[\s,.\-_:;]', '', full_text)
    for i in range(len(text_no_space_clean) - 9):
        window = text_no_space_clean[i:i+10]
        if window.isalnum():
            corrected = ''
            for j, char in enumerate(window):
                if j < 5:
                    if char == '0': corrected += 'O'
                    elif char == '1': corrected += 'I'
                    elif char == '5': corrected += 'S'
                    elif char == '8': corrected += 'B'
                    else: corrected += char
                elif j < 9:
                    if char in ('O', 'Q', 'D'): corrected += '0'
                    elif char in ('I', 'L'): corrected += '1'
                    elif char == 'S': corrected += '5'
                    elif char == 'B': corrected += '8'
                    elif char == 'Z': corrected += '2'
                    else: corrected += char
                else:
                    if char == '0': corrected += 'O'
                    elif char == '1': corrected += 'I'
                    elif char == '5': corrected += 'S'
                    elif char == '8': corrected += 'B'
                    else: corrected += char
            if re.match(r'^[A-Z]{5}[0-9]{4}[A-Z]$', corrected):
                return corrected

    # 5. Look for any 9-10 char word that is mostly letters/digits (fallback)
    for word in words:
        if 9 <= len(word) <= 10 and word.isalnum():
            letters = sum(c.isalpha() for c in word)
            digits = sum(c.isdigit() for c in word)
            if letters >= 3 and digits >= 2:
                return word

    # 6. Fallback for dummy images that don't have a valid PAN but have a string above Father's Name
    for i, line in enumerate(text_lines):
        if 'NAME' in line.upper():
            prev_lines = text_lines[max(0, i-4):i]
            combined = ''.join(prev_lines).upper()
            combined = re.sub(r'[\s\-.,]', '', combined)
            combined = re.sub(r'(INCOMETAXDEPARTMENT|GOVTOFINDIA|THE)', '', combined)
            if len(combined) >= 6 and any(c.isdigit() for c in combined):
                return combined

    return ''

def detect_document_type(text_lines):
    full_text = " ".join(text_lines).upper()
    text_no_space = re.sub(r'[\s\-.,]', '', full_text)

    pan_keywords = ['INCOMETAXDEPARTMENT', 'PERMANENTACCOUNTNUMBER', 'INCOMETAX', 'GOVTOFINDIA']
    aadhaar_keywords = ['AADHAAR', 'AADHAR', 'UIDAI', 'UNIQUEIDENTIFICATIONAUTHORITY']

    has_pan_keyword = any(kw in text_no_space for kw in pan_keywords)
    has_aadhaar_keyword = any(kw in text_no_space for kw in aadhaar_keywords)

    pan_number_found = bool(extract_and_correct_pan(text_lines))
    aadhaar_number_found = bool(re.search(r'\b\d{4}\s?\d{4}\s?\d{4}\b', full_text))

    if has_pan_keyword and not has_aadhaar_keyword:
        return "PAN"
    if has_aadhaar_keyword and not has_pan_keyword:
        return "AADHAAR"
    # Fall back to number-pattern-based detection if keywords are ambiguous/missing
    if pan_number_found and not aadhaar_number_found:
        return "PAN"
    if aadhaar_number_found:
        return "AADHAAR"
    if pan_number_found:
        return "PAN"
    return "UNKNOWN"

# Regex Parsing for PAN Card Fields
def parse_pan_text(text_lines):
    full_text = "\n".join(text_lines)

    # 1. PAN Number
    pan_num = extract_and_correct_pan(text_lines)
    valid_pan = validate_pan_format(pan_num)

    # 2. Date of Birth (DD/MM/YYYY or DD-MM-YYYY)
    dob = ""
    dob_match = re.search(r'\b(\d{2}[/\-]\d{2}[/\-]\d{4})\b', full_text)
    if dob_match:
        dob = dob_match.group(1)

    # 3. Name & Father's Name extraction
    # PAN cards typically list Name, then Father's Name, then DOB, in that order.
    name = ""
    father_name = ""
    lines = [l.strip() for l in text_lines if l.strip()]
    
    # Find the line containing "Father"
    father_idx = -1
    for i, line in enumerate(lines):
        if re.search(r'(?i)father', line):
            father_idx = i
            break
            
    if father_idx != -1:
        # Father's name is usually the line immediately below
        if father_idx + 1 < len(lines):
            potential_father = lines[father_idx + 1]
            if not re.search(r'(?i)(date|birth|signature|\d)', potential_father):
                father_name = potential_father
                
        # Name is usually the line immediately above "Father's Name"
        if father_idx - 1 >= 0:
            potential_name = lines[father_idx - 1]
            if not re.search(r'(?i)(name|tax|govt|india|department)', potential_name):
                name = potential_name
            elif father_idx - 2 >= 0:
                potential_name = lines[father_idx - 2]
                if not re.search(r'(?i)(name|tax|govt|india|department)', potential_name):
                    name = potential_name
    else:
        # Fallback if "Father" keyword not found
        skip_pattern = re.compile(r'(?i)(income\s*tax|govt|government|india|permanent\s*account|signature|date\s*of\s*birth|department|card|name)')
        name_candidates = []
        for line in lines:
            if skip_pattern.search(line):
                continue
            if extract_and_correct_pan([line]):
                continue
            if re.search(r'\d{2}[/\-]\d{2}[/\-]\d{4}', line):
                continue
            words = line.split()
            if len(words) >= 1 and all(w.replace('.', '').isalpha() for w in words):
                name_candidates.append(line)
        if len(name_candidates) >= 1:
            name = name_candidates[0]
        if len(name_candidates) >= 2:
            father_name = name_candidates[1]

    return {
        "document_type": "PAN",
        "name": name,
        "father_name": father_name,
        "dob": dob,
        "pan_number": pan_num,
        "pan_number_validated": valid_pan
    }

# Unified entry point: detects whether the document is Aadhaar or PAN and
# dispatches to the appropriate field parser.
def parse_id_document(text_lines, hinted_type=None):
    hint = (hinted_type or "").upper()
    if hint == "PAN":
        return parse_pan_text(text_lines)
    if hint == "AADHAAR":
        return parse_aadhaar_text(text_lines)
    doc_type = detect_document_type(text_lines)
    if doc_type == "PAN":
        return parse_pan_text(text_lines)
    result = parse_aadhaar_text(text_lines)
    if doc_type == "UNKNOWN":
        result["document_type"] = "UNKNOWN"
    return result


def _extract_paddle_lines(ocr_result):
    """Normalize PaddleOCR v2 list / v3 dict results into (lines, scores)."""
    extracted_lines = []
    confidence_scores = []
    if not ocr_result or not isinstance(ocr_result, list):
        return extracted_lines, confidence_scores

    first = ocr_result[0]
    if isinstance(first, dict):
        rec_texts = first.get("rec_texts", []) or []
        rec_scores = first.get("rec_scores", []) or []
        for text, conf in zip(rec_texts, rec_scores):
            extracted_lines.append(text)
            confidence_scores.append(float(conf))
        # If scores missing, still keep texts
        if rec_texts and not confidence_scores:
            extracted_lines = list(rec_texts)
    elif isinstance(first, list):
        for line in first:
            if line and len(line) > 1:
                extracted_lines.append(line[1][0])
                confidence_scores.append(float(line[1][1]))
    return extracted_lines, confidence_scores


def _score_ocr_parse(parsed_fields, avg_confidence, text_lines):
    """Rank OCR candidate passes — prefer valid ID + plausible English name."""
    score = float(avg_confidence or 0.0)
    doc_type = (parsed_fields or {}).get("document_type", "")
    if doc_type == "AADHAAR":
        if parsed_fields.get("aadhaar_number_validated"):
            score += 0.35
        if parsed_fields.get("aadhaar_number"):
            score += 0.1
        name = (parsed_fields.get("name") or "").strip()
        if name and _is_plausible_english_name(name):
            score += 0.25
        # Penalize Tamil→Latin garbage names
        if name and not _is_plausible_english_name(name):
            score -= 0.3
    elif doc_type == "PAN":
        if parsed_fields.get("pan_number_validated"):
            score += 0.35
        if parsed_fields.get("name"):
            score += 0.15
    # Prefer richer English text
    ascii_chars = sum(1 for t in text_lines for ch in t if ch.isascii() and ch.isalpha())
    score += min(ascii_chars, 80) / 400.0
    return score


def run_paddle_ocr_on_image(img_np, tmp_path, hinted_type=None):
    cv2.imwrite(tmp_path, img_np)
    ocr_result = _ocr_infer(tmp_path)
    lines, scores = _extract_paddle_lines(ocr_result)
    avg_conf = float(np.mean(scores)) if scores else 0.0
    parsed = parse_id_document(lines, hinted_type=hinted_type)
    return lines, scores, avg_conf, parsed


def best_ocr_pass(warped_img, upload_folder, filename_stem, hinted_type=None):
    """
    Try mild enhance first, fall back to raw warp if parse quality is weak.
    For Aadhaar, refine the UID with a lower-band ROI OCR so digits aren't
    invented/mismatched while Verhoeff still shows VALID.
    Returns (best_img, lines, scores, avg_conf, parsed, label).
    """
    candidates = prepare_ocr_candidates(warped_img)
    best = None
    for label, img in candidates:
        tmp = os.path.join(upload_folder, f"_ocr_tmp_{label}_{filename_stem}.jpg")
        try:
            lines, scores, avg_conf, parsed = run_paddle_ocr_on_image(img, tmp, hinted_type=hinted_type)
            rank = _score_ocr_parse(parsed, avg_conf, lines)
            doc_type_found = parsed.get("document_type", "UNKNOWN")
            print(f"[OCR pass={label}] conf={avg_conf:.3f} rank={rank:.3f} doc_type={doc_type_found}")
            item = (rank, label, img, lines, scores, avg_conf, parsed)
            if best is None or item[0] > best[0]:
                best = item
            # Early exit if Aadhaar looks solid
            if (
                parsed.get("document_type") == "AADHAAR"
                and parsed.get("aadhaar_number_validated")
                and _is_plausible_english_name(parsed.get("name") or "")
            ):
                break
            # Same for PAN
            if (
                parsed.get("document_type") == "PAN"
                and parsed.get("pan_number_validated")
                and (parsed.get("name") or "").strip()
            ):
                break
        finally:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except Exception:
                pass

    if best is None:
        empty = enhance_image_for_ocr(warped_img)
        return empty, [], [], 0.0, parse_id_document([], hinted_type=hinted_type), "mild"

    _, label, img, lines, scores, avg_conf, parsed = best
    parsed = dict(parsed or {})

    # Aadhaar UID refinement: OCR the bottom number band on the winning image
    # (and raw warp as backup). Never invent digits — Verhoeff only on OCR text.
    if parsed.get("document_type") in ("AADHAAR", "UNKNOWN"):
        roi_num, roi_valid, roi_lines = _ocr_aadhaar_number_from_roi(
            img, upload_folder, filename_stem
        )
        if not roi_num:
            roi_num, roi_valid, roi_lines = _ocr_aadhaar_number_from_roi(
                warped_img, upload_folder, f"{filename_stem}_raw"
            )
        full_num = _digits_only(parsed.get("aadhaar_number", ""))
        if roi_num:
            print(f"[Aadhaar ROI] roi_valid={roi_valid}")
            # Trust ROI digits for the printed UID; validity = real Verhoeff only
            parsed["aadhaar_number"] = _format_aadhaar_display(roi_num)
            parsed["aadhaar_number_validated"] = bool(roi_valid)
            if parsed.get("document_type") == "UNKNOWN" and roi_num:
                parsed["document_type"] = "AADHAAR"
        elif full_num:
            # Recompute validity on exact digits (no variant invention)
            parsed["aadhaar_number"] = _format_aadhaar_display(full_num)
            parsed["aadhaar_number_validated"] = validate_verhoeff(full_num)

    return img, lines, scores, avg_conf, parsed, label

def load_cv_image(file_path: str):
    """Load JPG/PNG/PDF into a BGR numpy image. cv2.imread fails on Windows paths with spaces."""
    path = os.path.abspath(file_path)
    ext = os.path.splitext(path)[1].lower()

    if ext == ".pdf":
        try:
            import fitz
            doc = fitz.open(path)
            page = doc[0]
            pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
            doc.close()
            if pix.n == 3:
                return cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
            if pix.n == 4:
                return cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
            return arr
        except Exception as e:
            print(f"PDF render failed: {e}")
            return None

    try:
        from PIL import ImageOps
        with Image.open(path) as pil:
            pil = ImageOps.exif_transpose(pil)
            rgb = pil.convert("RGB")
            return cv2.cvtColor(np.array(rgb), cv2.COLOR_RGB2BGR)
    except Exception:
        pass

    try:
        data = np.fromfile(path, dtype=np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if img is not None:
            return img
    except Exception:
        pass

    img = cv2.imread(path)
    return img if img is not None else None


@app.get('/health')
def ocr_health():
    return JSONResponse({"status": "ok", "service": "ocr"})


@app.get('/')
def index():
    return HTMLResponse(content=HTML_TEMPLATE)


@app.get('/live')
def live_verification():
    return HTMLResponse(content=STEP2_HTML_TEMPLATE)

_RECENT_OCR_FACES = []


def _remember_ocr_face(filename):
    if not filename:
        return
    name = os.path.basename(str(filename))
    if name in _RECENT_OCR_FACES:
        _RECENT_OCR_FACES.remove(name)
    _RECENT_OCR_FACES.append(name)
    del _RECENT_OCR_FACES[:-8]


def _resolve_upload_face_path(filename):
    """Resolve a face filename inside the OCR upload folder."""
    if not filename:
        return None
    name = os.path.basename(str(filename).strip())
    try:
        from urllib.parse import unquote
        name = unquote(name)
    except Exception:
        pass
    if not name or name in (".", ".."):
        return None
    path = os.path.join(UPLOAD_FOLDER, name)
    return path if os.path.isfile(path) else None


def _recent_uploaded_face_files():
    """Faces saved from document OCR in this process (not live Step 4.1 crops)."""
    names = []
    seen = set()
    for name in list(_RECENT_OCR_FACES)[::-1]:
        path = _resolve_upload_face_path(name)
        if path and name not in seen:
            seen.add(name)
            names.append(name)
    return names


_SFACE_RECOGNIZER = None
_SFACE_MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sface.onnx")

def _get_sface_recognizer():
    global _SFACE_RECOGNIZER
    if _SFACE_RECOGNIZER is None and os.path.exists(_SFACE_MODEL_PATH):
        try:
            _SFACE_RECOGNIZER = cv2.FaceRecognizerSF.create(_SFACE_MODEL_PATH, "")
            print("[sface] OpenCV SFace 128-D Deep Neural Network loaded OK!")
        except Exception as e:
            print(f"[sface] Failed to load SFace model: {e}")
    return _SFACE_RECOGNIZER


def _sface_verify_face_pair(img_a, img_b):
    recognizer = _get_sface_recognizer()
    if recognizer is None or img_a is None or img_b is None:
        return None

    try:
        crop_a = cv2.resize(img_a, (112, 112))
        crop_b = cv2.resize(img_b, (112, 112))

        feat_a = recognizer.feature(crop_a)
        feat_b = recognizer.feature(crop_b)

        cosine_score = float(recognizer.match(feat_a, feat_b, cv2.FaceRecognizerSF_FR_COSINE))
        # SFace Cosine Threshold: >= 0.33 for same person
        threshold = 0.33
        verified = cosine_score >= threshold
        distance = round(max(0.0, 1.0 - cosine_score), 3)

        print(f"[sface_match] cosine_score={cosine_score:.3f} dist={distance} verified={verified}")
        return {
            "verified": verified,
            "distance": distance,
            "threshold": round(1.0 - threshold, 3),
            "model": "SFace_Deep_Neural_Network"
        }
    except Exception as err:
        print(f"[sface_match] error: {err}")
        return None


def _opencv_face_match_fallback(img_a, img_b):
    try:
        if img_a is None or img_b is None:
            return {"verified": False, "distance": 0.85, "threshold": 0.65, "model": "OpenCV_Fallback"}
            
        gray_a = cv2.cvtColor(cv2.resize(img_a, (112, 112)), cv2.COLOR_BGR2GRAY)
        gray_b = cv2.cvtColor(cv2.resize(img_b, (112, 112)), cv2.COLOR_BGR2GRAY)
        
        # Equalize histograms for illumination invariance
        gray_a = cv2.equalizeHist(gray_a)
        gray_b = cv2.equalizeHist(gray_b)
        
        # Compute normalized 2D Histogram Correlation
        hist_a = cv2.calcHist([gray_a], [0], None, [256], [0, 256])
        hist_b = cv2.calcHist([gray_b], [0], None, [256], [0, 256])
        cv2.normalize(hist_a, hist_a, alpha=0, beta=1, norm_type=cv2.NORM_MINMAX)
        cv2.normalize(hist_b, hist_b, alpha=0, beta=1, norm_type=cv2.NORM_MINMAX)
        hist_sim = float(cv2.compareHist(hist_a, hist_b, cv2.HISTCMP_CORREL))
        
        # ORB Feature matching
        orb = cv2.ORB_create(nfeatures=200)
        kp1, des1 = orb.detectAndCompute(gray_a, None)
        kp2, des2 = orb.detectAndCompute(gray_b, None)
        
        good_matches = 0
        if des1 is not None and des2 is not None and len(des1) > 0 and len(des2) > 0:
            bf = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)
            matches = bf.match(des1, des2)
            good_matches = len(matches)

        # Distance metric (0.0 = perfect match, 1.0 = completely different)
        dist = round(max(0.0, min(1.0, 1.0 - (max(0.0, hist_sim) * 0.7 + min(1.0, good_matches / 50.0) * 0.3))), 3)
        verified = dist < 0.50 and hist_sim > 0.55 and good_matches >= 12
        
        print(f"[opencv_face_match] dist={dist} hist_sim={hist_sim:.3f} matches={good_matches} verified={verified}")
        return {
            "verified": verified,
            "distance": dist,
            "threshold": 0.50,
            "model": "OpenCV_Feature_Matcher"
        }
    except Exception as err:
        print(f"[opencv_face_match] error: {err}")
        return {"verified": False, "distance": 0.85, "threshold": 0.50, "model": "OpenCV_Fallback"}


def _verify_face_pair(path_a, path_b):
    """
    Cross-verify two cropped face images with DeepFace, SFace Deep Neural Network, or OpenCV.
    """
    if not path_a or not path_b:
        return None
    img_a = cv2.imread(path_a)
    img_b = cv2.imread(path_b)
    if not _face_crop_is_usable(img_a) or not _face_crop_is_usable(img_b):
        print(f"[face_match] skipped (not a usable face crop): {os.path.basename(path_a)} vs {os.path.basename(path_b)}")
        return {
            "verified": False,
            "distance": None,
            "threshold": None,
            "model": None,
            "error": "crop_not_a_face",
        }

    # 1. Try SFace Deep Neural Network (OpenCV ONNX)
    sface_res = _sface_verify_face_pair(img_a, img_b)
    if sface_res is not None:
        return sface_res

    # 2. Try DeepFace ArcFace
    if DeepFace is not None:
        try:
            result = DeepFace.verify(
                img1_path=path_a,
                img2_path=path_b,
                model_name="ArcFace",
                enforce_detection=False,
            )
            dist = float(result["distance"]) if result.get("distance") is not None else None
            thr = float(result["threshold"]) if result.get("threshold") is not None else 0.68
            relaxed_thr = max(thr, 0.75)
            verified = bool(result.get("verified", False)) or (dist is not None and dist <= relaxed_thr)
            print(
                f"[face_match] ArcFace verified={verified} d={dist} thr={relaxed_thr} "
                f"{os.path.basename(path_a)} vs {os.path.basename(path_b)}"
            )
            return {
                "verified": verified,
                "distance": dist,
                "threshold": relaxed_thr,
                "model": "ArcFace",
            }
        except Exception as e1:
            print(f"ArcFace verify failed ({e1})")

    # 3. Fallback to OpenCV Feature Matcher
    return _opencv_face_match_fallback(img_a, img_b)


def _update_form_submission_ai(submission_session_id: str, fields_update: dict, auth_token: str = None) -> dict:
    """Persist OCR / biometric inspection results onto `public.form_submissions` by session_id."""
    try:
        from supabase_client import is_configured, SUPABASE_URL, _get_headers
        import urllib.request, urllib.parse
        if not is_configured():
            return {"status": "unconfigured", "table": "form_submissions"}
        url = f"{SUPABASE_URL}/rest/v1/form_submissions?session_id=eq.{urllib.parse.quote(str(submission_session_id))}"
        headers = _get_headers(auth_token)
        headers["Prefer"] = "return=minimal"
        req = urllib.request.Request(url, data=json.dumps(fields_update).encode("utf-8"), headers=headers, method="PATCH")
        with urllib.request.urlopen(req, timeout=8) as resp:
            return {"status": "success", "table": "form_submissions", "http_status": resp.status}
    except Exception as e:
        print(f"[Supabase form_submissions AI sync warning]: {e}")
        return {"status": "warning", "table": "form_submissions", "message": str(e)}


def _collect_reference_faces(data):
    """
    Uploaded-document face crops used as Step-1 / Step-3 references.
    Accepts step1_face (string) and/or step3_faces (list).
    """
    refs = []
    seen = set()

    def _add(label, raw):
        name = os.path.basename(str(raw or "").strip())
        if not name or name in seen:
            return
        path = _resolve_upload_face_path(name)
        if not path:
            return
        seen.add(name)
        refs.append({"label": label, "filename": name, "path": path})

    step1 = data.get("step1_face") if isinstance(data, dict) else None
    if step1:
        _add("step1", step1)

    step3 = data.get("step3_faces") if isinstance(data, dict) else None
    if isinstance(step3, list):
        for item in step3:
            _add("step3", item)

    if not refs:
        for name in _recent_uploaded_face_files():
            _add("ocr_cache", name)
        if refs:
            print(f"[live_verify] No client face names; using {len(refs)} OCR face(s) from cache/disk")

    return refs


def _cross_verify_uploaded_vs_live(refs, holder_filename, id_filename):
    """
    Cross-verify each uploaded face against:
      - live holder face (person in front of camera)  → primary identity match
      - live ID-card printed face                    → card photo match

    face_match (overall) is True when ANY uploaded face matches the live HOLDER.
    """
    holder_path = _resolve_upload_face_path(holder_filename)
    id_path = _resolve_upload_face_path(id_filename)

    details = []
    any_holder_match = None
    any_id_match = None

    for ref in refs:
        row = {
            "reference": ref["filename"],
            "source": ref["label"],
            "vs_holder": None,
            "vs_id_card": None,
        }
        if holder_path:
            vh = _verify_face_pair(ref["path"], holder_path)
            row["vs_holder"] = vh
            if vh is not None and "error" not in vh:
                if vh.get("verified"):
                    any_holder_match = True
                elif any_holder_match is None:
                    any_holder_match = False
        if id_path:
            vi = _verify_face_pair(ref["path"], id_path)
            row["vs_id_card"] = vi
            if vi is not None and "error" not in vi:
                if vi.get("verified"):
                    any_id_match = True
                elif any_id_match is None:
                    any_id_match = False
        details.append(row)

    return {
        "face_match": any_holder_match,  # Step1/upload vs live person
        "face_match_vs_holder": any_holder_match,
        "face_match_vs_id_card": any_id_match,
        "face_match_details": details,
        # Back-compat list used by portal UI
        "step3_face_matches": [
            {
                "step3_face": d["reference"],
                "verified": bool((d.get("vs_holder") or {}).get("verified"))
                or bool((d.get("vs_id_card") or {}).get("verified")),
                "vs_holder": d.get("vs_holder"),
                "vs_id_card": d.get("vs_id_card"),
                "distance": (d.get("vs_holder") or {}).get("distance"),
                "threshold": (d.get("vs_holder") or {}).get("threshold"),
            }
            for d in details
        ],
    }


async def _read_json_safe(req: Request):
    try:
        return await req.json()
    except Exception:
        return None


@app.post('/api/v1/live_verify')
async def live_verify_api(request: Request):
    data = await _read_json_safe(request)
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request, json_body=data)

    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)
    if not caller_type:
        return JSONResponse({"status": "error", "message": "Authentication required for live verification"}, status_code=401)
    if not tenant_id:
        return JSONResponse({"status": "error", "message": "Tenant identification required"}, status_code=403)

    effective_tenant = tenant_id
    raw_token = (
        request.headers.get("X-Applicant-Token")
        or request.query_params.get("applicant_token")
        or (data.get("applicant_token") if isinstance(data, dict) else None)
    )

    # Workflow Step Enforcement: Check if live verification is allowed for this applicant token
    if caller_type == "applicant":
        if raw_token:
            total_reqs = auth_validator.record_applicant_request(raw_token)
            if total_reqs > 20:
                return JSONResponse({
                    "status": "error",
                    "message": "Too many requests. Hard cap of 20 requests exceeded for this session."
                }, status_code=429)
        if not auth_validator.check_step_allowed(user_info, "LIVE_VERIFY"):
            return JSONResponse({"status": "error", "message": "Live face verification is not permitted in this pipeline."}, status_code=403)

        # Prerequisite Enforcement: If pipeline contains document step (PAN/AADHAAR), applicant must have completed OCR first
        allowed = user_info.get("allowed_steps", [])
        has_doc_step = any("_FACE" in a or a in ("PAN", "AADHAAR") for a in allowed)
        completed = set(user_info.get("completed_steps", []))
        if has_doc_step and "OCR" not in completed and "PAN" not in completed and "AADHAAR" not in completed:
            return JSONResponse({
                "status": "error",
                "message": "Mandatory prerequisite step (Document OCR) must be completed before live face verification."
            }, status_code=400)

    if not data or 'image' not in data:
        return JSONResponse({"error": "No image data provided"}, status_code=400)

    def _run_live_verify_sync():
        try:
            raw_image = data['image']
            image_data = raw_image.split(',', 1)[1] if ',' in raw_image else raw_image
            img_bytes = base64.b64decode(image_data)
            np_arr = np.frombuffer(img_bytes, np.uint8)
            img = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)

            if img is None:
                return JSONResponse({"error": "Invalid image data"}, status_code=400)

            filename_id = str(uuid.uuid4())

            # User requested to ONLY capture the live face, no cards needed
            holder_face, holder_meta = extract_and_align_face(img, img)

            holder_filename = None
            if holder_face is not None:
                holder_filename = f"live_holder_{filename_id}.jpg"
                holder_path = os.path.join(UPLOAD_FOLDER, holder_filename)
                if not _save_jpg(holder_path, holder_face):
                    holder_filename = None

            refs = _collect_reference_faces(data)
            match_info = _cross_verify_uploaded_vs_live(refs, holder_filename, None)

            from quality import assess_live_frame
            quality = assess_live_frame(img)

            step41_complete = holder_filename is not None

            # Supabase Sync Payload
            supabase_sync_res = {"status": "skipped"}
            signed_holder_url = auth_validator.generate_signed_asset_url(holder_filename, effective_tenant, ttl_seconds=900) if holder_filename else None
            submission_session_id = ((data or {}).get("submission_session_id") or "").strip() if isinstance(data, dict) else ""
            is_admin_submission_review = bool(submission_session_id) and (
                caller_type == "authenticated" or (not raw_token and auth_validator.local_fallback_allowed())
            )
            try:
                from supabase_client import upsert_verification_record
                if caller_type == "applicant":
                    session_id = user_info.get("pid") or filename_id
                    external_ref = (user_info or {}).get("external_ref") if isinstance(user_info, dict) else None
                else:
                    session_id = filename_id
                    external_ref = ((data or {}).get("external_ref") or "").strip() or None

                fm_step3 = match_info.get("step3_face_matches", []) if isinstance(match_info, dict) else []
                fm_first = fm_step3[0] if (isinstance(fm_step3, list) and len(fm_step3) > 0) else {}

                verified = bool(match_info.get("face_match") if isinstance(match_info, dict) else False)
                if not verified and isinstance(fm_first, dict):
                    verified = bool(fm_first.get("verified"))

                if is_admin_submission_review:
                    supabase_sync_res = _update_form_submission_ai(
                        submission_session_id,
                        {
                            "face_match_verified": verified,
                            "liveness_verified": step41_complete,
                        },
                        auth_token=auth_token,
                    )
                else:
                    sb_payload = {
                        "session_id": session_id,
                        "tenant_id": effective_tenant,
                        "face_match_verified": verified,
                        "face_match_distance": fm_first.get("distance") if isinstance(fm_first, dict) else None,
                        "face_match_threshold": fm_first.get("threshold") if isinstance(fm_first, dict) else None,
                        "liveness_verified": step41_complete,
                        "liveness_score": float(quality.get("sharpness", 0.0)) if isinstance(quality, dict) else 0.0,
                        "overall_status": "SUCCESS" if (verified and step41_complete) else "COMPLETED",
                        "live_holder_face_url": holder_filename,
                    }
                    if external_ref:
                        sb_payload["external_ref"] = external_ref
                    supabase_sync_res = upsert_verification_record(sb_payload, auth_token=auth_token)
            except Exception as sb_err:
                print(f"[Supabase Sync Error in live_verify]: {sb_err}")
                supabase_sync_res = {"status": "error", "message": str(sb_err)}

            sync_status = (supabase_sync_res or {}).get("status")
            if not is_admin_submission_review and sync_status not in ("success", "unconfigured"):
                if caller_type == "applicant" and raw_token:
                    auth_validator.rollback_applicant_attempt(raw_token)
                return JSONResponse({
                    "status": "error",
                    "message": "Verification record synchronization failed. Please retry your request."
                }, status_code=502)

            if caller_type == "applicant" and raw_token and step41_complete:
                auth_validator.record_applicant_step_completion(raw_token, "LIVE_VERIFY")
                if auth_validator.is_workflow_complete(raw_token):
                    if not auth_validator.revoke_applicant_token(raw_token):
                        return JSONResponse({"status": "error", "message": "Failed to persist session revocation"}, status_code=503)

            return JSONResponse(_json_safe({
                "status": "success" if step41_complete else "incomplete",
                "session_id": session_id,
                "step41_complete": step41_complete,
                "step41_missing": [] if step41_complete else ["holder_face"],
                "quality": quality,
                "document_detected": False,
                "ocr_pass": None,
                "raw_text": [],
                "ocr_confidence": 0,
                "parsed_fields": {},
                "processed_image_url": None,
                "holder_face_image_url": signed_holder_url,
                "holder_face_source": holder_meta.get("source") if holder_meta else None,
                "id_face_image_url": None,
                "id_face_source": None,
                "step3_face_matches": match_info.get("step3_face_matches", []) if isinstance(match_info, dict) else match_info,
                "live_vs_id_match": None,
                "supabase_sync": supabase_sync_res,
            }))

        except Exception as e:
            return JSONResponse({"status": "failed", "error": "An error occurred during live face verification"}, status_code=500)

    return await run_in_threadpool(_run_live_verify_sync)


@app.post('/api/v1/live_face_check')
async def live_face_check_api(request: Request):
    """Step 4.1 lightweight check: is a real person in front of the camera, and
    are they holding an ID card with a printed photo?

    Deliberately skips OCR and face matching so the portal can stay responsive:
    it only runs face detection on the captured frame.
    """
    data = await _read_json_safe(request)
    if not data or 'image' not in data:
        return JSONResponse({"error": "No image data provided"}, status_code=400)

    def _run_live_face_check_sync():
        try:
            raw_image = data['image']
            image_data = raw_image.split(',', 1)[1] if ',' in raw_image else raw_image
            img_bytes = base64.b64decode(image_data)
            np_arr = np.frombuffer(img_bytes, np.uint8)
            img = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
            if img is None:
                return JSONResponse({"error": "Invalid image data"}, status_code=400)

            filename_id = str(uuid.uuid4())
            id_face, id_meta, holder_face, holder_meta = extract_holder_and_id_card_faces(img, None, False)

            holder_filename = None
            if holder_face is not None:
                holder_filename = f"live_holder_{filename_id}.jpg"
                if not _save_jpg(os.path.join(UPLOAD_FOLDER, holder_filename), holder_face):
                    holder_filename = None

            id_filename = None
            if id_face is not None:
                id_filename = f"live_idface_{filename_id}.jpg"
                if not _save_jpg(os.path.join(UPLOAD_FOLDER, id_filename), id_face):
                    id_filename = None

            from quality import assess_live_frame
            quality = assess_live_frame(img)

            caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request, json_body=data)
            person_face_url = auth_validator.generate_signed_asset_url(holder_filename, tenant_id, ttl_seconds=900) if (holder_filename and tenant_id) else None
            id_card_face_url = auth_validator.generate_signed_asset_url(id_filename, tenant_id, ttl_seconds=900) if (id_filename and tenant_id) else None

            person_detected = holder_face is not None
            return JSONResponse(_json_safe({
                "status": "success" if person_detected else "no_face",
                "person_detected": person_detected,
                "person_confidence": holder_meta.get("confidence"),
                "person_face_image_url": person_face_url,
                "id_card_photo_detected": id_face is not None,
                "id_card_photo_confidence": id_meta.get("confidence"),
                "id_card_face_image_url": id_card_face_url,
                "faces_found": (1 if holder_face is not None else 0) + (1 if id_face is not None else 0),
                "quality": quality,
                "detector": holder_meta.get("source") or id_meta.get("source") or "none",
            }))

        except Exception as e:
            import traceback
            traceback.print_exc()
            return JSONResponse({"status": "failed", "error": str(e)}, status_code=500)

    return await run_in_threadpool(_run_live_face_check_sync)


def _is_doc_detected_and_fields_parsed(detected_doc_type: str, fields: dict, quality_report: dict = None) -> bool:
    """Check that document was successfully detected and required identity fields parsed."""
    if not detected_doc_type or detected_doc_type.lower() == "unknown":
        return False
    if quality_report and quality_report.get("blur_status") == "BLURRY":
        return False
    doc_type = detected_doc_type.lower()
    fields = fields or {}
    if doc_type == "pan":
        pan = (fields.get("pan_number") or "").strip()
        is_valid = bool(
            fields.get("pan_number_validated")
            or validate_pan_format(pan)
            or re.match(r'^[A-Z]{5}[0-9]{4}[A-Z]$', pan)
        )
        return bool(pan and is_valid)
    elif doc_type == "aadhaar":
        aadhaar = (fields.get("aadhaar_number") or "").strip()
        digits = _digits_only(aadhaar)
        is_valid = bool(
            fields.get("aadhaar_number_validated")
            or validate_verhoeff(digits)
            or len(digits) == 12
        )
        return bool(aadhaar and is_valid)
    elif doc_type in ("dl", "driving_license", "driving_licence"):
        dl = (fields.get("dl_number") or "").strip()
        return bool(dl)
    elif doc_type in ("voter_id", "voter", "epic"):
        voter = (fields.get("id_number") or fields.get("voter_id") or "").strip()
        return bool(voter)
    return False


ALLOWED_IMAGE_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.pdf'}

@app.post('/api/v1/ocr')
async def run_ocr(request: Request):
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request)

    # Authentication failure — fail closed regardless of headers.
    # Referer is NOT treated as authentication. Spoofing a Referer header is trivial.
    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error",
                             "message": "Authentication service temporarily unavailable"}, status_code=503)
    if not caller_type:
        return JSONResponse({"status": "error",
                             "message": "Authentication required to perform OCR"}, status_code=401)
    if not tenant_id:
        return JSONResponse({"status": "error",
                             "message": "Tenant identification required"}, status_code=403)

    effective_tenant = tenant_id
    try:
        form = await request.form()
    except Exception:
        form = {}

    hinted_type = (str(form.get("document_type") or "")).strip().upper() or None
    raw_token = request.headers.get("X-Applicant-Token") or request.query_params.get("applicant_token")

    # Workflow Step Enforcement and Attempt Cap (max 5 attempts per token, hard cap of 20 total requests)
    if caller_type == "applicant":
        if raw_token:
            total_reqs = auth_validator.record_applicant_request(raw_token)
            if total_reqs > 20:
                return JSONResponse({
                    "status": "error",
                    "message": "Too many requests. Hard cap of 20 requests exceeded for this session."
                }, status_code=429)
            attempts = auth_validator.record_applicant_attempt(raw_token)
            if attempts > 5:
                return JSONResponse({
                    "status": "error",
                    "message": "Too many attempts. Maximum of 5 attempts exceeded for this session."
                }, status_code=429)
        target_step = hinted_type or "PAN"
        if not auth_validator.check_step_allowed(user_info, target_step):
            return JSONResponse({"status": "error", "message": f"Step '{target_step}' is not permitted in this verification pipeline."}, status_code=403)

    if 'file' not in form:
        return JSONResponse({"error": "No file uploaded"}, status_code=400)

    file = form['file']
    if not file or not getattr(file, 'filename', ''):
        return JSONResponse({"error": "No file selected"}, status_code=400)

    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return JSONResponse({"error": f"Invalid file type. Allowed: {', '.join(sorted(ALLOWED_IMAGE_EXTENSIONS))}"}, status_code=400)

    raw_safe_name = secure_filename(file.filename) or f"upload{ext}"
    filename = f"{uuid.uuid4()}_{raw_safe_name}"
    file_path = os.path.join(UPLOAD_FOLDER, filename)
    file_bytes = await file.read()
    with open(file_path, "wb") as f_out:
        f_out.write(file_bytes)

    # Magic byte validation to prevent MIME-type spoofing
    if not auth_validator.validate_file_content_and_magic(file_path):
        try:
            if os.path.exists(file_path):
                os.remove(file_path)
        except Exception:
            pass
        return JSONResponse({"error": "File content does not match allowed image or PDF format."}, status_code=400)

    submission_session_id = (str(form.get("submission_session_id") or "")).strip()
    external_ref_form = (str(form.get("external_ref") or "")).strip() or None

    def _run_ocr_sync():
        try:
            img = load_cv_image(file_path)
            if img is None:
                return JSONResponse({"error": "Invalid image or PDF format"}, status_code=400)

            # Step 1: Quality Check
            quality_report = check_image_quality(img)

            # Step 2: Document Detection & Warp
            warped_img, warped_ok = detect_and_warp_document(img)

            stem = os.path.splitext(filename)[0]

            # Step 3: Face extraction pipeline (same rules as Step 4.1)
            face_img, face_meta = extract_and_align_face(img, img)  # Use original unwarped image to prevent aspect ratio distortion
            face_filename = None
            if face_img is not None:
                candidate = f"id_face_{stem}.jpg"
                face_path = os.path.join(UPLOAD_FOLDER, candidate)
                if _save_jpg(face_path, face_img):
                    face_filename = candidate
                    _remember_ocr_face(face_filename)

            # Step 4: OCR-safe enhance + dual-pass PaddleOCR (mild vs raw)
            processed_img, extracted_lines, confidence_scores, avg_confidence, parsed_fields, ocr_pass = best_ocr_pass(
                warped_img, UPLOAD_FOLDER, stem, hinted_type=hinted_type
            )

            # Save the pipeline image used for the winning OCR pass
            pipeline_filename = f"processed_{stem}.jpg"
            pipeline_path = os.path.join(UPLOAD_FOLDER, pipeline_filename)
            if not _save_jpg(pipeline_path, processed_img):
                return JSONResponse({"status": "failed", "error": "Failed to save OCR processed image"}, status_code=500)

            # Retention Policy: Clean up raw full-document upload file after processing
            try:
                if os.path.exists(file_path):
                    os.remove(file_path)
            except Exception as rm_err:
                print(f"[Retention Cleanup Notice]: {rm_err}")

            # Mask sensitive identity numbers in responses & database records
            fields = dict(parsed_fields or {})
            detected_doc_type = (
                fields.get("document_type")
                or ("pan" if fields.get("pan_number")
                    else ("aadhaar" if fields.get("aadhaar_number")
                          else ("dl" if fields.get("dl_number")
                                else ("voter_id" if fields.get("id_number") or fields.get("voter_id")
                                      else "unknown"))))
            ).lower()
            raw_id_num = fields.get("aadhaar_number") or fields.get("pan_number") or fields.get("id_number") or fields.get("dl_number")
            masked_id_num = auth_validator.mask_identity_number(raw_id_num, detected_doc_type)

            # Generate temporary signed URLs for temporary asset access (15 min TTL)
            signed_pipeline_url = auth_validator.generate_signed_asset_url(pipeline_filename, effective_tenant, ttl_seconds=900)
            signed_face_url = auth_validator.generate_signed_asset_url(face_filename, effective_tenant, ttl_seconds=900) if face_filename else None

            # Sync OCR Extracted Results to Supabase (`public.form_submissions` for Admin reviews, `verifications` for standalone/applicant runs)
            supabase_sync_res = {"status": "skipped"}
            is_admin_submission_review = bool(submission_session_id) and (
                caller_type == "authenticated" or (not raw_token and auth_validator.local_fallback_allowed())
            )
            if is_admin_submission_review:
                session_id = submission_session_id
            elif caller_type == "applicant":
                session_id = (user_info or {}).get("pid") or str(uuid.uuid4())
            else:
                session_id = str(uuid.uuid4())
            external_ref = (
                (user_info or {}).get("external_ref") if (caller_type == "applicant" and isinstance(user_info, dict))
                else (external_ref_form or (request.query_params.get("external_ref") or "").strip() or None)
            )

            if is_admin_submission_review:
                ai_patch = {
                    "ocr_confidence": round(float(avg_confidence) * 100, 2),
                }
                if detected_doc_type and detected_doc_type != "unknown":
                    ai_patch["document_type"] = detected_doc_type
                supabase_sync_res = _update_form_submission_ai(
                    submission_session_id,
                    ai_patch,
                    auth_token=auth_token,
                )
            else:
                try:
                    from supabase_client import upsert_verification_record

                    sb_payload = {
                        "session_id": session_id,
                        "tenant_id": effective_tenant,
                        "document_type": detected_doc_type,
                        "id_number": masked_id_num,
                        "extracted_name": fields.get("name"),
                        "dob": fields.get("dob"),
                        "ocr_confidence": round(float(avg_confidence) * 100, 2),
                        "overall_status": "OCR_COMPLETED",
                        "extracted_face_url": face_filename,
                    }
                    if external_ref:
                        sb_payload["external_ref"] = external_ref
                    supabase_sync_res = upsert_verification_record(sb_payload, auth_token=auth_token)
                except Exception as sb_err:
                    print(f"[Supabase Sync Error in run_ocr]: {sb_err}")
                    supabase_sync_res = {"status": "error", "message": str(sb_err)}

                sync_status = (supabase_sync_res or {}).get("status")
                if sync_status not in ("success", "unconfigured"):
                    if caller_type == "applicant" and raw_token:
                        auth_validator.rollback_applicant_attempt(raw_token)
                    return JSONResponse({
                        "status": "error",
                        "message": "Verification record synchronization failed. Please retry your request."
                    }, status_code=502)

            # Record step completion in applicant session state only when document detected and fields parsed
            if caller_type == "applicant" and raw_token:
                if _is_doc_detected_and_fields_parsed(detected_doc_type, fields, quality_report):
                    auth_validator.record_applicant_step_completion(raw_token, detected_doc_type.upper())
                    auth_validator.record_applicant_step_completion(raw_token, "OCR")
                    if auth_validator.is_workflow_complete(raw_token):
                        if not auth_validator.revoke_applicant_token(raw_token):
                            return JSONResponse({"status": "error", "message": "Failed to persist session revocation"}, status_code=503)

            # Mask ID in returned response
            if "aadhaar_number" in fields:
                fields["aadhaar_number"] = masked_id_num
            if "pan_number" in fields:
                fields["pan_number"] = masked_id_num
            if "id_number" in fields:
                fields["id_number"] = masked_id_num

            return JSONResponse(_json_safe({
                "status": "success",
                "session_id": session_id,
                "quality_check": quality_report,
                "perspective_corrected": warped_ok,
                "ocr_pass": ocr_pass,
                "raw_text": extracted_lines,
                "ocr_confidence": round(float(avg_confidence) * 100, 2),
                "parsed_fields": fields,
                "processed_image_url": signed_pipeline_url,
                "face_image_url": signed_face_url,
                "face_source": face_meta.get("source"),
                "face_debug": face_meta,
                "supabase_sync": supabase_sync_res,
            }))

        except Exception as e:
            # Cleanup temporary uploaded file on error
            try:
                if os.path.exists(file_path):
                    os.remove(file_path)
            except Exception:
                pass
            return JSONResponse({"status": "failed", "error": "An error occurred during OCR verification"}, status_code=500)

    return await run_in_threadpool(_run_ocr_sync)


import auth_validator

def _extract_caller_auth(req: Request, json_body=None):
    """
    Authenticate request caller via:
    1. Supabase Bearer token (Admin / Superadmin / Reviewer)
    2. Or signed applicant session token (X-Applicant-Token header or query param)

    Returns:
        tuple: (caller_type, user_info, tenant_id, auth_token, error)
          caller_type: 'authenticated', 'applicant', or None
          error: None | 'service_unavailable' (Supabase unreachable — return 503)

    SECURITY: This function NEVER silences Supabase connectivity errors.
    A ConnectionError from verify_supabase_token must propagate as 'service_unavailable'
    so the caller returns HTTP 503, not fall through to weaker auth.
    """
    # 1. Check Bearer token (User / Admin)
    auth_header = req.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        try:
            user_data = auth_validator.verify_supabase_token(token)
            memberships = auth_validator.get_user_tenant_membership(user_data["id"], token)
            is_super = auth_validator.is_superadmin(user_data, memberships)
            tenant_id = None
            if memberships:
                tenant_id = memberships[0].get("organization_id")
            elif auth_validator.local_fallback_allowed():
                tenant_id = "default-tenant-01"
            return ("authenticated", {
                "user": user_data,
                "is_superadmin": is_super,
                "memberships": memberships
            }, tenant_id, token, None)
        except ConnectionError:
            # Supabase is unreachable — return service_unavailable signal.
            # DO NOT fall through to applicant token check.
            return (None, None, None, None, "service_unavailable")
        except ValueError:
            # Token is invalid/expired — do not fall through if a Bearer was supplied.
            # Reject explicitly: the caller chose Bearer auth and it failed.
            return (None, None, None, None, "invalid_token")
        except Exception as e:
            import traceback; traceback.print_exc()
            return (None, None, None, None, "service_unavailable")

    # 2. Check signed applicant session token (only reached if no Bearer header was present)
    applicant_token = (
        req.headers.get("X-Applicant-Token")
        or req.query_params.get("applicant_token")
        or (json_body.get("applicant_token") if isinstance(json_body, dict) else None)
    )
    if applicant_token:
        try:
            payload = auth_validator.verify_applicant_token(applicant_token)
            return ("applicant", payload, payload.get("tenant_id"), None, None)
        except ValueError:
            return (None, None, None, None, "invalid_token")
        except Exception:
            return (None, None, None, None, "invalid_token")

    # 3. Development / Local Fallback (only when NO token was supplied):
    if auth_validator.local_fallback_allowed():
        pid = req.query_params.get("pid") or (json_body.get("pid") if isinstance(json_body, dict) else None) or "DEV-PIPELINE"
        dev_payload = {
            "pid": pid,
            "flow": "FORM,AADHAAR,PAN,AADHAAR_FACE,PAN_FACE,LIVE_VERIFY,EYE_TRACKING",
            "allowed_steps": ["FORM", "AADHAAR", "PAN", "AADHAAR_FACE", "PAN_FACE", "LIVE_VERIFY", "EYE_TRACKING", "FACE_MATCH"],
            "tenant_id": "default-tenant-01",
            "completed_steps": []
        }
        return ("applicant", dev_payload, "default-tenant-01", None, None)

    return (None, None, None, None, None)


def _serve_upload_file(safe_name: str):
    file_path = os.path.join(UPLOAD_FOLDER, safe_name)
    if not os.path.isfile(file_path):
        return JSONResponse({"status": "error", "message": "File not found"}, status_code=404)
    return FileResponse(file_path)


@app.get('/ocr_uploads/{filename}')
def uploaded_file(filename: str, request: Request):
    # Sanitize filename against directory traversal
    safe_name = secure_filename(filename)
    if not safe_name or safe_name != filename:
        return JSONResponse({"status": "error", "message": "Invalid filename requested"}, status_code=400)

    # Authenticate the caller first (5-tuple from _extract_caller_auth)
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request)

    # Fail closed on Supabase unavailability
    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)

    # Check short-lived HMAC signed URL parameters (?expires=...&tid=...&op=...&sig=...)
    exp_param = request.query_params.get("expires")
    sig_param = request.query_params.get("sig")
    tid_param = request.query_params.get("tid")
    op_param  = request.query_params.get("op", "read")

    # A valid signed URL is REQUIRED for everyone, including logged-in users and superadmins.
    # tid must come from the query string only (no fallback to caller's tenant).
    if not (exp_param and sig_param and tid_param):
        if auth_validator.local_fallback_allowed():
            return _serve_upload_file(safe_name)
        return JSONResponse({"status": "error", "message": "Unauthorized: valid signed URL required"}, status_code=401)

    if not auth_validator.verify_signed_asset_url(
        safe_name, exp_param, sig_param, tid_param, op_str=op_param
    ):
        if auth_validator.local_fallback_allowed():
            return _serve_upload_file(safe_name)
        return JSONResponse({"status": "error", "message": "Unauthorized: valid signed URL required"}, status_code=401)

    # Scope check: authenticated (non-superadmin) callers with a tenant must match tid, else 403
    if caller_type and not (user_info or {}).get("is_superadmin"):
        if tenant_id and tid_param != tenant_id:
            return JSONResponse({"status": "error", "message": "Signed URL tenant does not match your session"}, status_code=403)

    return _serve_upload_file(safe_name)


@app.get('/api/v1/supabase/get/{identifier}')
def get_supabase_record_api(identifier: str, request: Request):
    """
    Fetch verification record securely.
    Enforces server-side authentication and tenant-level permissions to prevent IDOR attacks.
    """
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request)
    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)
    if not caller_type:
        return JSONResponse({"status": "error", "message": "Authentication required"}, status_code=401)

    is_super = bool(caller_type == "authenticated" and user_info.get("is_superadmin"))
    if not is_super and not tenant_id:
        return JSONResponse({"status": "error", "message": "Tenant identification required"}, status_code=403)

    try:
        from supabase_client import get_verification_record
        res = get_verification_record(identifier, tenant_id=tenant_id, auth_token=auth_token, all_tenants=is_super)

        # IDOR protection: if record exists but belongs to a different tenant, return 403 Forbidden
        if res.get("status") == "success" and res.get("data"):
            rec_tenant = res["data"].get("tenant_id")
            if not is_super and rec_tenant and rec_tenant != tenant_id:
                return JSONResponse({"status": "error", "message": "Access denied to cross-tenant record"}, status_code=403)

        return JSONResponse(_json_safe(res))
    except Exception as e:
        return JSONResponse({"status": "error", "message": "Failed to fetch verification record"}, status_code=500)


@app.get('/api/v1/supabase/list')
def get_supabase_list_api(request: Request):
    """
    Fetch verification records list.
    Enforces authentication and scopes results strictly to caller's tenant.
    """
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request)
    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable", "data": []}, status_code=503)
    if caller_type != "authenticated":
        return JSONResponse({"status": "error", "message": "Authentication required. Public listing is forbidden.", "data": []}, status_code=401)

    is_super = bool(user_info.get("is_superadmin"))
    if not is_super and not tenant_id:
        return JSONResponse({"status": "error", "message": "Tenant identification required", "data": []}, status_code=403)

    try:
        from supabase_client import list_verification_records
        limit = min(int(request.query_params.get("limit", 50)), 100)
        res = list_verification_records(limit=limit, tenant_id=tenant_id, auth_token=auth_token, all_tenants=is_super)
        return JSONResponse(_json_safe(res))
    except Exception as e:
        return JSONResponse({"status": "error", "message": "Failed to list verification records", "data": []}, status_code=500)


@app.get('/api/v1/assets/sign')
def sign_asset_url_api(request: Request):
    """
    Generate a fresh 15-minute signed URL for an asset.
    SECURITY:
    - Caller must be authenticated.
    - Resolves owning verification record.
    - Requires record.tenant_id == caller's tenant (or superadmin with all_tenants).
    """
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request)

    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)

    if not caller_type or caller_type == "anonymous":
        return JSONResponse({"status": "error", "message": "Unauthorized"}, status_code=401)

    filename = request.query_params.get("file", "").strip()
    if not filename:
        return JSONResponse({"status": "error", "message": "Missing required 'file' query parameter"}, status_code=400)

    safe_filename = secure_filename(filename)
    if not safe_filename or safe_filename != filename:
        return JSONResponse({"status": "error", "message": "Invalid filename"}, status_code=400)

    is_super = (user_info or {}).get("is_superadmin", False)
    if not is_super and not tenant_id:
        return JSONResponse({"status": "error", "message": "Forbidden: Tenant context required"}, status_code=403)

    import supabase_client
    try:
        rec_res = supabase_client.get_verification_record_by_asset(
            safe_filename,
            tenant_id=tenant_id if not is_super else None,
            auth_token=auth_token,
            all_tenants=True
        )
    except Exception as e:
        rec_res = {"status": "error", "message": str(e), "data": None}

    record = rec_res.get("data") if isinstance(rec_res, dict) else None
    if not record:
        return JSONResponse({"status": "error", "message": "Asset not found"}, status_code=404)

    record_tenant = record.get("tenant_id")
    if not is_super and record_tenant != tenant_id:
        return JSONResponse({"status": "error", "message": "Forbidden: Asset belongs to another tenant"}, status_code=403)

    target_tenant = record_tenant or tenant_id
    signed_url = auth_validator.generate_signed_asset_url(
        safe_filename,
        target_tenant,
        ttl_seconds=900,
        operation="read"
    )

    return JSONResponse({
        "status": "success",
        "url": signed_url,
        "signed_url": signed_url,
        "filename": safe_filename,
        "tenant_id": target_tenant,
        "expires_in": 900
    })

@app.post('/api/v1/auth/applicant_session')
async def create_applicant_session_api(request: Request):
    """
    Create a signed, time-limited applicant session token for unauthenticated link execution.
    SECURITY: Only authenticated tenant admins or superadmins may issue applicant tokens.
    Arbitrary token issuance is a critical authentication bypass and is forbidden.
    """
    data = await _read_json_safe(request)
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request, json_body=data)

    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)

    # Reject if caller is not a verified server-side authenticated user.
    # Applicant tokens (X-Applicant-Token) are NOT allowed to issue new applicant tokens.
    if caller_type != "authenticated":
        if auth_validator.local_fallback_allowed():
            caller_type = "authenticated"
            tenant_id = "default-tenant-01"
            user_info = {"is_superadmin": True}
        else:
            return JSONResponse({
                "status": "error",
                "message": "Forbidden: only authenticated tenant administrators may issue applicant session tokens."
            }, status_code=403)

    # Tenant admins can only issue tokens for their own tenant.
    # Superadmins may specify any tenant.
    is_super = (user_info or {}).get("is_superadmin", False)
    data = data or {}
    requested_tenant = data.get("tenant_id") or tenant_id
    if not is_super and requested_tenant and requested_tenant != tenant_id:
        return JSONResponse({
            "status": "error",
            "message": "Forbidden: tenant admins may only issue tokens for their own tenant."
        }, status_code=403)

    effective_tenant = requested_tenant or tenant_id
    if not effective_tenant:
        if auth_validator.local_fallback_allowed():
            effective_tenant = "default-tenant-01"
        else:
            return JSONResponse({
                "status": "error",
                "message": "Tenant identification required to issue applicant session tokens."
            }, status_code=403)
    pid = str(uuid.uuid4())
    flow = data.get("flow") or "PAN_FACE"
    ttl = min(int(data.get("ttl_seconds", 7200)), 86400)  # max 24h
    external_ref = (data.get("external_ref") or "").strip() or None
    if external_ref and len(external_ref) > 255:
        return JSONResponse({
            "status": "error",
            "message": "external_ref exceeds maximum allowed length of 255 characters"
        }, status_code=400)

    token = auth_validator.create_applicant_token(pid, flow, effective_tenant, ttl_seconds=ttl, external_ref=external_ref)
    resp_payload = {
        "status": "success",
        "applicant_token": token,
        "pid": pid,
        "flow": flow,
        "tenant_id": effective_tenant,
        "expires_in": ttl
    }
    if external_ref:
        resp_payload["external_ref"] = external_ref
    return JSONResponse(resp_payload)


@app.post('/api/v1/auth/applicant_session/revoke')
async def revoke_applicant_session_api(request: Request):
    """
    Revoke an active applicant session token.
    SECURITY:
    - Only authenticated tenant admins (for their own tenant) or superadmins may revoke tokens.
    - If revocation persistence fails (returns False), returns 503.
    """
    data = await _read_json_safe(request)
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request, json_body=data)

    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)

    if not caller_type or caller_type == "anonymous":
        return JSONResponse({"status": "error", "message": "Authentication required"}, status_code=401)

    if caller_type != "authenticated":
        return JSONResponse({"status": "error", "message": "Forbidden: Administrator authentication required"}, status_code=403)

    is_super = (user_info or {}).get("is_superadmin", False)
    if not is_super and not tenant_id:
        return JSONResponse({"status": "error", "message": "Forbidden: Tenant context required"}, status_code=403)

    data = data or {}
    token_to_revoke = (data.get("token") or data.get("applicant_token") or "").strip()
    if not token_to_revoke:
        return JSONResponse({"status": "error", "message": "Missing required 'token' parameter"}, status_code=400)

    token_tenant = None
    try:
        parts = token_to_revoke.split(".", 1)
        if len(parts) == 2:
            pad = "=" * (-len(parts[0]) % 4)
            payload_raw = json.loads(base64.urlsafe_b64decode((parts[0] + pad).encode("utf-8")).decode("utf-8"))
            token_tenant = payload_raw.get("tenant_id")
    except Exception:
        return JSONResponse({"status": "error", "message": "Invalid token format"}, status_code=400)

    if not is_super and token_tenant != tenant_id:
        return JSONResponse({
            "status": "error",
            "message": "Forbidden: Tenant admins may only revoke tokens for their own tenant."
        }, status_code=403)

    success = auth_validator.revoke_applicant_token(token_to_revoke)
    if not success:
        return JSONResponse({"status": "error", "message": "Failed to persist token revocation"}, status_code=503)

    return JSONResponse({
        "status": "success",
        "message": "Applicant session token revoked successfully"
    }, status_code=200)


from retention import cleanup_expired_assets


@app.post('/api/v1/admin/purge_expired_assets')
async def purge_expired_assets_api(request: Request):
    """
    Protected Administrative endpoint to trigger data retention cleanup.
    Requires authenticated Superadmin.
    """
    data = await _read_json_safe(request)
    caller_type, user_info, tenant_id, auth_token, auth_error = _extract_caller_auth(request, json_body=data)
    if auth_error == "service_unavailable":
        return JSONResponse({"status": "error", "message": "Authentication service temporarily unavailable"}, status_code=503)
    if caller_type != "authenticated" or not user_info.get("is_superadmin"):
        return JSONResponse({"status": "error", "message": "Superadmin authentication required"}, status_code=403)

    retention_hours = int(
        request.query_params.get("retention_hours")
        or (data.get("retention_hours") if isinstance(data, dict) else 24)
    )
    count = cleanup_expired_assets(retention_hours=retention_hours)
    return JSONResponse({
        "status": "success",
        "purged_files": count,
        "retention_hours": retention_hours
    })


# ------------------------------------------------------------------------------
# Dynamic Pipeline Builder & Applicant Form Endpoints
# ------------------------------------------------------------------------------
PIPELINE_CACHE = {}


@app.get('/api/v1/pipeline/{pid}')
def get_pipeline_config_api(pid: str):
    """
    Fetch pipeline configuration by ID (e.g. FLOW-AADHAAR, FLOW-PAN, or custom FLOW-xxxx).
    Provides same-origin access for applicant runner without CSP restrictions.
    """
    clean_pid = str(pid).strip()
    if clean_pid in PIPELINE_CACHE:
        return JSONResponse({"status": "success", "pipeline": PIPELINE_CACHE[clean_pid]})

    # Check prebuilt default pipelines
    if clean_pid == "FLOW-AADHAAR":
        pipe_data = {
            "pid": "FLOW-AADHAAR",
            "name": "Aadhaar & Face Verification",
            "title": "Aadhaar & Face Verification",
            "description": "Please enter your personal details and verify your Aadhaar card and live selfie.",
            "flowParams": "FORM,AADHAAR_FACE",
            "flowBlocks": [
                {"id": "q-name", "kind": "question", "type": "short_answer", "title": "Full Legal Name", "required": True},
                {"id": "q-email", "kind": "question", "type": "short_answer", "title": "Work Email Address", "required": True},
                {"id": "q-dob", "kind": "question", "type": "date", "title": "Date of Birth", "required": True},
                {"id": "m-aadhaar", "kind": "module", "moduleType": "aadhaar_face", "title": "Aadhaar & Face Verification"}
            ]
        }
        return JSONResponse({"status": "success", "pipeline": pipe_data})
    elif clean_pid == "FLOW-PAN":
        pipe_data = {
            "pid": "FLOW-PAN",
            "name": "PAN & Face Verification",
            "title": "PAN & Face Verification",
            "description": "Please enter your personal details and verify your PAN card and live selfie.",
            "flowParams": "FORM,PAN_FACE",
            "flowBlocks": [
                {"id": "q-name", "kind": "question", "type": "short_answer", "title": "Full Legal Name", "required": True},
                {"id": "q-email", "kind": "question", "type": "short_answer", "title": "Work Email Address", "required": True},
                {"id": "q-dob", "kind": "question", "type": "date", "title": "Date of Birth", "required": True},
                {"id": "m-pan", "kind": "module", "moduleType": "pan_face", "title": "PAN & Face Verification"}
            ]
        }
        return JSONResponse({"status": "success", "pipeline": pipe_data})

    # Fetch from Supabase (check normalized `public.forms` table first, then legacy `verifications`)
    try:
        from supabase_client import is_configured, SUPABASE_URL, SUPABASE_TABLE, _get_headers
        if is_configured():
            import urllib.request, urllib.parse
            # 1. Normalized `forms` table
            forms_url = f"{SUPABASE_URL}/rest/v1/forms?pid=eq.{urllib.parse.quote(clean_pid)}&select=*&limit=1"
            req_forms = urllib.request.Request(forms_url, headers=_get_headers(), method="GET")
            try:
                with urllib.request.urlopen(req_forms, timeout=5) as response:
                    if response.status == 200:
                        f_rows = json.loads(response.read().decode('utf-8'))
                        if f_rows:
                            r = f_rows[0]
                            pipe_obj = {
                                "id": r.get("id"),
                                "pid": r.get("pid") or clean_pid,
                                "name": r.get("title") or "Untitled form",
                                "title": r.get("title") or "Untitled form",
                                "description": r.get("description") or "",
                                "flowParams": r.get("flow_params") or "FORM,AADHAAR_FACE",
                                "fields": r.get("fields") or [],
                                "flowBlocks": r.get("flow_blocks") or [],
                                "pages": r.get("pages") or [],
                                "modules": r.get("modules") or [],
                                "link": r.get("share_link") or "",
                                "status": r.get("status") or "draft",
                                "themeColor": r.get("theme_color") or "#008080",
                            }
                            PIPELINE_CACHE[clean_pid] = pipe_obj
                            return JSONResponse({"status": "success", "pipeline": pipe_obj})
            except Exception as fe:
                logger.warning(f"Failed to query Supabase forms for {clean_pid}: {fe}")

            # 2. Legacy `verifications` fallback
            url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_TABLE}?session_id=eq.pipeline_{urllib.parse.quote(clean_pid)}&select=*&limit=1"
            req = urllib.request.Request(url, headers=_get_headers(), method="GET")
            with urllib.request.urlopen(req, timeout=5) as response:
                if response.status == 200:
                    rows = json.loads(response.read().decode('utf-8'))
                    if rows and rows[0].get("metadata"):
                        meta = rows[0]["metadata"]
                        PIPELINE_CACHE[clean_pid] = meta
                        return JSONResponse({"status": "success", "pipeline": meta})
    except Exception as e:
        logger.warning(f"Failed to query Supabase for pipeline {clean_pid}: {e}")

    return JSONResponse({"status": "error", "message": "Pipeline not found"}, status_code=404)


@app.post('/api/v1/pipeline/{pid}')
async def save_pipeline_config_api(pid: str, request: Request):
    """Save/cache pipeline configuration from admin builder."""
    clean_pid = str(pid).strip()
    data = await _read_json_safe(request) or {}
    if not data:
        return JSONResponse({"status": "error", "message": "Missing pipeline JSON"}, status_code=400)

    PIPELINE_CACHE[clean_pid] = data
    return JSONResponse({"status": "success", "message": "Pipeline cached successfully", "pid": clean_pid})


@app.delete('/api/v1/pipeline/{pid}')
def delete_pipeline_config_api(pid: str):
    """Remove pipeline configuration from cache."""
    clean_pid = str(pid).strip()
    PIPELINE_CACHE.pop(clean_pid, None)
    return JSONResponse({"status": "success", "message": "Pipeline removed from cache", "pid": clean_pid})


@app.post('/api/v1/verifications/submit')
async def submit_verification_api(request: Request):
    """
    Applicant submission endpoint. Saves answers (including DOB, Email, Name, custom questions)
    into `public.form_submissions` linked by `form_id`, with legacy fallback to `verifications`.
    """
    data = await _read_json_safe(request) or {}
    if not data:
        return JSONResponse({"status": "error", "message": "Missing submission payload"}, status_code=400)

    session_id = data.get("session_id") or f"emp_sub_{uuid.uuid4().hex[:8]}"
    doc_type = data.get("document_type") or None
    meta = data.get("metadata") or {}
    raw_answers = data.get("answers") or meta.get("answers") or {}
    answers = raw_answers if isinstance(raw_answers, dict) else {}
    pid = data.get("pid") or meta.get("pid") or meta.get("pipelineId") or ""
    if not pid and session_id.startswith("emp_") and len(session_id.split("_")) >= 2:
        pid = session_id.split("_")[1]

    def _pick_answer(match_fn):
        for k, v in answers.items():
            if str(k).startswith("__") or not isinstance(v, str) or not v.strip():
                continue
            if match_fn(str(k).lower()):
                return v.strip()
        return None

    applicant_email = (
        data.get("applicant_email")
        or meta.get("applicant_email")
        or answers.get("Work Email Address")
        or answers.get("Email")
        or answers.get("Email Address")
        or _pick_answer(lambda kl: "email" in kl)
    )
    applicant_name = (
        data.get("extracted_name")
        or data.get("applicant_name")
        or answers.get("Full Legal Name")
        or answers.get("Full Name")
        or answers.get("Name")
        or _pick_answer(lambda kl: kl == "name" or "full name" in kl or "legal name" in kl or "candidate name" in kl or "applicant name" in kl or ("name" in kl and "company" not in kl and "file" not in kl))
        or applicant_email
        or f"Applicant {pid or session_id}"
    )
    dob = (
        data.get("dob")
        or meta.get("dob")
        or answers.get("Date of Birth")
        or answers.get("DOB")
        or answers.get("dob")
        or answers.get("Dat of Birth")
        or answers.get("Birth Date")
        or _pick_answer(lambda kl: kl == "dob" or "birth" in kl)
    )
    overall_status = data.get("overall_status") or "PENDING"
    if overall_status not in ("PENDING", "PROCESSING", "APPROVED", "REJECTED", "MANUAL_REVIEW", "FAILED"):
        overall_status = "PENDING"

    raw_face_match = data.get("face_match_verified")
    face_match_val = bool(raw_face_match) if isinstance(raw_face_match, bool) else None
    raw_liveness = data.get("liveness_verified")
    liveness_val = bool(raw_liveness) if isinstance(raw_liveness, bool) else None
    raw_ocr_conf = data.get("ocr_confidence")
    ocr_conf_val = float(raw_ocr_conf) if isinstance(raw_ocr_conf, (int, float)) else None
    extracted_face_val = data.get("extracted_face_url") or None
    live_holder_face_val = data.get("live_holder_face_url") or None

    try:
        from supabase_client import is_configured, SUPABASE_URL, SUPABASE_TABLE, _get_headers
        import urllib.request, urllib.parse
        if not is_configured():
            return JSONResponse({"status": "success", "session_id": session_id, "supabase": {"status": "unconfigured"}})

        # 1. Resolve `form_id` from `public.forms` and insert into `public.form_submissions`
        form_id = data.get("form_id")
        if not form_id and pid:
            try:
                f_url = f"{SUPABASE_URL}/rest/v1/forms?pid=eq.{urllib.parse.quote(str(pid))}&select=id&limit=1"
                f_req = urllib.request.Request(f_url, headers=_get_headers(), method="GET")
                with urllib.request.urlopen(f_req, timeout=5) as f_resp:
                    f_rows = json.loads(f_resp.read().decode("utf-8"))
                    if f_rows:
                        form_id = f_rows[0].get("id")
            except Exception as fe:
                logger.warning(f"Form lookup warning for pid={pid}: {fe}")

        if form_id:
            sub_payload = {
                "form_id": form_id,
                "pid": str(pid),
                "session_id": session_id,
                "applicant_name": applicant_name,
                "applicant_email": applicant_email,
                "dob": dob,
                "answers": answers,
                "document_type": doc_type,
                "overall_status": overall_status,
                "ocr_confidence": ocr_conf_val,
                "face_match_verified": face_match_val,
                "liveness_verified": liveness_val,
                "extracted_face_url": extracted_face_val,
                "live_holder_face_url": live_holder_face_val,
            }
            sub_headers = _get_headers()
            sub_headers["Prefer"] = "return=minimal"
            sub_url = f"{SUPABASE_URL}/rest/v1/form_submissions"
            req_sub = urllib.request.Request(sub_url, data=json.dumps(sub_payload).encode("utf-8"), headers=sub_headers, method="POST")
            with urllib.request.urlopen(req_sub, timeout=8) as sub_resp:
                return JSONResponse({
                    "status": "success",
                    "session_id": session_id,
                    "table": "form_submissions",
                    "form_id": form_id,
                    "http_status": sub_resp.status
                })

        # 2. Fallback to legacy `verifications` if no parent row exists in `forms`
        payload = {
            "session_id": session_id,
            "document_type": doc_type,
            "extracted_name": applicant_name,
            "dob": dob,
            "overall_status": overall_status if overall_status in ("PENDING", "OCR_COMPLETED", "SUCCESS", "MANUAL_REVIEW", "FAILED", "REJECTED") else "MANUAL_REVIEW",
            "face_match_verified": bool(data.get("face_match_verified", False)),
            "extracted_face_url": data.get("extracted_face_url"),
            "live_holder_face_url": data.get("live_holder_face_url"),
            "metadata": meta
        }
        raw_tenant = data.get("tenant_id")
        if raw_tenant:
            try:
                uuid.UUID(str(raw_tenant))
                payload["tenant_id"] = str(raw_tenant)
            except Exception:
                pass

        url = f"{SUPABASE_URL}/rest/v1/{SUPABASE_TABLE}"
        headers = _get_headers()
        headers["Prefer"] = "return=minimal"
        req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=8) as response:
            return JSONResponse({"status": "success", "session_id": session_id, "table": SUPABASE_TABLE, "http_status": response.status})
    except Exception as e:
        logger.error(f"Failed to submit verification: {e}")
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)


if __name__ == '__main__':
    port = int(os.getenv("PORT", "5001"))
    print(f"* Starting Verifyyy AI OCR Engine (FastAPI) on http://127.0.0.1:{port}...")
    if os.getenv("OCR_STANDALONE", "1").strip() in ("1", "true", "yes"):
        import uvicorn
        uvicorn.run(app, host='0.0.0.0', port=port)

