"""Download Deepy sprite sheets from the original dsh-claude-style repo (not redistributed here)."""
from pathlib import Path
from urllib.request import urlopen

BASE = 'https://raw.githubusercontent.com/Nwflower/dsh-claude-style/adaddcb7a15ea4e74107cd831833365b735d4cfa/packages/assets/src/mascot/deepy/'
NAMES = ('idle', 'idle-look', 'idle-spout', 'thinking', 'typing', 'music', 'conducting', 'building', 'error', 'happy', 'notification', 'compacting', 'sleeping', 'waking', 'poke-left', 'poke-right', 'tickle', 'drag')

out = Path(__file__).parent / 'sheets'
out.mkdir(exist_ok=True)
for name in NAMES:
    with urlopen(BASE + name + '.png', timeout=30) as r:
        (out / f'{name}.png').write_bytes(r.read())
    print('fetched', name)
print('Done. Now run: python deepy/build.py')
