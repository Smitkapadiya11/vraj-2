"""Table-top model for augmented reality: the six towers, garden and gate at 1:250. -> public/ar/vraj-platinum.glb / .usdz
   python3 blender/ar_model.py <towers.glb dequantized> <site.glb dequantized>"""
import bpy, sys, os, json, math
from mathutils import Matrix, Vector
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); S = json.load(open(R + '/src/data/site.json')); K = 1 / 250
bpy.ops.wm.read_factory_settings(use_empty=True)
COL = {'plaster': '#ECEAE4', 'white': '#ECEAE4', 'wallw': '#E6E3DC', 'charcoal': '#4A4D53', 'lightgrey': '#BDBAB4', 'wood': '#8A5634', 'rust': '#8A5634', 'stone': '#B9B2A6', 'bronze': '#8C6A42', 'glass': '#22303C', 'railglass': '#A9BEC6', 'steel': '#4A4D52', 'solar': '#14294A',
       'paver': '#A8A298', 'lawn': '#4F7F35', 'hedge': '#3D6A2C', 'cordyline': '#7A2C3C', 'gold': '#B08D5E', 'ceiling': '#E8E5DE', 'lobbyglow': '#FFE2B0', 'blacksteel': '#2A2C30', 'soil': '#6B5A41', 'water': '#1C6A8E', 'screen': '#2A2C30', 'road': '#3B3D42', 'mark': '#F3F1EA', 'leaf': '#41702F', 'bark': '#6B5540', 'base': '#E9EDF1', 'logo': '#0B4C87', 'kerb': '#D8D5CC'}
def mat(n):
    m = bpy.data.materials.get('ar_' + n)
    if m: return m
    m = bpy.data.materials.new('ar_' + n); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; h = COL.get(n, '#BBBBBB')
    c = [int(h[i:i+2], 16) / 255 for i in (1, 3, 5)]; c = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]
    b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = {'glass': .08, 'water': .08, 'solar': .2, 'railglass': .1}.get(n, .7); b.inputs['Metallic'].default_value = {'solar': .4, 'gold': .8}.get(n, 0)
    return m
def load(p):
    b = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=p); return [o for o in bpy.data.objects if o not in b]
def split(o, keep):
    """copy of o with only the wanted materials"""
    n = o.copy(); n.data = o.data.copy(); bpy.context.scene.collection.objects.link(n)
    import bmesh
    bm = bmesh.new(); bm.from_mesh(n.data); names = [m.name.split('.')[0] for m in n.data.materials]
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if names[f.material_index] not in keep], context='FACES'); bm.to_mesh(n.data); bm.free()
    for i, k in enumerate(names): n.data.materials[i] = mat(k)
    return n
out = []
T = {o.name: o for o in load(sys.argv[1])}; bpy.context.view_layer.update()
GH, FH, NF = S['groundH'], S['floorH'], S['floors']
for b in S['blocks']:
    f = split(T[b['id'] + '_floor'], {'charcoal', 'plaster', 'lightgrey', 'glass', 'white', 'wood', 'railglass'})
    W = T[b['id'] + '_floor'].matrix_world.copy()
    for k in range(NF):
        c = f if k == 0 else f.copy();
        if k: bpy.context.scene.collection.objects.link(c)
        c.parent = None; c.matrix_world = Matrix.Translation((0, 0, GH + k * FH)) @ W; out.append(c)
    g = split(T[b['id'] + '_ground'], {'charcoal', 'ceiling', 'white', 'stone', 'glass', 'lobbyglow'}); g.parent = None; g.matrix_world = T[b['id'] + '_ground'].matrix_world; out.append(g)
    r = split(T[b['id'] + '_roof'], {'lightgrey', 'plaster', 'charcoal', 'solar'}); r.parent = None; r.matrix_world = Matrix.Translation((0, 0, GH + NF * FH)) @ T[b['id'] + '_roof'].matrix_world; out.append(r)
