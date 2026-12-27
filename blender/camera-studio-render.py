#!/usr/bin/env python3
"""
MTNode Director Console — 1:1 Wooden Artist Mannequin & Photography Studio
---------------------------------------------------------------------------
Builds a minimalist, high-craft photography studio cyclorama with a 1:1
life-size (1.75m) articulated beechwood artist mannequin in Blender 5.2+.

Modes (arguments after `--`):
  --export-glb <path>
      Exports the studio + mannequin + OTS shoulder proxy as a self-contained
      GLB with procedurally generated seamless beechwood grain texture packed.

  --render-refs <dir>
      Renders curated studio benchmark JPEG stills covering shot sizes, focal
      lengths, camera angles, and lighting presets, plus manifest.json.

  --render-single --params-json <json> --out <jpg>
      Renders a single exact camera/lighting combination for live WYSIWYG
      confirmation from MTNode Director Console.
"""

import argparse
import json
import math
import os
import sys
import tempfile

import bpy
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Optical & Lighting Specifications (single source of truth shared with JS)
# ---------------------------------------------------------------------------

SHOT_SPECS = {
    "els": {"label": "大远景", "aim_z": 0.96, "frame_h": 7.60, "az_deg": -10.0},
    "ls": {"label": "远景", "aim_z": 0.92, "frame_h": 4.00, "az_deg": -8.0},
    "fs": {"label": "全景", "aim_z": 0.90, "frame_h": 2.24, "az_deg": -6.0},
    "ms": {"label": "中景", "aim_z": 1.24, "frame_h": 1.28, "az_deg": -7.0},
    "mcu": {"label": "中近景", "aim_z": 1.46, "frame_h": 0.80, "az_deg": -8.0},
    "cu": {"label": "近景", "aim_z": 1.56, "frame_h": 0.52, "az_deg": -10.0},
    "ecu": {"label": "特写", "aim_z": 1.62, "frame_h": 0.29, "az_deg": -12.0},
    "ots": {"label": "过肩", "aim_z": 1.50, "frame_h": 0.90, "az_deg": 18.0},
    "pov": {"label": "主观", "aim_z": 1.45, "frame_h": 1.60, "az_deg": 0.0},
}

ANGLE_ALIASES = {
    "平视": "eye_level",
    "eye_level": "eye_level",
    "eye level": "eye_level",
    "level": "eye_level",
    "低机位仰拍": "low_angle",
    "低机位": "low_angle",
    "仰拍": "low_angle",
    "low_angle": "low_angle",
    "low angle": "low_angle",
    "高机位俯拍": "high_angle",
    "高机位": "high_angle",
    "俯拍": "high_angle",
    "high_angle": "high_angle",
    "high angle": "high_angle",
    "鸟瞰": "birds_eye",
    "俯视": "birds_eye",
    "birds_eye": "birds_eye",
    "bird's eye": "birds_eye",
    "top_down": "birds_eye",
    "top down": "birds_eye",
    "荷兰角斜拍": "dutch_angle",
    "荷兰角": "dutch_angle",
    "斜拍": "dutch_angle",
    "dutch_angle": "dutch_angle",
    "dutch angle": "dutch_angle",
    "dutch": "dutch_angle",
}

ANGLE_SPECS = {
    "eye_level": {"pitch_deg": 0.0, "roll_deg": 0.0, "az_offset": 0.0},
    "low_angle": {"pitch_deg": -24.0, "roll_deg": 0.0, "az_offset": -4.0},
    "high_angle": {"pitch_deg": 28.0, "roll_deg": 0.0, "az_offset": 5.0},
    "birds_eye": {"pitch_deg": 66.0, "roll_deg": 0.0, "az_offset": 0.0},
    "dutch_angle": {"pitch_deg": -4.0, "roll_deg": -17.0, "az_offset": -6.0},
}


def normalize_angle(raw):
    s = str(raw or "").strip().lower()
    if s in ANGLE_ALIASES:
        return ANGLE_ALIASES[s]
    if "仰" in s or "low" in s:
        return "low_angle"
    if "鸟" in s or "bird" in s or "top" in s:
        return "birds_eye"
    if "俯" in s or "high" in s:
        return "high_angle"
    if "荷兰" in s or "斜" in s or "dutch" in s or "tilt" in s:
        return "dutch_angle"
    return "eye_level"


def parse_focal_mm(raw):
    import re

    m = re.search(r"(\d+(?:\.\d+)?)", str(raw or ""))
    val = float(m.group(1)) if m else 50.0
    return max(12.0, min(200.0, val))


