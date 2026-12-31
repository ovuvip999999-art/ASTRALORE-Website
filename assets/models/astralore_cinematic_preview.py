import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, Euler, Matrix

# =============================================================================
# CONFIGURATION
# =============================================================================
FPS = 24
DURATION_SECONDS = 18
TOTAL_FRAMES = FPS * DURATION_SECONDS  # 432 frames
RES_X = 1920
RES_Y = 1080

# Output directory (Desktop/ASTRALORE_Render)
DESKTOP_DIR = os.path.join(os.path.expanduser("~"), "Desktop")
OUTPUT_DIR = os.path.join(DESKTOP_DIR, "ASTRALORE_Render")
BLEND_PATH = os.path.join(OUTPUT_DIR, "astralore-cinematic.blend")
MP4_PATH = os.path.join(OUTPUT_DIR, "astralore-cinematic.mp4")

random.seed(42)


# =============================================================================
# UTILITY FUNCTIONS
# =============================================================================
def log(msg):
    print(f"[ASTRALORE] {msg}")


def ensure_output_dir():
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    log(f"Output directory ready: {OUTPUT_DIR}")


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    log("Cleared default scene.")


def get_or_create_collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def link_to_collection(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)



def create_mesh_object(operator, **kwargs):
    """Create a mesh object without relying on Blender's active-object context."""
    before = set(bpy.data.objects.keys())
    operator(**kwargs)
    created = [obj for obj in bpy.data.objects if obj.name not in before]
    if not created:
        raise RuntimeError("Mesh operator did not create an object.")
    return created[-1]

def set_smooth(obj):
    if obj.type == 'MESH' and obj.data:
        for poly in obj.data.polygons:
            poly.use_smooth = True


def safe_set_attr(target, attr, value):
    if hasattr(target, attr):
        try:
            setattr(target, attr, value)
        except Exception:
            pass


def set_socket(node, names, value):
    for name in names:
        if name in node.inputs:
            node.inputs[name].default_value = value
            return


# =============================================================================
# RENDER & COLOR MANAGEMENT SETUP (OPTIMIZED FOR RYZEN 7 PRO 3700U / VEGA)
# =============================================================================
def setup_render():
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = TOTAL_FRAMES
    scene.render.fps = FPS

    # Select Eevee (Blender 4.2+ / 5.x uses BLENDER_EEVEE_NEXT or BLENDER_EEVEE)
    available_engines = {
        e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items
    }
    if 'BLENDER_EEVEE_NEXT' in available_engines:
        scene.render.engine = 'BLENDER_EEVEE_NEXT'
    else:
        scene.render.engine = 'BLENDER_EEVEE'
    log(f"Render engine set to: {scene.render.engine}")

    # Resolution
    scene.render.resolution_x = RES_X
    scene.render.resolution_y = RES_Y
    scene.render.resolution_percentage = 100

    # Blender 5.0+ filters file_format choices by media_type.
    # Select VIDEO before requesting FFMPEG; older Blender versions skip this property.
    if hasattr(scene.render.image_settings, "media_type"):
        scene.render.image_settings.media_type = 'VIDEO'
    scene.render.image_settings.file_format = 'FFMPEG'
    scene.render.ffmpeg.format = 'MPEG4'
    scene.render.ffmpeg.codec = 'H264'
    scene.render.ffmpeg.constant_rate_factor = 'HIGH'
    scene.render.ffmpeg.ffmpeg_preset = 'GOOD'
    scene.render.ffmpeg.gopsize = FPS
    scene.render.ffmpeg.audio_codec = 'NONE'
    scene.render.filepath = MP4_PATH

    # Eevee performance settings for integrated Vega graphics
    eevee = scene.eevee
    safe_set_attr(eevee, "taa_render_samples", 16)
    safe_set_attr(eevee, "taa_samples", 8)
    safe_set_attr(eevee, "use_gtao", True)
    safe_set_attr(eevee, "use_bloom", True)
    safe_set_attr(eevee, "bloom_intensity", 0.08)
    safe_set_attr(eevee, "bloom_threshold", 0.9)
    safe_set_attr(eevee, "use_raytracing", False)  # Keep fast on Vega iGPU
    safe_set_attr(eevee, "use_shadow_high_bitdepth", False)
    safe_set_attr(eevee, "shadow_resolution_scale", 0.5)

    # Color Management (AgX gives cinematic highlight rolloff)
    safe_set_attr(scene.view_settings, "view_transform", 'AgX')
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        safe_set_attr(scene.view_settings, "look", 'None')
    safe_set_attr(scene.view_settings, "exposure", 0.15)


