"""Real-time PBR walkthrough bake (replaces walk_bake.py's 'everything baked into one colour atlas').

    blender -b <work>/walk/walk_scene_v2.blend -P pbr_bake.py -- <lm_res> <samples>

Proper archviz-on-the-web split:
  * TEXCOORD_0 'UVMap' = material UVs. Architectural / procedural surfaces get a world-space box projection in metres,
    so CC0 tiling textures (pbr_textures.py -> materials.json) stay crisp at any distance. Poly Haven furniture keeps
    its own UVs + textures (exported as WebP next to the GLB).
  * TEXCOORD_1 'LM' = lightmap UVs. Cycles bakes *irradiance only* (diffuse direct + indirect, no colour), so the
    lightmap can be low-res and soft while albedo / normal / roughness come from full-res textures in three.js.
  * The web side adds reflections from a box-projected environment probe -> glossy tiles, metal, glass look right
    from every position (no more photo projection ghosting).
Writes <work>/walk/pbr/: walk.glb, lm_<i>.exr, colliders.json, rooms.json, assets.json, progress.json
"""
import bpy, bmesh, os, sys, json, math, time, traceback
from mathutils import Vector

W = os.path.join(os.path.expanduser('~'), 'VrajPlatinum_render')
REPO = os.path.join(W, 'Vraj-Platinum-main')
OUT = os.path.join(W, 'walk', 'pbr')
os.makedirs(os.path.join(OUT, 'tex'), exist_ok=True)
a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
RES = int(a[0]) if a else 2048
SPP = int(a[1]) if len(a) > 1 else 1024
PROG = os.path.join(OUT, 'progress.json')
state = {'stage': 'start', 'atlases': [], 'errors': [], 'started': time.time(), 'res': RES, 'spp': SPP}
MATS = json.load(open(os.path.join(OUT, 'tex', 'materials.json')))


def save():
    state['elapsed_min'] = round((time.time() - state['started']) / 60, 1)
    json.dump(state, open(PROG, 'w'), indent=1)


def stage(s):
    state['stage'] = s
    save()
    print('STAGE', s, flush=True)


sc = bpy.context.scene
vl = bpy.context.view_layer