s0 = [o for o in load(sys.argv[2]) if o.type == 'MESH'][0]; bpy.context.view_layer.update()
s = split(s0, {'paver', 'wallw', 'stone', 'bronze', 'gold', 'lawn', 'blacksteel', 'screen', 'charcoal'}); s.parent = None; s.matrix_world = s0.matrix_world; out.append(s)
def cube(x0, x1, y0, y1, z0, z1, m):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)); o = bpy.context.object; o.scale = (x1 - x0, y1 - y0, z1 - z0); o.data.materials.append(mat(m)); out.append(o); return o
cube(-46, 76, -41, 41, -2.4, -0.25, 'base'); cube(-46.3, 76.3, -41.3, 41.3, -2.9, -2.4, 'logo')
cube(44, 73, -40.5, 40.5, -0.25, 0.0, 'road'); cube(57.1, 58.9, -40.5, 40.5, 0, 0.35, 'kerb'); cube(57.4, 58.6, -40.2, 40.2, 0.35, 0.6, 'hedge')
for y in range(-38, 39, 8):
    for x in (50.5, 65.5): cube(x - .12, x + .12, y, y + 3.4, 0, 0.06, 'mark')
wb = S['waterBody']; cube(wb[0] - 1.4, wb[1] + .6, wb[2] - 1.4, wb[3] + 1.4, 0.1, 0.62, 'water')
P = json.load(open(R + '/src/data/props.json'))
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1); ico = bpy.context.object.data; bpy.data.objects.remove(bpy.context.object); ico.materials.append(mat('leaf'))
for p in [q for q in P['tree'] if abs(q['y']) < 40 and q['x'] < 71]:
    o = bpy.data.objects.new('tr', ico); bpy.context.scene.collection.objects.link(o); o.location = (p['x'], p['y'], 3.5 * p['s']); o.scale = (1.9 * p['s'], 1.9 * p['s'], 1.7 * p['s']); out.append(o)
    cube(p['x'] - .16, p['x'] + .16, p['y'] - .16, p['y'] + .16, 0, 2.4, 'bark')
for p in P['palm']:
    cube(p['x'] - .2, p['x'] + .2, p['y'] - .2, p['y'] + .2, 0, 7 * p['s'], 'bark')
    for a in range(6):
        bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=.55, radius2=0, depth=3, location=(0, 0, 0)); o = bpy.context.object; o.data.materials.append(mat('leaf')); t = a * math.pi / 3
        o.matrix_world = Matrix.Translation((p['x'] + math.cos(t) * 1.2, p['y'] + math.sin(t) * 1.2, 6.8 * p['s'])) @ Matrix.Rotation(t, 4, 'Z') @ Matrix.Rotation(math.radians(108), 4, 'Y') @ Matrix.Diagonal((.35, 1, 1, 1)); out.append(o)
bpy.ops.object.select_all(action='DESELECT'); keep = set(out)
for o in list(bpy.data.objects):
    if o not in keep: bpy.data.objects.remove(o)
for o in out: o.data = o.data.copy() if o.data.users > 1 else o.data; o.select_set(True)
bpy.context.view_layer.objects.active = out[0]; bpy.ops.object.join(); o = bpy.context.object; o.name = 'VrajPlatinum'
o.matrix_world = Matrix.Scale(K, 4) @ Matrix.Translation((-15, 0, 2.9)) @ o.matrix_world; bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
print('verts', len(o.data.vertices), 'dims', tuple(round(v, 3) for v in o.dimensions))
os.makedirs(R + '/public/ar', exist_ok=True)
bpy.ops.export_scene.gltf(filepath=R + '/public/ar/vraj-platinum.glb', export_format='GLB', use_selection=True, export_draco_mesh_compression_enable=True, export_texcoords=False, export_yup=True)
bpy.ops.wm.usd_export(filepath=R + '/public/ar/vraj-platinum.usdz', selected_objects_only=True, export_uvmaps=False, export_normals=True, export_materials=True, convert_orientation=True, export_global_forward_selection='NEGATIVE_Z', export_global_up_selection='Y')
