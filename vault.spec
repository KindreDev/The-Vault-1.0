# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for The Vault
# Run with:  pyinstaller vault.spec --noconfirm
# (Or just double-click build.bat)

import os
import runpy
from PyInstaller.utils.win32.versioninfo import (
    FixedFileInfo, StringFileInfo, StringStruct, StringTable, VarFileInfo, VarStruct, VSVersionInfo,
)

block_cipher = None

# SPECPATH is the directory containing this spec file (the project root)
ROOT          = os.path.abspath(SPECPATH)
APP_VERSION = runpy.run_path(os.path.join(ROOT, 'backend', 'app_version.py'))['APP_VERSION']
VERSION_PARTS = tuple(int(part) for part in APP_VERSION.split('.')) + (0,)
WINDOWS_VERSION = VSVersionInfo(
    ffi=FixedFileInfo(filevers=VERSION_PARTS, prodvers=VERSION_PARTS,
                      mask=0x3f, flags=0, OS=0x40004, fileType=1, subtype=0, date=(0, 0)),
    kids=[StringFileInfo([StringTable('040904B0', [
        StringStruct('FileDescription', 'The Vault'),
        StringStruct('FileVersion', APP_VERSION),
        StringStruct('ProductName', 'The Vault'),
        StringStruct('ProductVersion', APP_VERSION),
        StringStruct('OriginalFilename', 'vault.exe'),
    ])]), VarFileInfo([VarStruct('Translation', [1033, 1200])])],
)
BACKEND_DIR   = os.path.join(ROOT, 'backend')
FRONTEND_DIST = os.path.abspath(os.environ.get('VAULT_FRONTEND_DIST') or os.path.join(ROOT, 'frontend', 'dist'))
MOBILE_PWA_DIST = os.path.join(ROOT, 'frontend-mobile', 'dist-pwa')
FFMPEG_EXE    = os.path.join(ROOT, 'tools', 'ffmpeg.exe')
FFPROBE_EXE   = os.path.join(ROOT, 'tools', 'ffprobe.exe')
VLC_DIR       = os.path.join(ROOT, 'tools', 'vlc')
FFMPEG_LICENSE = os.path.join(ROOT, 'licenses', 'ffmpeg-GPL-3.0.txt')
if not all(os.path.isfile(path) for path in (FFMPEG_EXE, FFPROBE_EXE, FFMPEG_LICENSE)):
    raise RuntimeError('FFmpeg, FFprobe, and their license must be present before packaging. Run get_ffmpeg.ps1 to prepare missing tools.')
if not all(os.path.exists(os.path.join(VLC_DIR, item)) for item in ('libvlc.dll', 'libvlccore.dll', 'plugins', 'COPYING.txt')):
    raise RuntimeError('Bundled VLC runtime missing. Run get_vlc.ps1 before packaging.')

# Build the datas list — always include the frontend, bundle ffmpeg if present
_datas = [(FRONTEND_DIST, 'frontend/dist')]
_datas.append((VLC_DIR, 'vlc'))
_datas.append((os.path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), '.'))
_datas.append((os.path.join(ROOT, 'licenses', 'libvlc-python-vlc-LGPL-2.1.txt'), 'licenses'))
_datas.append((FFMPEG_LICENSE, 'licenses'))
_datas.append((os.path.join(ROOT, 'licenses', 'MultiFunPlayer-MIT.txt'), 'licenses'))
_datas.append((os.path.join(ROOT, 'licenses', 'pyserial-BSD.txt'), 'licenses'))

# CHANGELOG.md + version.json — read at runtime to build the in-app changelog
# history (Settings → Changelog). Both live at the project root.
CHANGELOG_MD = os.path.join(ROOT, 'CHANGELOG.md')
VERSION_JSON = os.path.join(ROOT, 'version.json')
TCG_ROOM_MANIFEST = os.path.join(BACKEND_DIR, 'data', 'tcg_room', 'module-manifest-v1.json')
TCG_TRADER_MANIFEST = os.path.join(BACKEND_DIR, 'data', 'tcg_room', 'traders-v1.json')
if os.path.isfile(CHANGELOG_MD):
    _datas.append((CHANGELOG_MD, '.'))
