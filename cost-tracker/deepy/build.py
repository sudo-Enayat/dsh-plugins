import base64
import json
import math
import pathlib
import struct

here = pathlib.Path(__file__).parent
cols, scale = 8, 5
sheets = {
    'idle': (48, [12, 26, 36, 24], 0),
    'idle-look': (68, [11, 11, 37, 39], 0),
    'idle-spout': (64, [8, 17, 39, 33], 0),
    'thinking': (48, [0, 6, 47, 44], 20),
    'typing': (48, [0, 17, 52, 33], 16),
    'music': (32, [2, 10, 48, 40], 0),
    'conducting': (48, [1, 0, 51, 50], 6),
    'building': (48, [2, 0, 50, 50], 0),
    'error': (48, [4, 17, 45, 33], 24),
    'happy': (52, [0, 5, 52, 45], 44),
    'notification': (32, [3, 7, 47, 43], 12),
    'compacting': (56, [2, 14, 46, 36], 20),
    'sleeping': (64, [2, 2, 44, 48], 10),
    'waking': (30, [8, 4, 44, 46], 29),
    'poke-left': (40, [1, 16, 50, 34], 0),
    'poke-right': (40, [8, 16, 44, 34], 0),
    'tickle': (48, [9, 17, 43, 33], 0),
    'drag': (24, [10, 4, 41, 46], 0),
}
missing = [k for k in sheets if not (here / 'sheets' / f'{k}.png').exists()]
data = {}
if missing:
    print('Deepy sheets not found; building without mascot. Run deepy/fetch_sheets.py first.')
else:
    for key, (frames, box, still) in sheets.items():
        png = (here / 'sheets' / f'{key}.png').read_bytes()
        if png[:8] != b'\x89PNG\r\n\x1a\n' or png[12:16] != b'IHDR':
            raise ValueError(f'{key}: expected a PNG')
        width, height = struct.unpack_from('>II', png, 16)
        _, _, w, h = box
        # Raw upstream PNGs are unpadded; upstream's generated sheets add one logical pixel.
        gutter = next((g for g in (0, 1) if (width, height) == (
            cols * (w + 2 * g) * scale, math.ceil(frames / cols) * (h + 2 * g) * scale
        )), None)
        if gutter is None:
            raise ValueError(f'{key}: unexpected sheet size {width}x{height}')
        data[key] = dict(frames=frames, box=box, still=still, gutter=gutter,
                         url='data:image/png;base64,' + base64.b64encode(png).decode('ascii'))
src = (here / 'client.template.js').read_text(encoding='utf-8').replace('__SHEETS__', json.dumps(data))
tracker = (here.parent / 'client.base.js').read_text(encoding='utf-8')
(here.parent / 'client.js').write_text('(() => {\n' + src + '\n' + tracker + '\n})();\n', encoding='utf-8')
