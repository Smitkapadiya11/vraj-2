"""Bake sky visibility around the plot (soft, large-scale ambient occlusion between the towers) -> public/tex/skyvis.png
76 x 76 x 20 voxels of 3 m, slices stacked vertically; R,G = open direction x,z; B = share of the sky that is visible."""
import json, os, subprocess, numpy as np, cv2
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = json.load(open(R + '/src/data/site.json')); C = json.load(open(R + '/src/data/context.json'))
rows = [(b['rect'][0], b['rect'][1], -b['rect'][3], -b['rect'][2], 46.5) for b in S['blocks']]
for r in C:
    x, z = r[0][0::2], r[0][1::2]
    if r[1] > 5 and max(abs(sum(x) / len(x)), abs(sum(z) / len(z))) < 320 and r[5] != 1: rows.append((min(x), max(x), min(z), max(z), r[1]))   # Fourteen Point slides away in the overview, so it casts no ambient shade
open('/tmp/boxes.txt', 'w').write('\n'.join(' '.join('%.2f' % v for v in r) for r in rows))
subprocess.check_call(['gcc', '-O3', '-march=native', '-ffast-math', '-o', '/tmp/skyvis', R + '/scripts/skyvis.c', '-lm'])
a = np.frombuffer(subprocess.check_output(['/tmp/skyvis', '/tmp/boxes.txt']), np.uint8).reshape(20 * 76, 76, 3)
cv2.imwrite(R + '/public/tex/skyvis.png', a[..., ::-1], [cv2.IMWRITE_PNG_COMPRESSION, 9]); print(len(rows), os.path.getsize(R + '/public/tex/skyvis.png') // 1024, 'KB')