def setup_world_space():
    scene = bpy.context.scene
    world = bpy.data.worlds.new("Astralore_Space")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    coord = nt.nodes.new("ShaderNodeTexCoord")

    # Subtle deep-space nebula gradient
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.5
    noise.inputs["Detail"].default_value = 4.0
    noise.inputs["Roughness"].default_value = 0.6

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.35
    ramp.color_ramp.elements[0].color = (0.002, 0.004, 0.012, 1.0)
    ramp.color_ramp.elements[1].position = 0.82
    ramp.color_ramp.elements[1].color = (0.012, 0.025, 0.065, 1.0)

    # Sharp procedural background stars
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.inputs["Scale"].default_value = 180.0
    star_ramp = nt.nodes.new("ShaderNodeValToRGB")
    star_ramp.color_ramp.elements[0].position = 0.0
    star_ramp.color_ramp.elements[0].color = (1.0, 1.0, 1.0, 1.0)
    star_ramp.color_ramp.elements[1].position = 0.055
    star_ramp.color_ramp.elements[1].color = (0.0, 0.0, 0.0, 1.0)

    add_stars = nt.nodes.new("ShaderNodeMix")
    add_stars.data_type = 'RGBA'
    add_stars.blend_type = 'ADD'
    add_stars.inputs["Factor"].default_value = 0.85

    nt.links.new(coord.outputs["Generated"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(coord.outputs["Generated"], vor.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], star_ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], add_stars.inputs[6])
    nt.links.new(star_ramp.outputs["Color"], add_stars.inputs[7])
    nt.links.new(add_stars.outputs[2], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 1.0
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


# =============================================================================
# COMPOSITOR (CINEMATIC GLOW & VIGNETTE)
# =============================================================================
def setup_compositor():
    scene = bpy.context.scene

    # Blender 5.x replaced Scene.node_tree with a separate compositor node
    # group and removed several legacy compositor nodes used below. Skip the
    # optional glow/color-grade pass for this first compatibility preview.
    # Use Blender's version number rather than checking for a property:
    # some 5.x builds expose different compositor API surfaces.
    if bpy.app.version >= (5, 0, 0):
        log("Blender 5.x detected: skipping legacy compositor effects for preview.")
        return

    scene.use_nodes = True
    nt = scene.node_tree
    nt.nodes.clear()

    rl = nt.nodes.new("CompositorNodeRLayers")
    glare = nt.nodes.new("CompositorNodeGlare")
    glare.glare_type = 'FOG_GLOW'
    glare.quality = 'MEDIUM'
    glare.threshold = 0.85
    glare.size = 7
    glare.mix = -0.25

    color_bal = nt.nodes.new("CompositorNodeColorBalance")
    color_bal.correction_method = 'LIFT_GAMMA_GAIN'
    color_bal.lift = (0.97, 0.98, 1.02)
    color_bal.gamma = (1.0, 1.01, 1.03)
    color_bal.gain = (1.02, 1.02, 1.05)

    comp = nt.nodes.new("CompositorNodeComposite")

    nt.links.new(rl.outputs["Image"], glare.inputs["Image"])
    nt.links.new(glare.outputs["Image"], color_bal.inputs["Image"])
    nt.links.new(color_bal.outputs["Image"], comp.inputs["Image"])


# =============================================================================
# MATERIALS
# =============================================================================
def make_planet_material():
    mat = bpy.data.materials.new("Mat_Astralore_Planet")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    coord = nt.nodes.new("ShaderNodeTexCoord")

    # Continents & oceans noise
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.2
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.58

    color_ramp = nt.nodes.new("ShaderNodeValToRGB")
    cr = color_ramp.color_ramp
    cr.elements[0].position = 0.36
    cr.elements[0].color = (0.01, 0.06, 0.24, 1.0)  # Deep ocean
    e1 = cr.elements.new(0.50)
    e1.color = (0.03, 0.22, 0.55, 1.0)              # Shallow cyan sea
    e2 = cr.elements.new(0.54)
    e2.color = (0.10, 0.24, 0.34, 1.0)              # Rocky coast
    cr.elements[-1].position = 0.72
    cr.elements[-1].color = (0.45, 0.62, 0.78, 1.0) # Icy highlands

    rough_ramp = nt.nodes.new("ShaderNodeValToRGB")
    rough_ramp.color_ramp.elements[0].position = 0.48
    rough_ramp.color_ramp.elements[0].color = (0.22, 0.22, 0.22, 1.0)
    rough_ramp.color_ramp.elements[1].position = 0.56
    rough_ramp.color_ramp.elements[1].color = (0.78, 0.78, 0.78, 1.0)

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.25

    nt.links.new(coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], color_ramp.inputs["Fac"])
    nt.links.new(noise.outputs["Fac"], rough_ramp.inputs["Fac"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(color_ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(rough_ramp.outputs["Color"], bsdf.inputs["Roughness"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    set_socket(bsdf, ["Specular IOR Level", "Specular"], 0.5)

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_cloud_material():
    mat = bpy.data.materials.new("Mat_Planet_Clouds")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    coord = nt.nodes.new("ShaderNodeTexCoord")

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 5.5
    noise.inputs["Detail"].default_value = 7.0
    noise.inputs["Roughness"].default_value = 0.65

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.48
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.70
    ramp.color_ramp.elements[1].color = (0.85, 0.92, 1.0, 1.0)

    bsdf.inputs["Base Color"].default_value = (0.88, 0.95, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.9

    nt.links.new(coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    safe_set_attr(mat, "blend_method", 'BLEND')
    return mat


def make_atmosphere_material():
    mat = bpy.data.materials.new("Mat_Planet_Atmosphere")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (0.12, 0.55, 1.0, 1.0)
    em.inputs["Strength"].default_value = 5.5

    trans = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")

    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mix.inputs["Fac"])
    nt.links.new(trans.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    safe_set_attr(mat, "blend_method", 'BLEND')
    return mat


def make_ring_material():
    mat = bpy.data.materials.new("Mat_Planet_Rings")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    grad = nt.nodes.new("ShaderNodeVectorMath")
    grad.operation = 'LENGTH'

    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.wave_type = 'RINGS'
    wave.rings_direction = 'Z'
    wave.inputs["Scale"].default_value = 18.0
    wave.inputs["Distortion"].default_value = 1.5
    wave.inputs["Detail"].default_value = 3.0

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = (0.55, 0.72, 0.95, 1.0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.55, 0.72, 0.95, 1.0)
    set_socket(bsdf, ["Emission Color"], (0.25, 0.48, 0.85, 1.0))
    set_socket(bsdf, ["Emission Strength"], 0.6)
    bsdf.inputs["Roughness"].default_value = 0.6

    nt.links.new(coord.outputs["Object"], wave.inputs["Vector"])
    nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    safe_set_attr(mat, "blend_method", 'BLEND')
    return mat


def make_emissive_material(name, color, strength=8.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (*color, 1.0)
    em.inputs["Strength"].default_value = strength
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
    return mat


def make_city_building_material():
    mat = bpy.data.materials.new("Mat_City_Building")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    coord = nt.nodes.new("ShaderNodeTexCoord")

    # Procedural glowing window grid
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.offset = 0.0
    brick.inputs["Scale"].default_value = 9.0
    brick.inputs["Mortar Size"].default_value = 0.18
    brick.inputs["Mortar Smooth"].default_value = 0.05
    brick.inputs["Color1"].default_value = (0.04, 0.08, 0.16, 1.0)
    brick.inputs["Color2"].default_value = (0.18, 0.68, 1.0, 1.0)
    brick.inputs["Mortar"].default_value = (0.015, 0.02, 0.035, 1.0)

    bsdf.inputs["Base Color"].default_value = (0.03, 0.04, 0.07, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.85
    bsdf.inputs["Roughness"].default_value = 0.22
    set_socket(bsdf, ["Coat Weight", "Clearcoat"], 0.6)
    set_socket(bsdf, ["Emission Strength"], 2.8)

    nt.links.new(coord.outputs["Generated"], brick.inputs["Vector"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Emission Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_city_ground_material():
    mat = bpy.data.materials.new("Mat_City_Ground")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.012, 0.018, 0.032, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.9
    bsdf.inputs["Roughness"].default_value = 0.16
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


# =============================================================================
# SCENE 1 — THE AWAKENING (PLANET, CLOUDS, ATMOSPHERE, RINGS, STARFIELD)
# =============================================================================
def build_scene_1_planet(col):
    log("Building Scene 1: THE AWAKENING (planet, clouds, rings, stars)...")
    planet_center = Vector((0.0, 0.0, 0.0))

    # Core Planet
    planet = create_mesh_object(bpy.ops.mesh.primitive_uv_sphere_add, segments=64, ring_count=32, radius=9.5, location=planet_center)
    planet.name = "Astralore_Planet"
    set_smooth(planet)
    planet.data.materials.append(make_planet_material())
    link_to_collection(planet, col)

    # Cloud Layer
    clouds = create_mesh_object(bpy.ops.mesh.primitive_uv_sphere_add, segments=64, ring_count=32, radius=9.72, location=planet_center)
    clouds.name = "Planet_Clouds"
    set_smooth(clouds)
    clouds.data.materials.append(make_cloud_material())
    link_to_collection(clouds, col)

    # Atmosphere Halo Shell
    atmo = create_mesh_object(bpy.ops.mesh.primitive_uv_sphere_add, segments=48, ring_count=24, radius=10.35, location=planet_center)
    atmo.name = "Planet_Atmosphere"
    set_smooth(atmo)
    atmo.data.materials.append(make_atmosphere_material())
    link_to_collection(atmo, col)

    # Subtle Planetary Rings
    ring_obj = create_mesh_object(bpy.ops.mesh.primitive_circle_add, vertices=96, radius=1.0, fill_type='NOTHING', location=planet_center)
    bm = bmesh.new()
    segments = 96
    inner_r, outer_r = 12.2, 20.5
    inner_verts = []
    outer_verts = []
    for i in range(segments):
        angle = 2.0 * math.pi * i / segments
        inner_verts.append(bm.verts.new((math.cos(angle) * inner_r, math.sin(angle) * inner_r, 0.0)))
        outer_verts.append(bm.verts.new((math.cos(angle) * outer_r, math.sin(angle) * outer_r, 0.0)))
    for i in range(segments):
        j = (i + 1) % segments
        bm.faces.new((inner_verts[i], outer_verts[i], outer_verts[j], inner_verts[j]))
    bm.to_mesh(ring_obj.data)
    bm.free()
    ring_obj.name = "Planet_Rings"
    ring_obj.rotation_euler = Euler((math.radians(74), math.radians(16), math.radians(12)), 'XYZ')
    ring_obj.data.materials.append(make_ring_material())
    link_to_collection(ring_obj, col)

    # Slow planetary rotation animation
    planet.rotation_euler = (0.0, 0.0, 0.0)
    planet.keyframe_insert(data_path="rotation_euler", frame=1)
    planet.rotation_euler = (0.0, 0.0, math.radians(28))
    planet.keyframe_insert(data_path="rotation_euler", frame=TOTAL_FRAMES)

    clouds.rotation_euler = (0.0, 0.0, 0.0)
    clouds.keyframe_insert(data_path="rotation_euler", frame=1)
    clouds.rotation_euler = (0.0, 0.0, math.radians(42))
    clouds.keyframe_insert(data_path="rotation_euler", frame=TOTAL_FRAMES)

    # 3D Starfield (lightweight single mesh)
    star_mesh = bpy.data.meshes.new("Starfield_Mesh")
    bm = bmesh.new()
    for _ in range(900):
        pos = Vector((
            random.uniform(-160, 160),
            random.uniform(-240, 80),
            random.uniform(-90, 110),
        ))
        if (pos - planet_center).length < 24:
            continue
        bmesh.ops.create_icosphere(
            bm,
            subdivisions=1,
            radius=random.uniform(0.06, 0.16),
            matrix=Matrix(((1, 0, 0, pos.x), (0, 1, 0, pos.y), (0, 0, 1, pos.z), (0, 0, 0, 1)))
        )
    bm.to_mesh(star_mesh)
    bm.free()
    stars = bpy.data.objects.new("Starfield", star_mesh)
    stars.data.materials.append(make_emissive_material("Mat_Stars", (0.85, 0.92, 1.0), 4.0))
    link_to_collection(stars, col)

    # Cinematic Sun Rim Light
    sun_data = bpy.data.lights.new("Space_Sun", type='SUN')
    sun_data.energy = 4.2
    sun_data.color = (0.92, 0.96, 1.0)
    sun = bpy.data.objects.new("Space_Sun", sun_data)
    sun.rotation_euler = Euler((math.radians(65), math.radians(-20), math.radians(-42)), 'XYZ')
    link_to_collection(sun, col)


# =============================================================================
# SCENE 2 — THE JOURNEY (COSMIC GATEWAY & FLOATING PARTICLES)
# =============================================================================
def build_scene_2_gateway(col):
    log("Building Scene 2: THE JOURNEY (cosmic gateway & energy rings)...")
    gw_center = Vector((0.0, -72.0, 2.0))

    mat_cyan = make_emissive_material("Mat_GW_Cyan", (0.12, 0.78, 1.0), 14.0)
    mat_indigo = make_emissive_material("Mat_GW_Indigo", (0.38, 0.28, 1.0), 11.0)
    mat_white = make_emissive_material("Mat_GW_White", (0.88, 0.96, 1.0), 18.0)

    ring_specs = [
        (11.5, 0.28, mat_cyan, 0.0, 120),
        (9.2, 0.20, mat_indigo, 6.0, -180),
        (7.1, 0.14, mat_white, 12.0, 260),
        (5.2, 0.10, mat_cyan, 18.0, -320),
    ]

    for idx, (radius, thickness, mat, y_offset, rot_deg) in enumerate(ring_specs):
        ring = create_mesh_object(bpy.ops.mesh.primitive_torus_add, major_radius=radius,
            minor_radius=thickness,
            major_segments=64,
            minor_segments=12,
            location=(gw_center.x, gw_center.y + y_offset * 0.25, gw_center.z),
            rotation=(math.radians(90), 0.0, 0.0))
        ring.name = f"Gateway_Ring_{idx + 1}"
        set_smooth(ring)
        ring.data.materials.append(mat)
        link_to_collection(ring, col)

        # Animate rotation
        ring.keyframe_insert(data_path="rotation_euler", frame=1)
        ring.rotation_euler = (math.radians(90), math.radians(rot_deg), 0.0)
        ring.keyframe_insert(data_path="rotation_euler", frame=TOTAL_FRAMES)

    # Floating energy particles in gateway tunnel
    p_mesh = bpy.data.meshes.new("Gateway_Particles_Mesh")
    bm = bmesh.new()
    for _ in range(280):
        angle = random.uniform(0, 2 * math.pi)
        dist = random.uniform(4.2, 16.0)
        y = gw_center.y + random.uniform(-24.0, 24.0)
        x = gw_center.x + math.cos(angle) * dist
        z = gw_center.z + math.sin(angle) * dist
        bmesh.ops.create_icosphere(
            bm, subdivisions=1, radius=random.uniform(0.06, 0.18),
            matrix=Matrix(((1, 0, 0, x), (0, 1, 0, y), (0, 0, 1, z), (0, 0, 0, 1)))
        )
    bm.to_mesh(p_mesh)
    bm.free()
    particles = bpy.data.objects.new("Gateway_Particles", p_mesh)
    particles.data.materials.append(mat_cyan)
    link_to_collection(particles, col)

    # Gateway illumination
    pt_data = bpy.data.lights.new("Gateway_Core_Light", type='POINT')
    pt_data.energy = 14000.0
    pt_data.color = (0.25, 0.72, 1.0)
    pt = bpy.data.objects.new("Gateway_Core_Light", pt_data)
    pt.location = gw_center
    link_to_collection(pt, col)


# =============================================================================
# SCENE 3 — THE CREATION (FUTURISTIC CITY, CENTRAL TOWER & TITLE)
# =============================================================================
def build_scene_3_city_and_title(col):
    log("Building Scene 3: THE CREATION (futuristic city, spire & title)...")
    city_center = Vector((0.0, -162.0, -12.0))

    mat_building = make_city_building_material()
    mat_ground = make_city_ground_material()
    mat_accent = make_emissive_material("Mat_City_Accent", (0.18, 0.80, 1.0), 10.0)
    mat_title = make_emissive_material("Mat_Title_GoldWhite", (0.94, 0.97, 1.0), 14.0)
    mat_sub = make_emissive_material("Mat_Subtitle_Cyan", (0.35, 0.82, 1.0), 9.0)

    # Reflective City Ground Plane
    ground = create_mesh_object(bpy.ops.mesh.primitive_plane_add, size=180.0, location=city_center)
    ground.name = "City_Ground"
    ground.data.materials.append(mat_ground)
    link_to_collection(ground, col)

    # Central Futuristic Tower (Spire)
    tower_h = 34.0
    tower = create_mesh_object(bpy.ops.mesh.primitive_cone_add, vertices=8, radius1=4.2, radius2=0.55, depth=tower_h,
        location=(city_center.x, city_center.y, city_center.z + tower_h * 0.5))
    tower.name = "Central_Tower"
    tower.data.materials.append(mat_building)
    link_to_collection(tower, col)

    # Glowing Beacon Crown on Central Tower
    crown = create_mesh_object(bpy.ops.mesh.primitive_uv_sphere_add, segments=24, ring_count=12, radius=1.1,
        location=(city_center.x, city_center.y, city_center.z + tower_h + 0.6))
    crown.name = "Central_Tower_Beacon"
    set_smooth(crown)
    crown.data.materials.append(mat_accent)
    link_to_collection(crown, col)

    # Surrounding Futuristic Buildings (single batched mesh for high FPS)
    city_mesh = bpy.data.meshes.new("City_Skyline_Mesh")
    bm = bmesh.new()
    for _ in range(95):
        bx = random.uniform(-52.0, 52.0)
        by = random.uniform(-34.0, 34.0)
        dist = math.hypot(bx, by)
        if dist < 9.5:
            continue
        bw = random.uniform(2.0, 5.2)
        bd = random.uniform(2.0, 5.2)
        bh = random.uniform(4.5, 22.0) * max(0.35, 1.0 - dist / 75.0)
        cx = city_center.x + bx
        cy = city_center.y + by
        cz = city_center.z + bh * 0.5
        mat_xform = (
            (bw, 0, 0, cx),
            (0, bd, 0, cy),
            (0, 0, bh, cz),
            (0, 0, 0, 1),
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix(mat_xform))
    bm.to_mesh(city_mesh)
    bm.free()
    city_obj = bpy.data.objects.new("City_Skyline", city_mesh)
    city_obj.data.materials.append(mat_building)
    link_to_collection(city_obj, col)

    # Atmospheric City Rim Light
    city_light_data = bpy.data.lights.new("City_Rim_Light", type='AREA')
    city_light_data.energy = 28000.0
    city_light_data.size = 35.0
    city_light_data.color = (0.28, 0.72, 1.0)
    city_light = bpy.data.objects.new("City_Rim_Light", city_light_data)
    city_light.location = (city_center.x, city_center.y + 18.0, city_center.z + 42.0)
    city_light.rotation_euler = Euler((math.radians(55), 0.0, 0.0), 'XYZ')
    link_to_collection(city_light, col)

    # Title Typography: ASTRALORE
    title_curve = bpy.data.curves.new(type='FONT', name="Title_ASTRALORE_Curve")
    title_curve.body = "ASTRALORE"
    title_curve.align_x = 'CENTER'
    title_curve.align_y = 'CENTER'
    title_curve.size = 3.1
    title_curve.space_character = 1.32
    title_curve.extrude = 0.08
    title_obj = bpy.data.objects.new("Title_ASTRALORE", title_curve)
    title_obj.location = (0.0, -138.0, 4.2)
    title_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    title_obj.data.materials.append(mat_title)
    link_to_collection(title_obj, col)

    # Subtitle Typography: BEYOND IMAGINATION
    sub_curve = bpy.data.curves.new(type='FONT', name="Subtitle_Curve")
    sub_curve.body = "BEYOND IMAGINATION"
    sub_curve.align_x = 'CENTER'
    sub_curve.align_y = 'CENTER'
    sub_curve.size = 0.88
    sub_curve.space_character = 1.65
    sub_curve.extrude = 0.03
    sub_obj = bpy.data.objects.new("Subtitle_BEYOND_IMAGINATION", sub_curve)
    sub_obj.location = (0.0, -138.0, 1.45)
    sub_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    sub_obj.data.materials.append(mat_sub)
    link_to_collection(sub_obj, col)


# =============================================================================
# CAMERA & CONTINUOUS CINEMATIC ANIMATION
# =============================================================================
def setup_camera(col):
    log("Setting up cinematic camera path...")
    cam_data = bpy.data.cameras.new("Astralore_Camera")
    cam_data.lens = 35.0
    cam_data.clip_start = 0.1
    cam_data.clip_end = 1000.0
    cam = bpy.data.objects.new("Astralore_Camera", cam_data)
    link_to_collection(cam, col)
    bpy.context.scene.camera = cam

    # Smooth continuous flight across all 3 scenes (432 frames = 18s)
    keyframes = [
        # (frame, location, rotation_deg)
        (1,   (11.5, 36.0, 5.5),   (83.0, 0.0, 162.0)),   # Scene 1 Start: wide hero planet view
        (144, (-4.0, 18.0, 2.8),   (86.0, 0.0, 192.0)),   # Scene 1 End (6s): skimming past planet
        (216, (0.0, -40.0, 2.2),   (90.0, 0.0, 180.0)),   # Scene 2 Mid (9s): approaching gateway
        (288, (0.0, -90.0, 2.2),   (90.0, 0.0, 180.0)),   # Scene 2 End (12s): passing through gateway
        (360, (0.0, -118.0, 3.8),  (88.5, 0.0, 180.0)),   # Scene 3 Mid (15s): city reveal
        (432, (0.0, -124.5, 3.6),  (89.2, 0.0, 180.0)),   # Scene 3 End (18s): title hero framing
    ]

    for frame, loc, rot_deg in keyframes:
        cam.location = Vector(loc)
        cam.rotation_euler = Euler([math.radians(a) for a in rot_deg], 'XYZ')
        cam.keyframe_insert(data_path="location", frame=frame)
        cam.keyframe_insert(data_path="rotation_euler", frame=frame)

    # Smooth Bezier easing on all camera curves
    if cam.animation_data and cam.animation_data.action:
        for fcurve in cam.animation_data.action.fcurves:
            for kp in fcurve.keyframe_points:
                kp.interpolation = 'BEZIER'
                kp.handle_left_type = 'AUTO_CLAMPED'
                kp.handle_right_type = 'AUTO_CLAMPED'


# =============================================================================
# MAIN EXECUTION
# =============================================================================
def main():
    ensure_output_dir()
    clear_scene()
    setup_render()
    setup_world_space()
    setup_compositor()

    col_space = get_or_create_collection("01_Space_And_Planet")
    col_gateway = get_or_create_collection("02_Cosmic_Gateway")
    col_city = get_or_create_collection("03_City_And_Title")
    col_cam = get_or_create_collection("04_Camera")

    build_scene_1_planet(col_space)
    build_scene_2_gateway(col_gateway)
    build_scene_3_city_and_title(col_city)
    setup_camera(col_cam)

    # Save .blend file first
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    log(f"Saved Blender project: {BLEND_PATH}")

    # SAFE DEFAULT: render three low-resolution still previews first.
    # Change FULL_RENDER to True only after inspecting the preview images.
    FULL_RENDER = False
    if FULL_RENDER:
        if hasattr(scene.render.image_settings, "media_type"):
            scene.render.image_settings.media_type = 'VIDEO'
        scene.render.image_settings.file_format = 'FFMPEG'
        scene.render.ffmpeg.format = 'MPEG4'
        scene.render.ffmpeg.codec = 'H264'
        scene.render.filepath = MP4_PATH
        scene.render.resolution_percentage = 100
        log("Starting full H.264 MP4 render (432 frames @ 1920x1080, 24 FPS)...")
        bpy.ops.render.render(animation=True)
        log(f"Render complete! Video saved to: {MP4_PATH}")
    else:
        if hasattr(scene.render.image_settings, "media_type"):
            scene.render.image_settings.media_type = 'IMAGE'
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGBA'
        scene.render.resolution_percentage = 50
        for frame in (72, 216, 360):
            scene.frame_set(frame)
            scene.render.filepath = os.path.join(OUTPUT_DIR, f"preview-frame-{frame:03d}.png")
            log(f"Rendering safe preview frame {frame}/432 at 50% resolution...")
            bpy.ops.render.render(write_still=True)
        log(f"Preview complete. Inspect the three PNG images in: {OUTPUT_DIR}")


if __name__ == "__main__":
    main()