def resolve_lighting_spec(raw):
    s = str(raw or "").strip()
    sl = s.lower()

    if "黄金" in s or "逆光" in s or "golden" in sl:
        return {
            "bg": (0.14, 0.105, 0.08),
            "cyc": (0.34, 0.28, 0.23),
            "key_color": (1.0, 0.78, 0.52),
            "key_power": 560.0,
            "key_pos": (-2.4, 2.2, 1.9),
            "key_size": 1.6,
            "fill_color": (0.68, 0.76, 0.92),
            "fill_power": 115.0,
            "fill_pos": (3.0, -2.5, 2.0),
            "rim_color": (1.0, 0.62, 0.26),
            "rim_power": 420.0,
            "rim_pos": (0.8, 2.6, 2.4),
            "world": (0.045, 0.036, 0.03),
            "exposure": -0.15,
        }
    if "霓虹" in s or "冷暖" in s or "neon" in sl:
        return {
            "bg": (0.025, 0.028, 0.045),
            "cyc": (0.12, 0.13, 0.17),
            "key_color": (1.0, 0.36, 0.56),
            "key_power": 460.0,
            "key_pos": (-2.8, -1.5, 2.1),
            "key_size": 1.4,
            "fill_color": (0.20, 0.74, 1.0),
            "fill_power": 300.0,
            "fill_pos": (2.9, -1.0, 1.9),
            "rim_color": (0.18, 0.92, 0.96),
            "rim_power": 380.0,
            "rim_pos": (1.6, 2.5, 2.7),
            "world": (0.015, 0.018, 0.03),
            "exposure": 0.05,
        }
    if "伦勃朗" in s or "低照" in s or "rembrandt" in sl:
        return {
            "bg": (0.022, 0.024, 0.028),
            "cyc": (0.095, 0.10, 0.115),
            "key_color": (1.0, 0.87, 0.72),
            "key_power": 460.0,
            "key_pos": (-2.5, -1.9, 2.55),
            "key_size": 1.1,
            "fill_color": (0.48, 0.56, 0.70),
            "fill_power": 45.0,
            "fill_pos": (3.2, -2.0, 1.7),
            "rim_color": (0.58, 0.74, 0.96),
            "rim_power": 240.0,
            "rim_pos": (1.9, 2.4, 2.6),
            "world": (0.01, 0.012, 0.016),
            "exposure": -0.05,
        }
    if "阴雨" in s or "冷调" in s or "overcast" in sl:
        return {
            "bg": (0.14, 0.165, 0.20),
            "cyc": (0.38, 0.42, 0.47),
            "key_color": (0.78, 0.87, 0.98),
            "key_power": 290.0,
            "key_pos": (-1.2, -2.6, 3.6),
            "key_size": 3.8,
            "fill_color": (0.72, 0.81, 0.92),
            "fill_power": 180.0,
            "fill_pos": (2.8, -2.2, 2.8),
            "rim_color": (0.76, 0.88, 1.0),
            "rim_power": 190.0,
            "rim_pos": (0.0, 2.6, 3.0),
            "world": (0.08, 0.095, 0.12),
            "exposure": -0.25,
        }
    if "顶光" in s or "戏剧" in s or "top" in sl:
        return {
            "bg": (0.018, 0.02, 0.024),
            "cyc": (0.08, 0.085, 0.095),
            "key_color": (1.0, 0.95, 0.88),
            "key_power": 520.0,
            "key_pos": (0.2, -0.35, 3.65),
            "key_size": 0.9,
            "fill_color": (0.45, 0.50, 0.58),
            "fill_power": 30.0,
            "fill_pos": (2.8, -2.6, 1.4),
            "rim_color": (0.68, 0.78, 0.92),
            "rim_power": 190.0,
            "rim_pos": (-1.6, 2.5, 2.3),
            "world": (0.008, 0.01, 0.014),
            "exposure": -0.1,
        }
    if "影棚" in s or "柔和" in s or "soft" in sl or "studio" in sl:
        return {
            "bg": (0.24, 0.245, 0.255),
            "cyc": (0.58, 0.58, 0.57),
            "key_color": (1.0, 0.98, 0.95),
            "key_power": 340.0,
            "key_pos": (-2.4, -2.4, 2.5),
            "key_size": 2.4,
            "fill_color": (0.90, 0.94, 1.0),
            "fill_power": 210.0,
            "fill_pos": (2.8, -2.3, 2.2),
            "rim_color": (0.94, 0.97, 1.0),
            "rim_power": 220.0,
            "rim_pos": (1.2, 2.7, 2.9),
            "world": (0.11, 0.115, 0.12),
            "exposure": -0.3,
        }

    # Custom lighting strings (e.g. "石墨黑底、冷白…")
    if "黑底" in s or "石墨" in s or "暗" in s or "夜" in s or "深" in s:
        is_cool = "冷" in s or "蓝" in s or "青" in s or "白" in s
        is_warm = "暖" in s or "金" in s or "橙" in s or "琥珀" in s
        key_c = (0.92, 0.96, 1.0) if (is_cool and not is_warm) else ((1.0, 0.85, 0.66) if is_warm else (0.96, 0.96, 0.98))
        return {
            "bg": (0.024, 0.027, 0.032),
            "cyc": (0.095, 0.102, 0.115),
            "key_color": key_c,
            "key_power": 430.0,
            "key_pos": (-2.6, -2.1, 2.5),
            "key_size": 1.6,
            "fill_color": (0.52, 0.62, 0.78) if is_cool else (0.62, 0.64, 0.68),
            "fill_power": 75.0,
            "fill_pos": (3.0, -2.0, 1.9),
            "rim_color": (0.76, 0.88, 1.0),
            "rim_power": 300.0,
            "rim_pos": (1.5, 2.5, 2.7),
            "world": (0.015, 0.018, 0.022),
            "exposure": -0.05,
        }

    # Default: 自然柔和日光
    return {
        "bg": (0.18, 0.185, 0.195),
        "cyc": (0.46, 0.455, 0.44),
        "key_color": (1.0, 0.95, 0.88),
        "key_power": 390.0,
        "key_pos": (-2.6, -2.2, 2.7),
        "key_size": 2.2,
        "fill_color": (0.82, 0.89, 1.0),
        "fill_power": 155.0,
        "fill_pos": (3.0, -2.2, 2.2),
        "rim_color": (0.96, 0.93, 0.88),
        "rim_power": 230.0,
        "rim_pos": (1.4, 2.6, 2.8),
        "world": (0.085, 0.09, 0.098),
        "exposure": -0.25,
    }


def compute_camera_transform(shot_size, camera_angle, focal_mm, aspect=16.0 / 9.0):
    shot = SHOT_SPECS.get(str(shot_size or "fs").lower(), SHOT_SPECS["fs"])
    ang_key = normalize_angle(camera_angle)
    ang = ANGLE_SPECS.get(ang_key, ANGLE_SPECS["eye_level"])
    f_mm = parse_focal_mm(focal_mm)

    # Full-frame 36mm horizontal sensor => effective vertical sensor height for aspect
    sensor_w = 36.0
    eff_sensor_h = sensor_w / max(0.5, float(aspect))
    v_fov = 2.0 * math.atan(eff_sensor_h / (2.0 * f_mm))

    if str(shot_size or "").lower() == "pov":
        pos = Vector((0.0, -0.22, 1.60))
        pitch_rad = math.radians(ang["pitch_deg"] * 0.45)
        target = Vector((0.0, -3.5, 1.50 - math.tan(pitch_rad) * 3.2))
        return pos, target, f_mm, ang["roll_deg"], 3.28

    frame_h = shot["frame_h"]
    raw_dist = (frame_h / 2.0) / max(0.05, math.tan(v_fov / 2.0))
    dist = max(0.55, min(11.5, raw_dist))

    az_rad = math.radians(shot["az_deg"] + ang["az_offset"])
    pitch_rad = math.radians(ang["pitch_deg"])

    target = Vector((0.0, 0.0, shot["aim_z"]))
    # Camera sits primarily on -Y looking toward +Y
    horiz = math.cos(pitch_rad) * dist
    cam_x = math.sin(az_rad) * horiz
    cam_y = -math.cos(az_rad) * horiz
    cam_z = target.z + math.sin(pitch_rad) * dist
    # Prevent clipping under floor
    if cam_z < 0.14:
        cam_z = 0.14

    pos = Vector((cam_x, cam_y, cam_z))
    return pos, target, f_mm, ang["roll_deg"], dist


# ---------------------------------------------------------------------------
# Procedural Seamless Beechwood Grain Texture (Pure Python -> Packed Image)
# ---------------------------------------------------------------------------

def _hash2(x, y):
    n = math.sin(x * 127.1 + y * 311.7) * 43758.5453123
    return n - math.floor(n)