def gpu():
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for t in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = t
            prefs.get_devices()
            if any(d.type == t for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == t
                sc.cycles.device = 'GPU'
                return t
        except Exception:
            continue
    sc.cycles.device = 'CPU'
    return 'CPU'


def select_only(objs, active=None):
    vl.update()
    for o in list(sc.objects):
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    vl.objects.active = active or (objs[0] if objs else None)


def bbox(o):
    vs = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return [min(v.x for v in vs), max(v.x for v in vs), min(v.y for v in vs), max(v.y for v in vs), min(v.z for v in vs), max(v.z for v in vs)]


def uses_own_uv(m):
    """Poly Haven assets: image textures fed by the mesh UVs (vector socket unlinked or UV node)"""
    if not m or not m.use_nodes:
        return False
    for n in m.node_tree.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            v = n.inputs['Vector']
            if not v.is_linked or v.links[0].from_node.type == 'UVMAP':
                return True
    return False


def box_uv(me, faces_mask):
    """world-space box projection in metres for the faces whose material has no UVs of its own"""
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        if not faces_mask[f.material_index]:
            continue
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            c = l.vert.co
            if ax == 2:
                u, v = c.x, c.y
            elif ax == 0:
                u, v = (c.y if n.x > 0 else -c.y), c.z
            else:
                u, v = (-c.x if n.y > 0 else c.x), c.z
            l[uv].uv = (u, v)
    bm.to_mesh(me)
    bm.free()


try:
    state['device'] = gpu()
    sc.render.engine = 'CYCLES'

    # ------------------------------------------------ open the balcony slider (same as walk_bake.py)
    g = bpy.data.objects.get('gl4_0')
    if g:
        b = bbox(g)
        mid = (b[0] + b[1]) / 2
        for o in list(bpy.data.objects):
            if o.name.startswith('fr4') and o.type == 'MESH':
                bb = bbox(o)
                if (bb[1] - bb[0]) < 0.12 and bb[0] > b[0] + 0.2 and bb[1] < b[1] - 0.2:
                    bpy.data.objects.remove(o)
        for v in g.data.vertices:
            w = g.matrix_world @ v.co
            if w.x < mid:
                w.x = mid + 0.02
            w.y -= 0.06
            v.co = g.matrix_world.inverted() @ w

    # ------------------------------------------------ realise into world-space meshes
    stage('realise')
    dg = bpy.context.evaluated_depsgraph_get()
    src = [o for o in sc.objects if o.type in ('MESH', 'CURVE') and not o.hide_render and o.visible_get()]
    objs = []
    for o in src:
        try:
            me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        except Exception as e:
            state['errors'].append(f'realise {o.name}: {e}')
            continue
        me.transform(o.matrix_world)
        n = bpy.data.objects.new(o.name + '_r', me)
        sc.collection.objects.link(n)
        if len(me.uv_layers) == 0:
            me.uv_layers.new(name='UVMap')
        else:
            me.uv_layers[0].name = 'UVMap'
            while len(me.uv_layers) > 1:
                me.uv_layers.remove(me.uv_layers[-1])
        if len(me.polygons):
            mask = [not uses_own_uv(m) for m in me.materials] or [True]
            if any(mask):
                box_uv(me, mask)
            for p in me.polygons:
                p.use_smooth = p.use_smooth   # keep shading
            objs.append(n)
    for o in src:
        bpy.data.objects.remove(o)
    state['n_objects'] = len(objs)

    # ------------------------------------------------ colliders + rooms
    stage('colliders')
    def is_glass(o):
        return o.name.startswith('gl') or o.name.startswith('rail_glass') or any(m and 'glass' in m.name.lower() for m in o.data.materials)
    def is_sheer(o):
        return any(m and m.name.startswith('w_sheer') for m in o.data.materials)
    nowalk = ('floor', 'bal_floor', 'ceiling', 'rug', 'w_shag', 'dl', 'w_led', 'w_cove', 'w_fan', 'bal_slab', 'w_track', 'split', 'w_clock', 'w_niche', 'w_fig')
    col = []
    for o in objs:
        nm = o.name[:-2]
        if any(nm.startswith(p) for p in nowalk) or is_sheer(o):
            continue
        b = bbox(o)
        if b[5] < 0.18 or b[4] > 1.4 or (b[1] - b[0]) * (b[3] - b[2]) > 30:
            continue
        col.append([round(b[0], 3), round(b[1], 3), round(b[2], 3), round(b[3], 3), nm])
    json.dump(col, open(os.path.join(OUT, 'colliders.json'), 'w'))

    # ------------------------------------------------ asset textures (Poly Haven furniture) -> WebP
    stage('asset textures')
    assets = {}
    for m in bpy.data.materials:
        if not uses_own_uv(m) or not m.users:
            continue
        e = {}
        bs = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        for n in m.node_tree.nodes:
            if n.type != 'TEX_IMAGE' or not n.image:
                continue
            key = n.image.name.lower()
            kind = 'map' if ('diff' in key or 'col' in key or 'artwork_diff' in key) else 'normalMap' if 'nor' in key else 'orm' if ('rough' in key or 'metal' in key) else None
            if not kind or kind in e:
                continue
            im = n.image.copy()
            sz = 1024 if kind == 'map' else 512
            if max(im.size) > sz:
                im.scale(sz, sz)
            fn = f'{m.name}_{kind}.png'.replace(' ', '_')   # PNG (webp can't hold 1-channel); pbr_post converts
            im.filepath_raw = os.path.join(OUT, 'tex', fn)
            im.file_format = 'PNG'
            try:
                im.save()
                e[kind] = fn
            except Exception as ex:
                state['errors'].append(f'tex {fn}: {ex}')
            bpy.data.images.remove(im)
        if 'orm' in e:
            # Poly Haven packs metal/rough as separate or combined; rough is read from G in three (glTF convention)
            img = next(n.image for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and ('rough' in n.image.name.lower() or 'metal' in n.image.name.lower()))
            e['ormChannel'] = 'G' if 'metal' in img.name.lower() else 'R'
        e['roughness'] = round(bs.inputs['Roughness'].default_value, 2) if bs else 0.6
        e['alphaTest'] = 'leaves' in m.name or 'leaf' in m.name
        assets[m.name] = e
    json.dump(assets, open(os.path.join(OUT, 'tex', 'assets.json'), 'w'), indent=1)

    # ------------------------------------------------ atlas groups (lower texel density than before: light only)
    stage('group')
    glass = [o for o in objs if is_glass(o)]
    sheer = [o for o in objs if is_sheer(o) and o not in glass]
    rest = [o for o in objs if o not in glass and o not in sheer]

    def area(o):
        return sum(p.area for p in o.data.polygons)

    def density(o):
        n = o.name
        if n.startswith(('floor', 'bal_floor', 'ceiling', 'bal_slab')) or (n[:1] in 'wp' and n[1:2].isdigit()) or n.startswith(('ws', 'wh', 'bal_wall', 'base')):
            return 64
        return 110

    BUDGET = RES * RES * 0.5
    groups, cur, used = [], [], 0.0
    rest.sort(key=lambda o: (density(o) < 100, bbox(o)[0], bbox(o)[2]))
    for o in rest:
        need = area(o) * density(o) ** 2
        if cur and used + need > BUDGET:
            groups.append(cur); cur, used = [], 0.0
        cur.append(o); used += need
    if cur:
        groups.append(cur)
    state['groups'] = [len(gp) for gp in groups]
    save()

    # ------------------------------------------------ bake irradiance per atlas
    sc.cycles.samples = SPP
    sc.cycles.use_denoising = False
    sc.render.bake.margin = 8
    sc.render.bake.margin_type = 'EXTEND'
    sc.render.bake.use_clear = True
    sc.render.bake.target = 'IMAGE_TEXTURES'
    joined = []
    for gi, gp in enumerate(groups):
        stage(f'atlas {gi + 1}/{len(groups)}: uv')
        select_only(gp, gp[0])
        if len(gp) > 1:
            bpy.ops.object.join()
        ob = vl.objects.active
        ob.name = f'lm_{gi}'
        me = ob.data
        lm = me.uv_layers.new(name='LM')
        me.uv_layers.active = lm
        me.uv_layers['UVMap'].active_render = True
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.003, area_weight=1.0, correct_aspect=True, scale_to_bounds=False)
        bpy.ops.uv.average_islands_scale()
        bpy.ops.uv.pack_islands(rotate=True, margin=0.003)
        bpy.ops.object.mode_set(mode='OBJECT')
        img = bpy.data.images.new(f'lm_{gi}', RES, RES, float_buffer=True, alpha=False)
        added = []
        for m in me.materials:
            if not m:
                continue
            m.use_nodes = True
            t = m.node_tree.nodes.new('ShaderNodeTexImage')
            t.image = img
            m.node_tree.nodes.active = t
            added.append((m, t))
        t0 = time.time()
        stage(f'atlas {gi + 1}/{len(groups)}: bake irradiance')
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'})
        img.filepath_raw = os.path.join(OUT, f'lm_{gi}.exr')
        img.file_format = 'OPEN_EXR'
        img.save()
        for m, t in added:
            m.node_tree.nodes.remove(t)
        me.uv_layers.active = me.uv_layers['UVMap']
        state['atlases'].append(dict(i=gi, objects=len(gp), minutes=round((time.time() - t0) / 60, 1)))
        joined.append(ob)
        save()

    # ------------------------------------------------ glass / sheer: transparent on the web, no lightmap
    stage('glass')
    for nm, grp in (('glass', glass), ('sheer', sheer)):
        if not grp:
            continue
        mm = bpy.data.materials.get(nm + '_web') or bpy.data.materials.new(nm + '_web')
        for o in grp:
            o.data.materials.clear(); o.data.materials.append(mm)
        select_only(grp, grp[0])
        if len(grp) > 1:
            bpy.ops.object.join()
        vl.objects.active.name = nm
        joined.append(vl.objects.active)

    # ------------------------------------------------ export: geometry + material names + both UV sets; textures are added in three.js
    stage('export')
    for o in joined:
        for m in o.data.materials:
            if m and m.use_nodes:
                # strip node trees so the exporter writes plain named materials (three.js rebuilds them from materials.json / assets.json)
                m.use_nodes = False
    select_only(joined, joined[0])
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'walk.glb'), export_format='GLB', use_selection=True,
                              export_texcoords=True, export_normals=True, export_materials='EXPORT', export_apply=False,
                              export_yup=True, export_lights=False, export_cameras=False, export_image_format='NONE')
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'walk_pbr_baked.blend'), copy=True)
    stage('done')
except Exception:
    state['errors'].append(traceback.format_exc()[-3000:])
    stage('failed')
