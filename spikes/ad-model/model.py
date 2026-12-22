"""The small model that learns: ad or show, second by second.

Each second's picture rows, sound row and cues are squeezed to a few dozen
numbers, then a stack of causal convolutions reads the last two minutes.
With "rel" among its inputs it also gets how much each second resembles
the minutes before it (`dataset.resembles`).
Output t is the call for second t - LOOKAHEAD: the model may look that far
past a second before judging it, and no further, so a decision is known
LOOKAHEAD + 1 seconds after the second it is about.
"""
import numpy as np
import torch
from torch import nn

LOOKAHEAD = 2


class Block(nn.Module):
    def __init__(self, width, dilation, drop):
        super().__init__()
        self.pad = 2 * dilation
        self.conv = nn.Conv1d(width, width, 3, dilation=dilation)
        # Each second scaled by itself. A norm that averages over the whole
        # stretch, as GroupNorm does, would let a second see the future.
        self.norm = nn.LayerNorm(width)
        self.drop = nn.Dropout(drop)

    def forward(self, x):
        y = self.conv(nn.functional.pad(x, (self.pad, 0)))
        y = self.norm(y.transpose(1, 2)).transpose(1, 2)
        return x + self.drop(torch.relu(y))


class Head(nn.Module):
    def __init__(self, pic_dim, snd_dim, cue_dim, width=96, drop=0.2, in_drop=0.4,
                 use=("pic", "snd", "cue"), dilations=(1, 2, 4, 8, 16, 32), rel_dim=0):
        super().__init__()
        self.cfg = dict(pic_dim=pic_dim, snd_dim=snd_dim, cue_dim=cue_dim, width=width,
                        drop=drop, in_drop=in_drop, use=list(use), dilations=list(dilations),
                        rel_dim=rel_dim)
        self.use = set(use)
        self.pic = nn.Sequential(nn.LayerNorm(pic_dim), nn.Dropout(in_drop), nn.Linear(pic_dim, 64))
        self.snd = nn.Sequential(nn.LayerNorm(snd_dim), nn.Dropout(in_drop), nn.Linear(snd_dim, 64))
        self.cue = nn.Linear(cue_dim, 16)
        if rel_dim:
            # Brought to a common scale with the training recordings' own
            # average and spread, which `train.fit` fills in.
            self.register_buffer("rel_mean", torch.zeros(rel_dim))
            self.register_buffer("rel_std", torch.ones(rel_dim))
            self.rel = nn.Linear(rel_dim, 32)
        self.mix = nn.Conv1d(64 + 64 + 16 + (32 if rel_dim else 0), width, 1)
        # Each block looks 2 x dilation seconds further back: 1 to 32 reads
        # the last two minutes, 1 to 4 the last quarter minute.
        self.blocks = nn.Sequential(*[Block(width, d, drop) for d in dilations])
        self.out = nn.Conv1d(width, 1, 1)

    def forward(self, pic, snd, cue, rel=None):
        """[batch, seconds, dim] each -> logits [batch, seconds]."""
        parts = [self.pic(pic), self.snd(snd), self.cue(cue)]
        for i, name in enumerate(("pic", "snd", "cue")):
            if name not in self.use:
                parts[i] = torch.zeros_like(parts[i])
            elif self.training and name != "cue":
                # Drop a whole input for some sequences, so neither the
                # picture nor the sound is leaned on alone.
                keep = (torch.rand(parts[i].shape[0], 1, 1, device=parts[i].device) > 0.1)
                parts[i] = parts[i] * keep
        if self.cfg["rel_dim"]:
            parts.append(self.rel((rel - self.rel_mean) / self.rel_std))
        x = torch.relu(self.mix(torch.cat(parts, 2).transpose(1, 2)))
        return self.out(self.blocks(x)).squeeze(1)


@torch.no_grad()
def predict(models, rec, device="cpu"):
    """Chance of ad for each second of a recording, as a live run would give
    it: the value for second s uses nothing after second s + LOOKAHEAD.
    Several models' chances are averaged."""
    t = lambda k: torch.from_numpy(rec[k]).unsqueeze(0).to(device)
    probs = []
    for model in models:
        model.eval()
        rel = t("rel") if model.cfg["rel_dim"] else None
        logits = model(t("pic"), t("snd"), t("cue"), rel)[0].cpu().numpy()
        probs.append(1 / (1 + np.exp(-logits)))
    prob = np.mean(probs, axis=0)
    # Output t judges second t - LOOKAHEAD; the last seconds have no call yet.
    return np.concatenate([prob[LOOKAHEAD:], np.full(LOOKAHEAD, np.nan, np.float32)])