def _vnoise(x, y):
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = x - ix, y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    a = _hash2(ix, iy)
    b = _hash2(ix + 1, iy)
    c = _hash2(ix, iy + 1)
    d = _hash2(ix + 1, iy + 1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def create_wood_textures(size=512):
    tmp_dir = tempfile.mkdtemp(prefix="mtnode_camstudio_")
    col_path = os.path.join(tmp_dir, "beechwood_albedo.png")
    rgh_path = os.path.join(tmp_dir, "beechwood_roughness.png")

    col_img = bpy.data.images.new("BeechwoodAlbedo", width=size, height=size, alpha=False)
    rgh_img = bpy.data.images.new("BeechwoodRoughness", width=size, height=size, alpha=False)
    col_img.colorspace_settings.name = "sRGB"
    rgh_img.colorspace_settings.name = "Non-Color"

    c_pixels = [0.0] * (size * size * 4)
    r_pixels = [0.0] * (size * size * 4)

    # Fine-grained European satin beechwood — subtle, silky, warm honey tone
    dark_r, dark_g, dark_b = 0.64, 0.48, 0.32
    mid_r, mid_g, mid_b = 0.74, 0.58, 0.41
    lite_r, lite_g, lite_b = 0.81, 0.66, 0.49

    for y in range(size):
        vy = y / float(size)
        a_v = vy * math.tau
        for x in range(size):
            ux = x / float(size)
            a_u = ux * math.tau
            # Strictly periodic seamless warp in BOTH U and V (zero tile seams!)
            warp = (
                math.sin(a_v * 1.0 + math.sin(a_u * 2.0) * 0.35) * 0.055
                + math.sin(a_v * 2.0 - math.cos(a_u * 1.0) * 0.5) * 0.025
                + math.cos(a_u * 3.0 + a_v * 1.0) * 0.018
            )
            ring = 0.5 + 0.5 * math.sin((ux * 6.0 + warp * 2.6) * math.tau)
            ring2 = 0.5 + 0.5 * math.sin((ux * 14.0 + warp * 5.2 + 0.4) * math.tau)
            pore = 0.5 + 0.5 * math.sin(a_u * 48.0 + math.sin(a_v * 12.0) * 0.8)
            pore_v = 0.5 + 0.5 * math.sin(a_v * 34.0 + a_u * 5.0)
            fleck = max(0.0, (pore * pore_v) - 0.78) * 1.6

            t = max(0.0, min(1.0, ring * 0.52 + ring2 * 0.24 + (1.0 - pore) * 0.14 + 0.08))
            if t < 0.5:
                k = t * 2.0
                r = dark_r + (mid_r - dark_r) * k
                g = dark_g + (mid_g - dark_g) * k
                b = dark_b + (mid_b - dark_b) * k
            else:
                k = (t - 0.5) * 2.0
                r = mid_r + (lite_r - mid_r) * k
                g = mid_g + (lite_g - mid_g) * k
                b = mid_b + (lite_b - mid_b) * k

            darken = 1.0 - min(0.07, fleck * 0.06)
            idx = (y * size + x) * 4
            c_pixels[idx] = r * darken
            c_pixels[idx + 1] = g * darken
            c_pixels[idx + 2] = b * darken
            c_pixels[idx + 3] = 1.0

            rough = 0.36 + (1.0 - ring) * 0.10 + (1.0 - pore) * 0.05
            r_pixels[idx] = rough
            r_pixels[idx + 1] = rough
            r_pixels[idx + 2] = rough
            r_pixels[idx + 3] = 1.0

    col_img.pixels.foreach_set(c_pixels)
    rgh_img.pixels.foreach_set(r_pixels)

    col_img.filepath_raw = col_path
    col_img.file_format = "PNG"
    col_img.save()

    rgh_img.filepath_raw = rgh_path
    rgh_img.file_format = "PNG"
    rgh_img.save()

    col_img.pack()
    rgh_img.pack()
    return col_img, rgh_img


# ---------------------------------------------------------------------------
# Material Helpers
# ---------------------------------------------------------------------------

def make_wood_material(name, albedo_img, rough_img):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.42
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.48
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.22
        bsdf.inputs["Coat Roughness"].default_value = 0.24

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = albedo_img

    tex_rgh = nt.nodes.new("ShaderNodeTexImage")
    tex_rgh.image = rough_img

    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_pbr_material(name, color, metallic=0.0, roughness=0.5, spec=0.45):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec
    return mat


# ---------------------------------------------------------------------------
# Geometry Helpers (clean smooth shading + automatic cylindrical UVs)
# ---------------------------------------------------------------------------

def set_smooth(obj):
    if obj.type != "MESH" or not obj.data:
        return
    mesh = obj.data
    polys = mesh.polygons
    if len(polys) > 0:
        polys.foreach_set("use_smooth", [True] * len(polys))
    mesh.update()


def apply_box_uv(obj, scale=1.4):
    """Smooth continuous planar/diagonal UV projection so wood grain flows
    uninterrupted across every curved torso, head, and limb with zero seams."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            # Continuous wrap-free coordinate combining X and subtle Y shift
            u = (v.x * 1.15 + v.y * 0.32) * scale + 0.5
            w = v.z * scale * 0.85 + 0.5
            uv_layer[loop_idx].uv = (u, w)


def add_lofted_form(name, rings_spec, mat, segments=36):
    """Builds a smooth, continuous organic lathe/loft mesh from a list of
    (z, rx, ry, y_offset) cross-section rings with closed rounded caps."""
    verts = []
    faces = []
    # Bottom pole
    z0, _, _, y0 = rings_spec[0]
    verts.append((0.0, y0, z0))
    for z, rx, ry, y_off in rings_spec[1:-1]:
        for i in range(segments):
            ang = (i / float(segments)) * math.tau
            verts.append((math.cos(ang) * rx, y_off + math.sin(ang) * ry, z))
    # Top pole
    zt, _, _, yt = rings_spec[-1]
    verts.append((0.0, yt, zt))
    top_idx = len(verts) - 1
    n_rings = len(rings_spec) - 2

    # Bottom cap fan
    for i in range(segments):
        nxt = (i + 1) % segments
        faces.append((0, 1 + nxt, 1 + i))
    # Quad rings
    for r in range(n_rings - 1):
        b1 = 1 + r * segments
        b2 = 1 + (r + 1) * segments
        for i in range(segments):
            nxt = (i + 1) % segments
            faces.append((b1 + i, b1 + nxt, b2 + nxt, b2 + i))
    # Top cap fan
    last = 1 + (n_rings - 1) * segments
    for i in range(segments):
        nxt = (i + 1) % segments
        faces.append((top_idx, last + i, last + nxt))

    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    set_smooth(obj)
    apply_box_uv(obj, scale=1.6)
    obj.data.materials.append(mat)
    return obj


def add_tapered_limb(name, p1, p2, r1, r2, mat, segments=28, scale_x=1.0, scale_y=1.0, cap_round=True):
    v1 = Vector(p1)
    v2 = Vector(p2)
    diff = v2 - v1
    length = diff.length
    if length < 1e-4:
        return None
    mid = (v1 + v2) * 0.5

    bpy.ops.mesh.primitive_cone_add(
        vertices=segments,
        radius1=r1,
        radius2=r2,
        depth=length,
        end_fill_type="NGON",
        location=(0, 0, 0),
    )
    obj = bpy.context.active_object
    obj.name = name

    # Add gentle anatomical bulge by adding subdivisions & mild curve via vertex edit
    mesh = obj.data
    # Scale cross-section before rotating
    for v in mesh.vertices:
        v.co.x *= scale_x
        v.co.y *= scale_y

    if cap_round:
        bev = obj.modifiers.new("Bevel", "BEVEL")
        bev.width = min(r1, r2) * 0.24
        bev.segments = 3
        bev.limit_method = "ANGLE"
        bev.angle_limit = math.radians(40)
        bpy.ops.object.modifier_apply(modifier="Bevel")

    rot_quat = diff.normalized().to_track_quat("Z", "Y")
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = rot_quat
    obj.location = mid
    set_smooth(obj)
    apply_box_uv(obj, scale=2.6)
    obj.data.materials.append(mat)
    return obj


def add_sphere(name, center, radius, mat, sx=1.0, sy=1.0, sz=1.0, rot_deg=(0, 0, 0), segs=28, rings=18):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=radius, location=center)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (sx, sy, sz)
    obj.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    set_smooth(obj)
    apply_box_uv(obj, scale=2.8)
    obj.data.materials.append(mat)
    return obj


def add_rounded_box(name, center, size, mat, rot_deg=(0, 0, 0), bevel_w=0.014, segs=3):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=center)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    obj.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bev = obj.modifiers.new("Bevel", "BEVEL")
    bev.width = bevel_w
    bev.segments = segs
    bpy.ops.object.modifier_apply(modifier="Bevel")
    set_smooth(obj)
    apply_box_uv(obj, scale=2.4)
    obj.data.materials.append(mat)
    return obj


def create_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def move_to_collection(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


# ---------------------------------------------------------------------------
# Build 1:1 Life-Size Articulated Wooden Mannequin (1.75m, facing -Y)
# ---------------------------------------------------------------------------

def build_mannequin(wood_mat, dark_wood_mat, brass_mat, col):
    parts = []
    # Root empty for clean grouping in GLB
    root = bpy.data.objects.new("Wooden_Mannequin_175cm", None)
    col.objects.link(root)

    def reg(o):
        if o is None:
            return
        move_to_collection(o, col)
        o.parent = root
        parts.append(o)

    # Slight relaxed heroic stance: front faces -Y, slight 6° turn toward camera-left
    yaw = math.radians(-8.0)

    def pt(x, y, z):
        rx = x * math.cos(yaw) - y * math.sin(yaw)
        ry = x * math.sin(yaw) + y * math.cos(yaw)
        return (rx, ry, z)

    # --- Feet (flat on Z = 0) ---
    # Left foot slightly forward (-Y), right foot slightly back (+Y)
    l_ankle = pt(0.095, -0.025, 0.088)
    r_ankle = pt(-0.095, 0.032, 0.088)

    l_foot = add_rounded_box("Foot_L", pt(0.102, -0.082, 0.030), (0.088, 0.235, 0.060), wood_mat, rot_deg=(0, 0, -14), bevel_w=0.019)
    r_foot = add_rounded_box("Foot_R", pt(-0.104, -0.022, 0.030), (0.088, 0.235, 0.060), wood_mat, rot_deg=(0, 0, 2), bevel_w=0.019)
    reg(l_foot)
    reg(r_foot)

    # --- Legs ---
    l_knee = pt(0.096, -0.020, 0.495)
    r_knee = pt(-0.092, 0.018, 0.495)
    l_hip = pt(0.092, -0.005, 0.905)
    r_hip = pt(-0.092, 0.005, 0.905)

    for tag, ank, kne, hip in [("L", l_ankle, l_knee, l_hip), ("R", r_ankle, r_knee, r_hip)]:
        reg(add_sphere(f"Joint_Ankle_{tag}", ank, 0.031, brass_mat))
        reg(add_tapered_limb(f"Shin_{tag}", ank, kne, 0.036, 0.056, wood_mat, scale_x=0.92, scale_y=1.08))
        reg(add_sphere(f"Joint_Knee_{tag}", kne, 0.044, brass_mat))
        reg(add_tapered_limb(f"Thigh_{tag}", kne, hip, 0.058, 0.082, wood_mat, scale_x=0.96, scale_y=1.06))
        reg(add_sphere(f"Joint_Hip_{tag}", hip, 0.055, brass_mat))

    # --- Pelvis (smooth organic sculptural artist mannequin block) ---
    pelvis = add_lofted_form(
        "Pelvis",
        [
            (0.862, 0.0, 0.0, 0.0),
            (0.875, 0.095, 0.070, 0.002),
            (0.915, 0.144, 0.096, 0.005),
            (0.968, 0.150, 0.102, 0.006),
            (1.015, 0.138, 0.092, 0.003),
            (1.032, 0.105, 0.074, 0.0),
            (1.038, 0.0, 0.0, 0.0),
        ],
        wood_mat,
        segments=40,
    )
    pelvis.rotation_euler = Euler((0, 0, yaw), "XYZ")
    reg(pelvis)

    # Articulated dark-walnut waist ball joint
    reg(add_sphere("Joint_Waist", pt(0, 0.0, 1.070), 0.074, dark_wood_mat, sx=1.18, sy=0.88, sz=0.78))

    # --- Ribcage / Upper Torso (classic sloped shoulders, ZERO robot flat top!) ---
    torso = add_lofted_form(
        "Torso_Sculpted",
        [
            (1.092, 0.0, 0.0, 0.0),
            (1.104, 0.095, 0.072, 0.0),
            (1.155, 0.126, 0.092, -0.004),
            (1.225, 0.148, 0.104, -0.008),
            (1.298, 0.172, 0.114, -0.012),
            (1.362, 0.184, 0.108, -0.010),
            (1.404, 0.162, 0.092, -0.006),
            (1.430, 0.112, 0.074, -0.002),
            (1.444, 0.068, 0.056, 0.0),
            (1.450, 0.0, 0.0, 0.0),
        ],
        wood_mat,
        segments=44,
    )
    torso.rotation_euler = Euler((0, 0, yaw), "XYZ")
    reg(torso)

    # Subtle artist sternum centerline & chest cross-line (classic lay-figure marks)
    reg(add_rounded_box("Torso_Centerline", pt(0, -0.124, 1.298), (0.0045, 0.010, 0.215), dark_wood_mat, rot_deg=(-4, 0, -8), bevel_w=0.0015, segs=1))
    reg(add_rounded_box("Torso_Chest_Line", pt(0, -0.126, 1.305), (0.205, 0.010, 0.0045), dark_wood_mat, rot_deg=(0, 0, -8), bevel_w=0.0015, segs=1))

    # --- Neck & Classic Sculpted Egg Head (top = 1.75m exact!) ---
    neck_base = pt(0, 0.0, 1.446)
    neck_top = pt(0, -0.008, 1.518)
    reg(add_sphere("Joint_Neck_Base", neck_base, 0.044, brass_mat))
    reg(add_tapered_limb("Neck", neck_base, neck_top, 0.046, 0.042, wood_mat, scale_x=0.96, scale_y=1.02))
    reg(add_sphere("Joint_Neck_Top", neck_top, 0.032, brass_mat))

    # Sculpted smooth Loomis-style artist head (tapered chin, smooth cranium — NO bulky jaw cube!)
    head = add_lofted_form(
        "Head_Sculpted",
        [
            (1.516, 0.0, 0.0, -0.022),
            (1.524, 0.030, 0.044, -0.026),
            (1.545, 0.052, 0.068, -0.024),
            (1.578, 0.068, 0.084, -0.018),
            (1.618, 0.078, 0.095, -0.012),
            (1.658, 0.082, 0.098, -0.008),
            (1.698, 0.076, 0.091, -0.006),
            (1.728, 0.058, 0.069, -0.006),
            (1.745, 0.032, 0.038, -0.006),
            (1.752, 0.0, 0.0, -0.006),
        ],
        wood_mat,
        segments=40,
    )
    head.rotation_euler = Euler((0.0, 0.0, yaw), "XYZ")
    reg(head)

    # Refined minimalist face orientation landmarks seated cleanly on head front surface
    # Head loft frontmost surface at Z=1.638 is y ≈ -0.107, nose projects softly outward
    reg(add_rounded_box("Head_Nose_Bridge", pt(0.0, -0.112, 1.618), (0.011, 0.024, 0.046), wood_mat, rot_deg=(-12, 0, -8), bevel_w=0.005, segs=3))
    reg(add_rounded_box("Head_Eye_Line", pt(0.0, -0.107, 1.640), (0.112, 0.014, 0.0038), dark_wood_mat, rot_deg=(0, 0, -8), bevel_w=0.001, segs=1))
    reg(add_rounded_box("Head_Center_Line", pt(0.0, -0.109, 1.632), (0.0038, 0.014, 0.132), dark_wood_mat, rot_deg=(-4, 0, -8), bevel_w=0.001, segs=1))
    reg(add_sphere("Ear_L", pt(0.080, -0.010, 1.628), 0.022, dark_wood_mat, sx=0.34, sy=0.65, sz=1.02))
    reg(add_sphere("Ear_R", pt(-0.080, -0.010, 1.628), 0.022, dark_wood_mat, sx=0.34, sy=0.65, sz=1.02))

    # --- Arms (natural relaxed hang, slight bend at elbows) ---
    l_sh = pt(0.205, 0.002, 1.372)
    l_el = pt(0.246, 0.022, 1.105)
    l_wr = pt(0.262, -0.052, 0.855)
    l_hd = pt(0.266, -0.078, 0.768)

    r_sh = pt(-0.205, -0.002, 1.372)
    r_el = pt(-0.244, 0.030, 1.110)
    r_wr = pt(-0.264, -0.036, 0.862)
    r_hd = pt(-0.270, -0.060, 0.774)

    for tag, sh, el, wr, hd, sign in [
        ("L", l_sh, l_el, l_wr, l_hd, 1.0),
        ("R", r_sh, r_el, r_wr, r_hd, -1.0),
    ]:
        reg(add_sphere(f"Joint_Shoulder_{tag}", sh, 0.050, brass_mat))
        reg(add_tapered_limb(f"UpperArm_{tag}", sh, el, 0.044, 0.037, wood_mat, scale_x=0.95, scale_y=1.04))
        reg(add_sphere(f"Joint_Elbow_{tag}", el, 0.034, brass_mat))
        reg(add_tapered_limb(f"Forearm_{tag}", el, wr, 0.037, 0.027, wood_mat, scale_x=0.94, scale_y=1.06))
        reg(add_sphere(f"Joint_Wrist_{tag}", wr, 0.022, brass_mat))
        palm = add_rounded_box(f"Hand_{tag}", hd, (0.032, 0.072, 0.128), wood_mat, rot_deg=(12, sign * -6, -8), bevel_w=0.012, segs=3)
        reg(palm)
        # Subtle brass pin bolts visible on joints
        reg(add_sphere(f"Joint_Pin_Elbow_{tag}", (el[0] + sign * 0.032, el[1], el[2]), 0.010, dark_wood_mat, segs=12, rings=8))

    return root


# ---------------------------------------------------------------------------
# Build Over-the-Shoulder Foreground Proxy (hidden except shotSize == 'ots')
# ---------------------------------------------------------------------------

def build_ots_proxy(dark_proxy_mat, col):
    root = bpy.data.objects.new("OTS_Shoulder_Proxy", None)
    col.objects.link(root)

    def reg(o):
        move_to_collection(o, col)
        o.parent = root
        return o

    # Placed in left foreground along camera sightline for authentic OTS framing
    reg(add_sphere("OTS_Head", (-0.34, -0.78, 1.56), 0.105, dark_proxy_mat, sx=0.82, sy=0.94, sz=1.06))
    reg(add_tapered_limb("OTS_Neck", (-0.34, -0.78, 1.40), (-0.34, -0.78, 1.49), 0.052, 0.046, dark_proxy_mat))
    reg(add_tapered_limb("OTS_Torso", (-0.38, -0.82, 1.05), (-0.38, -0.82, 1.42), 0.145, 0.165, dark_proxy_mat, scale_x=1.28, scale_y=0.78))
    return root


# ---------------------------------------------------------------------------
# Build Minimalist Photography Studio Cyclorama + Depth Reference Props
# ---------------------------------------------------------------------------

def build_cyclorama(cyc_mat, floor_mark_mat, prop_mat, stand_mat, diffuser_mat, col):
    # Seamless curved cove running from Y = -9.0 (front floor) to Y = +4.6 (curved back wall) up to Z = 8.5
    profile = []
    # Front floor
    profile.append((-9.0, 0.0))
    profile.append((2.4, 0.0))
    # Smooth quarter-circle cove radius = 2.4m centered at (Y=2.4, Z=2.4)
    radius = 2.4
    steps = 28
    for i in range(1, steps + 1):
        theta = (math.pi * 0.5) * (i / float(steps))
        y = 2.4 + math.sin(theta) * radius
        z = radius - math.cos(theta) * radius
        profile.append((y, z))
    # Upper back wall
    profile.append((2.4 + radius, 8.8))

    half_w = 10.0
    verts = []
    faces = []
    for i, (y, z) in enumerate(profile):
        verts.append((-half_w, y, z))
        verts.append((half_w, y, z))
        if i > 0:
            a = (i - 1) * 2
            b = a + 1
            c = i * 2 + 1
            d = i * 2
            faces.append((a, b, c, d))

    mesh = bpy.data.meshes.new("Studio_Cyclorama_Mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    cyc = bpy.data.objects.new("Studio_Cyclorama", mesh)
    col.objects.link(cyc)
    set_smooth(cyc)
    apply_box_uv(cyc, scale=0.25)
    cyc.data.materials.append(cyc_mat)

    # Architectural floor calibration rings (1.0m, 2.0m, 3.2m) — super subtle
    for idx, r in enumerate([0.65, 1.35, 2.20]):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=r,
            minor_radius=0.0045 if idx == 0 else 0.0035,
            major_segments=96,
            minor_segments=8,
            location=(0.0, 0.0, 0.0012),
        )
        ring = bpy.context.active_object
        ring.name = f"Floor_Ring_{idx + 1}"
        ring.scale = (1.0, 1.0, 0.28)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        set_smooth(ring)
        ring.data.materials.append(floor_mark_mat)
        move_to_collection(ring, col)

    # Subtle floor center crosshairs
    for name, sx, sy in [("Floor_Cross_X", 1.8, 0.006), ("Floor_Cross_Y", 0.006, 1.8)]:
        bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, 0.0018))
        pl = bpy.context.active_object
        pl.name = name
        pl.scale = (sx, sy, 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        pl.data.materials.append(floor_mark_mat)
        move_to_collection(pl, col)

    # Minimalist depth-reference studio plinths & softbox stands on far left/right
    # These reveal REAL focal-length perspective distortion & background compression!
    for tag, px, py, h, r in [
        ("Plinth_Back_L", -2.15, 2.25, 0.96, 0.21),
        ("Plinth_Back_R", 2.15, 2.40, 1.38, 0.19),
        ("Plinth_Far_L", -3.75, 1.75, 1.95, 0.16),
    ]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=r, depth=h, location=(px, py, h * 0.5))
        c = bpy.context.active_object
        c.name = tag
        bev = c.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.012
        bev.segments = 2
        bpy.ops.object.modifier_apply(modifier="Bevel")
        set_smooth(c)
        c.data.materials.append(prop_mat)
        move_to_collection(c, col)

    # Studio softbox light stand pushed nicely to frame side for clean breathing room
    stand_x, stand_y = 3.05, 1.55
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.014, depth=2.35, location=(stand_x, stand_y, 1.175))
    pole = bpy.context.active_object
    pole.name = "Studio_Stand_Pole_R"
    pole.data.materials.append(stand_mat)
    move_to_collection(pole, col)

    box = add_rounded_box("Studio_Softbox_Body_R", (stand_x - 0.05, stand_y - 0.06, 2.15), (0.58, 0.16, 0.88), stand_mat, rot_deg=(12, 0, -48), bevel_w=0.012, segs=2)
    move_to_collection(box, col)
    diff = add_rounded_box("Studio_Softbox_Face_R", (stand_x - 0.11, stand_y - 0.12, 2.13), (0.52, 0.02, 0.82), diffuser_mat, rot_deg=(12, 0, -48), bevel_w=0.005, segs=1)
    move_to_collection(diff, col)

    # Foreground markers far down -Y so POV shot looks at clean studio architecture too
    for tag, px, py, h, r in [
        ("POV_Marker_L", -1.45, -3.20, 1.25, 0.18),
        ("POV_Marker_R", 1.50, -3.85, 0.92, 0.24),
    ]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=r, depth=h, location=(px, py, h * 0.5))
        c = bpy.context.active_object
        c.name = tag
        set_smooth(c)
        c.data.materials.append(prop_mat)
        move_to_collection(c, col)


# ---------------------------------------------------------------------------
# Lights & Camera
# ---------------------------------------------------------------------------

def aim_object_at(obj, target, roll_deg=0.0):
    direction = Vector(target) - obj.location
    rot_quat = direction.to_track_quat("-Z", "Y")
    obj.rotation_mode = "XYZ"
    eul = rot_quat.to_euler("XYZ")
    if abs(roll_deg) > 1e-4:
        roll_mat = Matrix.Rotation(math.radians(roll_deg), 4, direction.normalized())
        mat = roll_mat @ rot_quat.to_matrix().to_4x4()
        eul = mat.to_euler("XYZ")
    obj.rotation_euler = eul


def add_area_light(name, pos, target, color, power, size, col, shape="RECTANGLE", size_y=None):
    data = bpy.data.lights.new(name=name, type="AREA")
    data.color = color
    data.energy = power
    data.shape = shape
    data.size = size
    if shape == "RECTANGLE":
        data.size_y = size_y if size_y is not None else size * 1.25
    obj = bpy.data.objects.new(name, data)
    obj.location = Vector(pos)
    aim_object_at(obj, Vector(target))
    col.objects.link(obj)
    return obj


def setup_lighting_rig(spec, cyc_mat, col):
    # Clear old lights
    for obj in list(bpy.data.objects):
        if obj.type == "LIGHT":
            bpy.data.objects.remove(obj, do_unlink=True)

    # Update cyclorama color
    bsdf = cyc_mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (spec["cyc"][0], spec["cyc"][1], spec["cyc"][2], 1.0)

    # World background
    world = bpy.context.scene.world
    if not world:
        world = bpy.data.worlds.new("StudioWorld")
        bpy.context.scene.world = world
    if not world.node_tree:
        world.use_nodes = True
    bg_node = world.node_tree.nodes.get("Background")
    if bg_node:
        bg_node.inputs["Color"].default_value = (spec["world"][0], spec["world"][1], spec["world"][2], 1.0)
        bg_node.inputs["Strength"].default_value = 1.0

    # Key softbox light
    add_area_light(
        "Light_Key",
        spec["key_pos"],
        (0.0, 0.0, 1.28),
        spec["key_color"],
        spec["key_power"],
        spec["key_size"],
        col,
        size_y=spec["key_size"] * 1.35,
    )
    # Natural softer fill for grounded studio shadow contrast
    add_area_light(
        "Light_Fill",
        spec["fill_pos"],
        (0.0, 0.0, 1.15),
        spec["fill_color"],
        spec["fill_power"] * 0.78,
        2.6,
        col,
        size_y=2.2,
    )
    # Rim / hair backlight to carve silhouette sharply against studio cove
    add_area_light(
        "Light_Rim",
        spec["rim_pos"],
        (0.0, 0.0, 1.32),
        spec["rim_color"],
        spec["rim_power"],
        1.1,
        col,
        size_y=1.8,
    )
    # Gentle overhead cove wash (kept subtle so key shadow grounds mannequin)
    add_area_light(
        "Light_Cove_Wash",
        (0.0, 1.1, 4.4),
        (0.0, 2.8, 1.8),
        spec["fill_color"],
        max(30.0, spec["fill_power"] * 0.35),
        3.2,
        col,
        size_y=2.0,
    )


def configure_render_engine(scene, width=960, height=540, samples=28, exposure=-0.2):
    enum_ids = [item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    chosen = None
    for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        if candidate in enum_ids:
            chosen = candidate
            break
    if chosen is None:
        chosen = enum_ids[0]
    scene.render.engine = chosen

    if chosen in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        ee = scene.eevee
        for attr, val in [
            ("taa_render_samples", samples),
            ("use_raytracing", True),
            ("use_shadows", True),
            ("use_gtao", True),
            ("shadow_ray_count", 2),
            ("shadow_step_count", 8),
        ]:
            if hasattr(ee, attr):
                try:
                    setattr(ee, attr, val)
                except Exception:
                    pass
    elif chosen == "CYCLES":
        scene.cycles.device = "CPU"
        scene.cycles.samples = max(16, samples)
        scene.cycles.use_denoising = True

    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 90

    # Modern AgX filmic color management for gorgeous studio roll-off
    vm = scene.view_settings
    for vt in ("AgX", "Filmic", "Standard"):
        try:
            vm.view_transform = vt
            break
        except Exception:
            pass
    for look in ("AgX - Medium High Contrast", "AgX - Base Contrast", "Medium High Contrast", "None"):
        try:
            vm.look = look
            break
        except Exception:
            pass
    vm.exposure = exposure


def ensure_camera(col):
    cam_data = bpy.data.cameras.new("Studio_Camera")
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.05
    cam_data.clip_end = 100.0
    cam_obj = bpy.data.objects.new("Studio_Camera", cam_data)
    col.objects.link(cam_obj)
    bpy.context.scene.camera = cam_obj
    return cam_obj


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_ots_visibility(ots_root, visible):
    if not ots_root:
        return
    ots_root.hide_render = not visible
    ots_root.hide_viewport = not visible
    for child in ots_root.children_recursive:
        child.hide_render = not visible
        child.hide_viewport = not visible


def apply_shot_and_render(scene, cam_obj, ots_root, cyc_mat, lights_col, params, out_path, width=960, height=540, samples=28):
    shot_size = str(params.get("shotSize") or "fs").lower()
    angle = params.get("cameraAngle") or "平视"
    focal_mm = parse_focal_mm(params.get("focalLength") or "35mm")
    lighting = params.get("lighting") or "自然柔和日光"

    lt_spec = resolve_lighting_spec(lighting)
    setup_lighting_rig(lt_spec, cyc_mat, lights_col)
    configure_render_engine(scene, width=width, height=height, samples=samples, exposure=lt_spec["exposure"])

    set_ots_visibility(ots_root, shot_size == "ots")

    aspect = float(width) / max(1.0, float(height))
    pos, target, f_mm, roll_deg, dist = compute_camera_transform(shot_size, angle, focal_mm, aspect=aspect)
    cam_obj.location = pos
    cam_obj.data.lens = f_mm
    aim_object_at(cam_obj, target, roll_deg=roll_deg)

    # Subtle physical depth-of-field cue for telephoto close shots
    if f_mm >= 85 and shot_size in ("mcu", "cu", "ecu", "ots"):
        cam_obj.data.dof.use_dof = True
        cam_obj.data.dof.focus_distance = max(0.3, (target - pos).length)
        cam_obj.data.dof.aperture_fstop = 2.8 if f_mm >= 100 else 3.5
    else:
        cam_obj.data.dof.use_dof = False

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    scene.render.filepath = os.path.abspath(out_path)
    bpy.ops.render.render(write_still=True)
    return {
        "shotSize": shot_size,
        "cameraAngle": normalize_angle(angle),
        "focalMm": round(f_mm, 1),
        "distanceM": round(dist, 2),
        "engine": scene.render.engine,
        "out": os.path.abspath(out_path),
    }


def export_studio_glb(glb_path, ots_root):
    os.makedirs(os.path.dirname(os.path.abspath(glb_path)), exist_ok=True)
    # Show OTS proxy in GLB so Three.js can toggle it dynamically
    set_ots_visibility(ots_root, True)

    # Deselect lights/cameras, select meshes + roots
    bpy.ops.object.select_all(action="DESELECT")
    for obj in bpy.data.objects:
        if obj.type in ("MESH", "EMPTY"):
            obj.select_set(True)

    # Compatible kwargs across Blender 4.x / 5.x glTF exporter
    kwargs = {
        "filepath": os.path.abspath(glb_path),
        "export_format": "GLB",
        "use_selection": True,
        "export_yup": True,
        "export_apply": False,
        "export_texcoords": True,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_cameras": False,
        "export_lights": False,
        "export_image_format": "AUTO",
    }
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError:
        kwargs.pop("export_image_format", None)
        bpy.ops.export_scene.gltf(**kwargs)

    # Restore OTS default hidden
    set_ots_visibility(ots_root, False)
    print(f"[MTNode CameraStudio] Exported GLB -> {glb_path} ({os.path.getsize(glb_path)} bytes)")


def parse_cli():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="MTNode 1:1 Wooden Mannequin Camera Studio")
    parser.add_argument("--export-glb", default="", help="Output GLB path")
    parser.add_argument("--render-refs", default="", help="Output directory for reference benchmark stills")
    parser.add_argument("--render-single", action="store_true", help="Render a single custom parameter shot")
    parser.add_argument("--params-json", default="{}", help="JSON parameters for --render-single")
    parser.add_argument("--out", default="", help="Output JPEG path for --render-single")
    parser.add_argument("--width", type=int, default=800)
    parser.add_argument("--height", type=int, default=450)
    parser.add_argument("--samples", type=int, default=24)
    return parser.parse_args(argv)


def main():
    args = parse_cli()
    clear_scene()
    scene = bpy.context.scene

    studio_col = create_collection("Studio")
    mannequin_col = create_collection("Mannequin")
    lights_col = create_collection("Lights")

    albedo_img, rough_img = create_wood_textures(512)
    wood_mat = make_wood_material("Beechwood_Main", albedo_img, rough_img)
    dark_wood_mat = make_pbr_material("Walnut_Accent", (0.28, 0.19, 0.12), metallic=0.0, roughness=0.48)
    brass_mat = make_pbr_material("Brass_Joint", (0.78, 0.62, 0.34), metallic=0.88, roughness=0.28)
    cyc_mat = make_pbr_material("Studio_Cyclorama_Mat", (0.46, 0.455, 0.44), metallic=0.0, roughness=0.92, spec=0.18)
    floor_mark_mat = make_pbr_material("Studio_Floor_Mark", (0.26, 0.27, 0.29), metallic=0.0, roughness=0.80, spec=0.2)
    prop_mat = make_pbr_material("Studio_Plinth_Mat", (0.34, 0.35, 0.37), metallic=0.0, roughness=0.82, spec=0.25)
    stand_mat = make_pbr_material("Studio_Stand_Metal", (0.08, 0.085, 0.095), metallic=0.55, roughness=0.42)
    diffuser_mat = make_pbr_material("Studio_Diffuser_Mat", (0.94, 0.94, 0.92), metallic=0.0, roughness=0.90, spec=0.1)
    ots_mat = make_pbr_material("OTS_Dark_Proxy", (0.075, 0.078, 0.085), metallic=0.0, roughness=0.68, spec=0.2)

    build_mannequin(wood_mat, dark_wood_mat, brass_mat, mannequin_col)
    ots_root = build_ots_proxy(ots_mat, mannequin_col)
    build_cyclorama(cyc_mat, floor_mark_mat, prop_mat, stand_mat, diffuser_mat, studio_col)
    cam_obj = ensure_camera(studio_col)

    if args.export_glb:
        export_studio_glb(args.export_glb, ots_root)

    if args.render_refs:
        os.makedirs(args.render_refs, exist_ok=True)
        presets = [
            ("els_24mm", "大远景 · 24mm", {"shotSize": "els", "cameraAngle": "平视", "focalLength": "24mm", "lighting": "自然柔和日光"}),
            ("ls_35mm", "远景 · 35mm", {"shotSize": "ls", "cameraAngle": "平视", "focalLength": "35mm", "lighting": "自然柔和日光"}),
            ("fs_35mm", "全景 · 35mm", {"shotSize": "fs", "cameraAngle": "平视", "focalLength": "35mm", "lighting": "自然柔和日光"}),
            ("ms_50mm", "中景 · 50mm", {"shotSize": "ms", "cameraAngle": "平视", "focalLength": "50mm", "lighting": "自然柔和日光"}),
            ("mcu_85mm", "中近景 · 85mm", {"shotSize": "mcu", "cameraAngle": "平视", "focalLength": "85mm", "lighting": "自然柔和日光"}),
            ("cu_85mm", "近景 · 85mm", {"shotSize": "cu", "cameraAngle": "平视", "focalLength": "85mm", "lighting": "柔和影棚布光"}),
            ("ecu_135mm", "特写 · 135mm", {"shotSize": "ecu", "cameraAngle": "平视", "focalLength": "135mm", "lighting": "柔和影棚布光"}),
            ("ots_50mm", "过肩 · 50mm", {"shotSize": "ots", "cameraAngle": "平视", "focalLength": "50mm", "lighting": "低照度伦勃朗光"}),
            ("pov_24mm", "主观 · 24mm", {"shotSize": "pov", "cameraAngle": "平视", "focalLength": "24mm", "lighting": "自然柔和日光"}),
            ("angle_low_24mm", "低机位仰拍 · 24mm", {"shotSize": "fs", "cameraAngle": "低机位仰拍", "focalLength": "24mm", "lighting": "自然柔和日光"}),
            ("angle_high_35mm", "高机位俯拍 · 35mm", {"shotSize": "fs", "cameraAngle": "高机位俯拍", "focalLength": "35mm", "lighting": "自然柔和日光"}),
            ("angle_birds_24mm", "鸟瞰 · 24mm", {"shotSize": "ls", "cameraAngle": "鸟瞰", "focalLength": "24mm", "lighting": "柔和影棚布光"}),
            ("angle_dutch_35mm", "荷兰角斜拍 · 35mm", {"shotSize": "ms", "cameraAngle": "荷兰角斜拍", "focalLength": "35mm", "lighting": "低照度伦勃朗光"}),
            ("light_golden", "黄金时刻逆光", {"shotSize": "ms", "cameraAngle": "平视", "focalLength": "50mm", "lighting": "黄金时刻逆光"}),
            ("light_neon", "霓虹侧光 · 冷暖对比", {"shotSize": "mcu", "cameraAngle": "平视", "focalLength": "50mm", "lighting": "霓虹侧光 · 冷暖对比"}),
            ("light_top", "戏剧性顶光", {"shotSize": "mcu", "cameraAngle": "平视", "focalLength": "85mm", "lighting": "戏剧性顶光"}),
        ]
        manifest = {"version": 1, "blenderVersion": bpy.app.version_string, "mannequinHeightM": 1.75, "items": []}
        for key, title, p in presets:
            fname = f"{key}.jpg"
            out_p = os.path.join(args.render_refs, fname)
            info = apply_shot_and_render(scene, cam_obj, ots_root, cyc_mat, lights_col, p, out_p, width=args.width, height=args.height, samples=args.samples)
            manifest["items"].append({
                "key": key,
                "title": title,
                "file": fname,
                "params": p,
                "distanceM": info["distanceM"],
                "focalMm": info["focalMm"],
                "engine": info["engine"],
            })
            print(f"[MTNode CameraStudio] Rendered ref {fname} ({info['engine']}, dist={info['distanceM']}m)")
        with open(os.path.join(args.render_refs, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)

    if args.render_single:
        if not args.out:
            raise SystemExit("--out is required with --render-single")
        params = json.loads(args.params_json or "{}")
        info = apply_shot_and_render(
            scene,
            cam_obj,
            ots_root,
            cyc_mat,
            lights_col,
            params,
            args.out,
            width=args.width,
            height=args.height,
            samples=args.samples,
        )
        print("MTNODE_RENDER_RESULT:" + json.dumps(info, ensure_ascii=False))


if __name__ == "__main__":
    main()
