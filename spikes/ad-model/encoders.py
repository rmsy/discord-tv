"""The ready-made encoders the bake-off compares, behind one interface.

A picture encoder turns uint8 pictures [n, S, S, 3] into one row of numbers
each; a sound encoder turns mono sound into one row per second. Their
weights are frozen: only the small model in `model.py` learns.

The `stub` picture encoder and the `logmel` sound encoder need no download.
They are there to test the plumbing and as the floor a real encoder has to
beat. The others fetch their weights on first use (Hugging Face for the
picture encoders, Zenodo for PANNs) into the usual caches.
"""
import hashlib
import os
import urllib.request

import numpy as np
import torch
import torch.nn.functional as F

from media import AUDIO_RATE

# name: (open_clip architecture, pretrained tag). Checked against
# open_clip 4.3.0's list_pretrained().
OPEN_CLIP = {
    "mobileclip2-s0": ("MobileCLIP2-S0", "dfndr2b"),
    "mobileclip2-s2": ("MobileCLIP2-S2", "dfndr2b"),
    "mobileclip2-b": ("MobileCLIP2-B", "dfndr2b"),
    "siglip2-b16": ("ViT-B-16-SigLIP2-256", "webli"),
}
PICTURE = ["stub", *OPEN_CLIP]
SOUND = ["logmel", "panns-cnn14"]

PANNS_URL = "https://zenodo.org/record/3987831/files/Cnn14_mAP%3D0.431.pth?download=1"
PANNS_MD5 = "541141fa2ee191a88f24a3219fff024e"      # the checksum Zenodo lists for it
LABELS_SHA256 = "cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429"


def pick_device(name=None):
    if name:
        return torch.device(name)
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


class StubPicture:
    """Colour averaged over a 6x6 grid: no weights, knows nothing of meaning."""
    dim = 108

    def __init__(self, device):
        self.device = device

    @torch.no_grad()
    def __call__(self, pics):
        x = torch.from_numpy(pics).to(self.device).permute(0, 3, 1, 2).float() / 255
        x = F.adaptive_avg_pool2d(x, 6).flatten(1) - 0.5
        return x.cpu().numpy()


class OpenClipPicture:
    def __init__(self, name, device):
        import open_clip
        arch, tag = OPEN_CLIP[name]
        model = open_clip.create_model(arch, pretrained=tag)
        cfg = open_clip.get_model_preprocess_cfg(model)
        size = cfg["size"]
        self.size = (size, size) if isinstance(size, int) else tuple(size)
        self.mean = torch.tensor(cfg["mean"], device=device).view(1, 3, 1, 1)
        self.std = torch.tensor(cfg["std"], device=device).view(1, 3, 1, 1)
        self.model, self.device = model.eval().to(device), device
        with torch.no_grad():
            self.dim = self.model.encode_image(
                torch.zeros(1, 3, *self.size, device=device)).shape[1]

    @torch.no_grad()
    def __call__(self, pics):
        x = torch.from_numpy(pics).to(self.device).permute(0, 3, 1, 2).float() / 255
        if x.shape[-2:] != self.size:
            # The whole frame squashed to the encoder's square, not cropped:
            # corners and tickers are where logos and ad graphics sit.
            x = F.interpolate(x, self.size, mode="bicubic", antialias=True,
                              align_corners=False).clamp(0, 1)
        x = (x - self.mean) / self.std
        return self.model.encode_image(x, normalize=True).float().cpu().numpy()


