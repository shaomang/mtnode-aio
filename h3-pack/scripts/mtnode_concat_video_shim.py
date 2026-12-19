import math
from fractions import Fraction
from typing_extensions import override
import torch
import torch.nn.functional as F
from comfy_api.latest import ComfyExtension, io, InputImpl, Types


class ConcatenateVideo(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ConcatenateVideo",
            display_name="Concatenate Video",
            category="video",
            essentials_category="Video Tools",
            description="Compatibility shim that concatenates video segments in order.",
            inputs=[
                io.Autogrow.Input(
                    "videos",
                    template=io.Autogrow.TemplatePrefix(
                        io.Video.Input("video", tooltip="A video segment to append."),
                        prefix="video",
                        min=1,
                        max=100,
                    ),
                    tooltip="Video segments to concatenate in input order.",
                ),
                io.Combo.Input(
                    "codec",
                    options=Types.VideoCodec.as_input(),
                    default="auto",
                    advanced=True,
                    tooltip="Codec option retained for ComfyUI graph compatibility.",
                ),
                io.Audio.Input(
                    "complete_audio",
                    optional=True,
                    advanced=True,
                    tooltip="Optional complete soundtrack for the concatenated video.",
                ),
            ],
            outputs=[io.Video.Output(tooltip="The concatenated video.")],
            is_input_list=True,
        )

    @staticmethod
    def _resample_waveform(waveform: torch.Tensor, src_sr: int, dst_sr: int) -> torch.Tensor:
        if src_sr == dst_sr or src_sr <= 0 or dst_sr <= 0 or waveform.shape[-1] == 0:
            return waveform
        try:
            import torchaudio
            return torchaudio.functional.resample(waveform.float(), src_sr, dst_sr)
        except Exception:
            target_len = max(1, int(round(waveform.shape[-1] * (float(dst_sr) / float(src_sr)))))
            return F.interpolate(waveform.float(), size=target_len, mode="linear", align_corners=False)

    @classmethod
    def execute(cls, videos: io.Autogrow.Type, codec=None, complete_audio=None) -> io.NodeOutput:
        flat_videos = []
        if isinstance(videos, dict):
            for group in videos.values():
                if isinstance(group, (list, tuple)):
                    flat_videos.extend(v for v in group if v is not None)
                elif group is not None:
                    flat_videos.append(group)
        elif isinstance(videos, (list, tuple)):
            flat_videos.extend(v for v in videos if v is not None)

        if not flat_videos:
            raise ValueError("ConcatenateVideo requires at least one video input.")

        override_audio = complete_audio[0] if isinstance(complete_audio, (list, tuple)) and complete_audio else None
        if len(flat_videos) == 1 and override_audio is None:
            return io.NodeOutput(flat_videos[0])

        comps = [v.get_components() for v in flat_videos]
        base_comp = comps[0]
        target_fps = base_comp.frame_rate or Fraction(24)
        base_img = base_comp.images
        target_h = int(base_img.shape[1]) if base_img.ndim >= 3 else 0
        target_w = int(base_img.shape[2]) if base_img.ndim >= 3 else 0
        target_c = int(base_img.shape[-1]) if base_img.ndim >= 4 else 3
        target_device = base_img.device
        target_dtype = base_img.dtype

        img_chunks = []
        for comp in comps:
            img = comp.images.to(device=target_device, dtype=target_dtype)
            if img.ndim == 4 and target_h > 0 and target_w > 0:
                if int(img.shape[1]) != target_h or int(img.shape[2]) != target_w:
                    nchw = img.permute(0, 3, 1, 2).float()
                    resized = F.interpolate(nchw, size=(target_h, target_w), mode="bilinear", align_corners=False)
                    img = resized.permute(0, 2, 3, 1).to(dtype=target_dtype)
                if int(img.shape[-1]) != target_c:
                    if int(img.shape[-1]) > target_c:
                        img = img[..., :target_c]
                    else:
                        pad = target_c - int(img.shape[-1])
                        img = F.pad(img, (0, pad), value=1.0)
            img_chunks.append(img)

        merged_images = img_chunks[0] if len(img_chunks) == 1 else torch.cat(img_chunks, dim=0)

        merged_audio = None
        if override_audio is not None:
            merged_audio = override_audio
        else:
            auds = [c.audio for c in comps if c.audio is not None and isinstance(c.audio, dict) and c.audio.get("waveform") is not None]
            if auds:
                first_aud = auds[0]
                target_sr = int(first_aud.get("sample_rate") or 44100)
                max_ch = max(int(a["waveform"].shape[1]) for a in auds if a["waveform"].ndim == 3)
                aud_device = first_aud["waveform"].device
                aud_dtype = first_aud["waveform"].dtype
                aud_chunks = []
                for comp in comps:
                    a = comp.audio
                    if a is not None and isinstance(a, dict) and a.get("waveform") is not None:
                        wf = a["waveform"]
                        if wf.ndim == 2:
                            wf = wf.unsqueeze(0)
                        sr = int(a.get("sample_rate") or target_sr)
                        wf = cls._resample_waveform(wf, sr, target_sr).to(device=aud_device, dtype=aud_dtype)
                        ch = int(wf.shape[1])
                        if ch < max_ch:
                            wf = wf.repeat(1, max_ch, 1)[:, :max_ch, :]
                        elif ch > max_ch:
                            wf = wf[:, :max_ch, :]
                        aud_chunks.append(wf)
                    else:
                        n_frames = int(comp.images.shape[0]) if comp.images.ndim >= 1 else 0
                        fps_val = float(comp.frame_rate or target_fps or 24.0)
                        n_samples = max(0, int(round((n_frames / max(1e-6, fps_val)) * target_sr)))
                        if n_samples > 0:
                            aud_chunks.append(torch.zeros((1, max_ch, n_samples), device=aud_device, dtype=aud_dtype))
                if aud_chunks:
                    merged_wf = aud_chunks[0] if len(aud_chunks) == 1 else torch.cat(aud_chunks, dim=-1)
                    merged_audio = {"waveform": merged_wf, "sample_rate": target_sr}

        bit_depth = 8
        color_space = "sRGB"
        try:
            bit_depth = flat_videos[0].get_bit_depth()
        except Exception:
            pass
        try:
            color_space = flat_videos[0].get_color_space()
        except Exception:
            pass

        return io.NodeOutput(
            InputImpl.VideoFromComponents(
                Types.VideoComponents(images=merged_images, audio=merged_audio, frame_rate=target_fps),
                bit_depth=bit_depth,
                color_space=color_space,
            )
        )


class MtnodeConcatVideoExtension(ComfyExtension):
    @override
    async def get_node_list(self) -> list[type[io.ComfyNode]]:
        try:
            import nodes
            if "ConcatenateVideo" in getattr(nodes, "NODE_CLASS_MAPPINGS", {}):
                return []
        except Exception:
            pass
        try:
            from comfy_extras import nodes_video
            if hasattr(nodes_video, "ConcatenateVideo"):
                return []
        except Exception:
            pass
        return [ConcatenateVideo]


async def comfy_entrypoint() -> MtnodeConcatVideoExtension:
    return MtnodeConcatVideoExtension()