if os.path.isfile(VERSION_JSON):
    _datas.append((VERSION_JSON, '.'))
if os.path.isfile(TCG_ROOM_MANIFEST):
    _datas.append((TCG_ROOM_MANIFEST, 'data/tcg_room'))
if os.path.isfile(TCG_TRADER_MANIFEST):
    _datas.append((TCG_TRADER_MANIFEST, 'data/tcg_room'))
# Arena preset dialogue lines (services/arena/dialogue.py reads data/arena/dialogue/<locale>/).
ARENA_DIALOGUE_DIR = os.path.join(BACKEND_DIR, 'data', 'arena', 'dialogue')
if os.path.isdir(ARENA_DIALOGUE_DIR):
    _datas.append((ARENA_DIALOGUE_DIR, 'data/arena/dialogue'))

# Mobile PWA (served at /m for phones on the LAN). Built via build:pwa; skipped
# gracefully if it hasn't been built yet.
if os.path.isdir(MOBILE_PWA_DIST):
    _datas.append((MOBILE_PWA_DIST, 'frontend-mobile/dist-pwa'))
    print("[vault.spec] Bundling mobile PWA (frontend-mobile/dist-pwa)")
else:
    print("[vault.spec] WARNING: frontend-mobile/dist-pwa not found — phones won't get the /m app. Run: npm run build:pwa")
if os.path.isfile(FFMPEG_EXE):
    _datas.append((FFMPEG_EXE, '.'))   # extracted to sys._MEIPASS/ffmpeg.exe at runtime
    print(f"[vault.spec] Bundling ffmpeg.exe ({os.path.getsize(FFMPEG_EXE)//1024//1024} MB)")
else:
    print("[vault.spec] WARNING: tools/ffmpeg.exe not found — video thumbnails won't work in the bundle")
if os.path.isfile(FFPROBE_EXE):
    _datas.append((FFPROBE_EXE, '.'))
    print(f"[vault.spec] Bundling ffprobe.exe ({os.path.getsize(FFPROBE_EXE)//1024//1024} MB)")
else:
    print("[vault.spec] WARNING: tools/ffprobe.exe not found — browser video conversion will be slower")

# GPU DLLs (cuDNN / cuBLAS / CUDA runtime) are NOT bundled in the installer.
# They are ~1.6 GB and only needed by users with NVIDIA GPUs.
# On first use of AI Tagging, the app detects the GPU and offers a one-time
# download via the GPU support panel in Settings → AI Tagging.
# DLLs are saved to %APPDATA%\TheVault\gpu_dlls\ and survive reinstalls.
_binaries = []

