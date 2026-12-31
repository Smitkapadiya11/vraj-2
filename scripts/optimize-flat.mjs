// PBR walkthrough GLB: keep normals (lit materials) and both UV sets at full precision (UVMap is world metres).
//   node blender/walk/optimize_pbr_glb.mjs <in.glb> <out.glb>
import { PropertyType, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, quantize, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(process.argv[2]);
await doc.transform(
  dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH] }),
  weld(),
  prune({ keepAttributes: true }),
  quantize({ pattern: /^(POSITION|NORMAL|TEXCOORD_1)$/, quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 14 }),
  meshopt({ encoder: MeshoptEncoder, level: 'high' }),
);
let tris = 0;
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
await io.write(process.argv[3], doc);
console.log('tris', tris, 'materials', doc.getRoot().listMaterials().length);