class LogMel:
    """Mean and spread of 64 mel bands over each second: no weights."""
    dim = 128

    def __init__(self, device):
        self.device = device
        n_fft, n_mels = 1024, 64
        self.n_fft, self.hop = n_fft, 320
        self.window = torch.hann_window(n_fft, device=device)
        # Triangular mel filters, 50 Hz to 14 kHz.
        hz = lambda m: 700 * (10 ** (m / 2595) - 1)
        mel = lambda f: 2595 * np.log10(1 + f / 700)
        edges = hz(np.linspace(mel(50), mel(14000), n_mels + 2))
        freqs = np.linspace(0, AUDIO_RATE / 2, n_fft // 2 + 1)
        fb = np.zeros((n_mels, len(freqs)), np.float32)
        for i in range(n_mels):
            lo, mid, hi = edges[i:i + 3]
            fb[i] = np.clip(np.minimum((freqs - lo) / (mid - lo), (hi - freqs) / (hi - mid)), 0, None)
        self.fb = torch.from_numpy(fb).to(device)

    @torch.no_grad()
    def __call__(self, pcm):
        """pcm: float32 [n * AUDIO_RATE] -> [n, 128]."""
        x = torch.from_numpy(pcm).to(self.device).view(-1, AUDIO_RATE)
        spec = torch.stft(x, self.n_fft, self.hop, window=self.window,
                          center=False, return_complex=True).abs() ** 2
        logmel = torch.log10(torch.einsum("mf,bft->bmt", self.fb, spec) + 1e-8)
        logmel = (logmel + 4) / 4       # roughly -1..1 for ordinary sound
        return torch.cat([logmel.mean(2), logmel.std(2)], 1).cpu().numpy()


class PannsCnn14:
    """PANNs CNN14 (AudioSet): the 2,048 numbers before its class layer, from
    the two seconds that end with each second."""
    dim = 2048

    def __init__(self, device):
        home = os.path.join(os.path.expanduser("~"), "panns_data")
        path = os.path.join(home, "Cnn14_mAP=0.431.pth")
        os.makedirs(home, exist_ok=True)
        if not os.path.exists(path) or os.path.getsize(path) < 3e8:
            # panns_inference fetches this with wget, which macOS lacks.
            print("downloading PANNs CNN14 weights (about 330 MB)", flush=True)
            urllib.request.urlretrieve(PANNS_URL, path + ".part")
            with open(path + ".part", "rb") as f:
                if hashlib.file_digest(f, "md5").hexdigest() != PANNS_MD5:
                    raise SystemExit("PANNs weights: wrong checksum, not loading them")
            # The file is in torch's old pickle format, which torch.load now
            # refuses by default. Its checksum is right, so read it once the
            # old way and keep a copy in the current format.
            state = torch.load(path + ".part", map_location="cpu", weights_only=False)
            torch.save({"model": state["model"]}, path)
            os.remove(path + ".part")
        labels = os.path.join(home, "class_labels_indices.csv")
        if not os.path.exists(labels):
            urllib.request.urlretrieve(
                "https://storage.googleapis.com/us_audioset/youtube_corpus/v1/csv/"
                "class_labels_indices.csv", labels + ".part")
            with open(labels + ".part", "rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != LABELS_SHA256:
                    raise SystemExit("AudioSet labels: wrong checksum, not using them")
            os.rename(labels + ".part", labels)
        from panns_inference import AudioTagging
        # Its sound front end uses operations MPS lacks in some versions, and
        # it is quick on the CPU.
        self.tagger = AudioTagging(checkpoint_path=path, device="cpu")
        self.carry = np.zeros(AUDIO_RATE, np.float32)

    def __call__(self, pcm):
        x = np.concatenate([self.carry, pcm])
        self.carry = pcm[-AUDIO_RATE:].copy()
        n = len(pcm) // AUDIO_RATE
        windows = np.stack([x[i * AUDIO_RATE:(i + 2) * AUDIO_RATE] for i in range(n)])
        out = []
        for i in range(0, n, 32):
            _, emb = self.tagger.inference(windows[i:i + 32])
            out.append(np.asarray(emb, np.float32))
        return np.concatenate(out)


def picture(name, device):
    if name == "stub":
        return StubPicture(device)
    if name in OPEN_CLIP:
        return OpenClipPicture(name, device)
    raise SystemExit(f"unknown picture encoder {name}; choose from {PICTURE}")


def sound_encoder(name, device):
    if name == "logmel":
        return LogMel(device)
    if name == "panns-cnn14":
        return PannsCnn14(device)
    raise SystemExit(f"unknown sound encoder {name}; choose from {SOUND}")