a = Analysis(
    [os.path.join(BACKEND_DIR, 'main.py')],
    pathex=[ROOT, BACKEND_DIR],
    binaries=[],
    datas=_datas,
    hiddenimports=[
        # ── T-Code output worker (vault.exe --serial-worker) ─────────────────
        'pillow_heif',
        'services.serial_worker',
        'services.serial_process',
        'multiprocessing.connection',
        # ── Uvicorn ──────────────────────────────────────────────────────────
        # Uvicorn loads these dynamically; PyInstaller misses them by default.
        'uvicorn.logging',
        'uvicorn.loops',
        'uvicorn.loops.auto',
        'uvicorn.loops.asyncio',
        'uvicorn.protocols',
        'uvicorn.protocols.http',
        'uvicorn.protocols.http.auto',
        'uvicorn.protocols.http.h11_impl',
        'uvicorn.protocols.websockets',
        'uvicorn.protocols.websockets.auto',
        'uvicorn.protocols.websockets.websockets_impl',
        'uvicorn.protocols.websockets.wsproto_impl',
        'uvicorn.lifespan',
        'uvicorn.lifespan.off',
        'uvicorn.lifespan.on',
        # ── SQLAlchemy ───────────────────────────────────────────────────────
        'sqlalchemy.dialects.sqlite',
        'sqlalchemy.dialects.sqlite.pysqlite',
        'sqlalchemy.sql.default_comparator',
        'sqlalchemy.ext.declarative',
        # ── FastAPI / Starlette ──────────────────────────────────────────────
        'starlette.middleware.base',
        'starlette.staticfiles',
        'starlette.responses',
        # ── Pydantic v2 ──────────────────────────────────────────────────────
        'pydantic',
        'pydantic.deprecated.class_validators',
        'pydantic.deprecated.config',
        'pydantic.deprecated.tools',
        # ── Pillow (image processing — used in scanner, creators, gamification) ─
        'PIL',
        'PIL.Image',
        'PIL.ImageOps',
        'PIL.ImageFile',
        # ── numpy (AI tagging dependency — must NOT be excluded) ─────────────
        'numpy',
        'numpy.core',
        'numpy.core._multiarray_umath',
        # ── onnxruntime (AI tagger inference engine) ─────────────────────────
        # onnxruntime uses ctypes to load provider DLLs at runtime; most of its
        # internals are C extensions that PyInstaller won't find via static analysis.
        'onnxruntime',
        'onnxruntime.capi',
        'onnxruntime.capi.onnxruntime_inference_collection',
        'onnxruntime.capi._pybind_state',
        # ── huggingface_hub (model downloader for AI tagger) ─────────────────
        # hf_hub uses importlib to load backends; list the ones we actually use.
        'huggingface_hub',
        'huggingface_hub.file_download',
        'huggingface_hub.utils',
        # ── imagehash (perceptual hashing for dedup) ─────────────────────────
        # Imported lazily inside _hash_file() — PyInstaller misses it without this.
        # imagehash.phash() imports scipy.fftpack at the module level, so scipy
        # MUST be bundled or every hash silently fails and returns None.
        'imagehash',
        'scipy',
        'scipy.fftpack',
        # ── py7zr (7z archive inspection + extraction in Loading Bay) ─────────
        # Imported lazily in services/intake.py; its codec backends are pulled
        # in dynamically, so declare the package explicitly.
        'py7zr',
        # ── Other ────────────────────────────────────────────────────────────
        'multipart',
        'aiofiles',
        'h11',
        'anyio',
        'anyio._backends._asyncio',
        'httpx',
        'email.mime.multipart',
        'email.mime.text',
        # ── PyWebView (standalone window) ─────────────────────────────────────
        # pywebview dynamically loads its platform backend. On Windows it uses
        # the winforms (WebView2 / EdgeChromium) backend via pythonnet (clr).
        'webview',
        'vlc',
        'desktop_api',
        'services.native_video',
        'services.native_video_surface',
        'services.serial_playback',
        'serial',
        'serial.serialwin32',
        'serial.tools.list_ports',
        'serial.tools.list_ports_windows',
        'services.release_survey',
        'services.gallery_cover_repair',
        'services.nudenet',              # loaded lazily when the NudeNet add-on runs
        'services.vibe',                 # loaded lazily when the Spice vibe check add-on runs
        'webview.platforms',
        'webview.platforms.winforms',
        'clr',
        'clr_loader',
        'System',
        'System.Windows.Forms',
        'System.Drawing',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        # Trim things we definitely don't use
        # NOTE: numpy is intentionally NOT here — it's required by onnxruntime / AI tagger
        'tkinter',
        'matplotlib',
        'pandas',
        'IPython',
        'jupyter',
        'notebook',
        'pytest',
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='vault',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,  # Hidden — logs are captured to the in-app Console page instead
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    version=WINDOWS_VERSION,
    icon=os.path.join(ROOT, 'frontend', 'public', 'favicon.ico') if os.path.isfile(os.path.join(ROOT, 'frontend', 'public', 'favicon.ico')) else None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='vault',
)
