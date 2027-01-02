# Secure Local Face ID (Desktop App + CLI)

100% offline face detection and recognition built with local ONNX models (**InsightFace SCRFD + ArcFace**), designed for:
- **Desktop Pop-Up App** (`python main.py` in VS Code — built with PyQt6, zero open ports, zero browser VRAM overhead)
- **4K Webcam** testing & high-resolution facial registration
- **2 Room CCTVs** running live facial recognition simultaneously
- **Hardware**: **AMD Ryzen 5 5500U** (6 cores / 12 threads) + **NVIDIA GeForce RTX 3050 Laptop GPU (4 GB VRAM)**

## Launch the Desktop App (Recommended)

Open [main.py](main.py) in VS Code and press **Run**, or run:

```powershell
cd FaceDetection
python main.py
```

Inside the app you have 3 tabs:
1. **Dual CCTV Room Monitor**: Enter `0` in Cam 1 to test with your 4K webcam now, or enter your 2 LAN RTSP CCTV URLs (or load `cameras.json`) for side-by-side live recognition, room presence tracking, privacy blur (`B`), and local audit logging. Press **Pop out** above a camera to open it in its own resizable window: `F11` or double-click for full screen, `Esc` to leave it, **Keep on top** to pin it. Close the window to bring the view back. Drag the dividers between panels to resize them (double-click a divider to reset it), or press the arrows button above a camera, or double-click its video, to give it the whole workspace. Press `Ctrl+B` or the button at the top of the side panel to collapse it to icons. The console remembers the layout in `console_layout.ini`.
2. **4K Face Registration**: Captures full 3840×2160 MJPG frames with live sharpness checks and 5-angle pose prompts (including slight downward tilt for ceiling/wall CCTVs). Press `Space` or enable auto-capture.
3. **Encrypted Vault & Settings**: Manage enrolled identities, pin/verify local ONNX SHA-256 hashes, switch `buffalo_l`/`buffalo_s`, adjust `det_size` (`640` / `960` for distant room faces), GPU VRAM cap, CPU threads, and recognition threshold.

## CLI Workflow (Optional / Headless)

### 1. Test on Your 4K Webcam
```powershell
cd FaceDetection

# Pin SHA-256 hashes of your local ONNX models (optional, one-time)
python face_recognition_secure.py verify-models --init

# Live test with your 4K webcam (MJPG @ 3840x2160, scaled preview to fit screen)
python face_recognition_secure.py webcam --4k
```

### 2. Facial Registration (4K Webcam)
Enrolls 5 multi-angle samples directly from the full 4K frame (with on-screen pose prompts including a slight downward head tilt so eye-level webcam embeddings match ceiling/wall-mounted room CCTVs accurately):
```powershell
python face_recognition_secure.py enroll-cam --first-name "Maria" --last-name "Santos" --student-id "1234567" --4k --samples 5
```
- Press `SPACE` to capture each angle (or `A` for auto-capture), `Q` to finish.
- Only irreversible 512-D embeddings are saved inside the AES-256-GCM encrypted `vault/faces.vault`—no raw face photos are stored.

### 3. Live Recognition on 2 Room CCTVs
Copy `cameras.example.json` to `cameras.json` (git-ignored) and put your 2 local LAN CCTV RTSP URLs inside (use `${ENV_VAR}` placeholders so RTSP passwords never touch terminal history):

```powershell
# Set credentials in current session (never saved to disk or shell history if using Read-Host)
$env:CCTV1_USER = "admin"; $env:CCTV1_PASS = (Read-Host "CCTV 1 Password" -AsSecureString | ConvertFrom-PlainText)

# Run both CCTVs side-by-side sharing ONE RTX 3050 GPU engine
python face_recognition_secure.py cctv --config cameras.json --audit

# Better distant-face detection across a larger room (uses 960x960 detector input)
python face_recognition_secure.py --det-size 960 cctv --config cameras.json --stride 2 --audit

# Background / 24-7 headless mode (no GUI window, logs events to vault/audit.jsonl)
python face_recognition_secure.py cctv --config cameras.json --headless --audit
```

You can also pass camera sources directly (RTSP URLs, USB indices like `0 1`, or local test videos):
```powershell
python face_recognition_secure.py cctv --cameras "rtsp://user:pass@192.168.1.50:554/stream1" "rtsp://user:pass@192.168.1.51:554/stream1"
```

## Hardware Optimization (Ryzen 5 5500U + RTX 3050 4 GB)

- **Single Shared GPU Engine for Both CCTVs**: Uses **one** `LocalFaceEngine` on the RTX 3050 and multiplexes both CCTV feeds round-robin. Never doubles VRAM on your 4 GB card (capped at **1.5 GB** via `--vram-mb 1536`, `kSameAsRequested`, `HEURISTIC` cuDNN search, `detection` + `recognition` modules only).
- **4K MJPG Capture**: Automatically requests `MJPG` fourcc on Windows DirectShow so 4K USB webcams run smoothly at 30 FPS instead of dropping to 5 FPS uncompressed YUY2.
- **Dedicated CPU Threads per Camera**: Each CCTV runs in its own Ryzen 5 5500U capture thread with buffer size 1 and automatic exponential-backoff reconnect on stream drops; ONNX Runtime is locked to 6 physical-core threads and OpenCV to 4 threads.
- **Smooth Video**: The console draws video in its own thread, so the picture does not wait for recognition. It draws each view at the size it has on screen, and skips hidden views. With privacy blur on, only analyzed frames are shown, so the frame rate drops in a crowded room.
- **Crowds**: Three or more faces are recognized together, four per GPU call, in a session of their own. This needs about 250 MB more GPU memory. If it does not fit, faces are recognized one by one.
- **No Work on Black Bars**: The face search covers only the camera picture, not the padding that would make it square. Each picture shape keeps its own GPU session, because CUDA re-tunes itself (about 150 ms) when a shape changes.
- **Fast Start**: Only the three models in use are loaded, and the window opens before they are ready.
- **Model Choices**:
  - `--model buffalo_l` (default): Highest accuracy for room CCTV angles & distance (SCRFD-10G + ArcFace ResNet50).
  - `--model buffalo_s`: Ultra-fast / cooler laptop operation (SCRFD-500M + MobileFaceNet).

## Security & Privacy Guarantees

- **100% Air-Gapped Local AI**: Loads cached ONNX models strictly from `~/.insightface/models/`; zero cloud APIs or external calls.
- **LAN-Only RTSP Guard**: Blocks non-private/public internet RTSP endpoints by default so camera feeds stay strictly on your local network.
- **RTSP Credential Redaction**: Masks `user:password@` in all console logs, window overlays, and audit logs.
- **AES-256-GCM Encrypted Vault**: Authenticated encryption via a Windows ACL-restricted local 256-bit keyfile (or `--passphrase` with Scrypt KDF). Safe JSON + base64 float32 serialization only (zero `pickle`/`eval`).
- **Privacy Blur & Anti-False-Accept**: Press `B` in live view to blur unrecognized faces; enforces cosine threshold, second-best identity margin, and multi-frame temporal voting per camera.
- **Enrollment Conflict Checks**: Refuses a different face under an existing student ID, and an enrolled face under a second ID.
- **Camera Passwords**: The console keeps `${ENV_VAR}` placeholders as written, so **Save** does not store the password. A password typed directly into a camera URL is saved as plain text in `cameras.json`.
