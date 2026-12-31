"""Looks into finished rooms from their windows: the pictures behind the towers' glass. Runs on out_<T>/flat.blend"""
import bpy, sys, os, math
from mathutils import Vector
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, 'rooms'); os.makedirs(OUT, exist_ok=True)
sc = bpy.context.scene; T = os.path.basename(os.path.dirname(bpy.data.filepath))[-1]
pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'OPTIX'; pr.get_devices()
for d in pr.devices: d.use = d.type == 'OPTIX'
sc.render.engine = 'CYCLES'; sc.cycles.device = 'GPU'; sc.cycles.samples = 128; sc.cycles.use_denoising = True
import json, numpy as np
MATS = json.load(open(os.path.join(HERE, 'materials.json')))
for m in bpy.data.materials:
    s = MATS.get(m.name.split('.')[0]); 
    if not s or not m.node_tree: continue
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b: continue
    if s.get('map'):
        nt = m.node_tree; i = nt.nodes.new('ShaderNodeTexImage'); i.image = bpy.data.images.load(os.path.join(HERE, 'tex', s['map']), check_existing=True); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / s['tile'],) * 3; uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'UVMap'
        nt.links.new(uv.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], i.inputs[0]); nt.links.new(i.outputs[0], b.inputs['Base Color'])
    if s.get('emissive'): b.inputs['Emission Strength'].default_value = s['e']
for o in sc.objects:
    if o.type == 'LIGHT':
        if o.data.type == 'SUN': o.data.energy = 0
        else: o.hide_render = False
    if o.name in ('glass', 'sheer'): o.hide_render = True
bg = next(n for n in sc.world.node_tree.nodes if n.type == 'BACKGROUND'); bg.inputs[1].default_value = .06
rooms = {r['id']: r['rect'] for r in json.load(open(os.path.join(HERE, 'out_' + T, 'rooms.json')))['rooms']}
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
W_, H_, D = 3.4, 3.0, 3.4; sc.render.resolution_x, sc.render.resolution_y = 580, 512; cam.data.sensor_width = 36; cam.data.lens = 36 * D / W_; cam.data.clip_start = D + .30
sc.view_settings.view_transform = 'Standard'; sc.view_settings.exposure = 0.0; sc.render.image_settings.file_format = 'PNG'
for rid in ('living', 'bed2', 'bed1'):
    if rid == 'bed1' and T != 'B': continue
    q = rooms[rid]; cam.location = ((q[0] + q[1]) / 2, q[2] - D, H_ / 2 - .03); cam.rotation_euler = (math.pi / 2, 0, 0); sc.render.filepath = os.path.join(OUT, f'{T}_{rid}.png'); bpy.ops.render.render(write_still=True)
