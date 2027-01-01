"""Packs Premiere Helper for the Microsoft Store: python3 helper/store/pack.py <Package/Identity/Name from Partner Center> PremiereHelper.msix

The Store signs the package itself, so this one is unsigned and cannot be installed by hand.
"""
import base64, hashlib, sys, zipfile
from pathlib import Path
from xml.sax.saxutils import quoteattr

here = Path(__file__).resolve().parent
BLOCK = 65536
files = {p.relative_to(here).as_posix(): p.read_bytes() for p in sorted(here.glob('images/*.png'))}
files['PremiereHelper.exe'] = (here.parent.parent / 'public' / 'PremiereHelper.exe').read_bytes()
files['AppxManifest.xml'] = (here / 'AppxManifest.xml').read_bytes().replace(b'Name="{IDENTITY}"', f'Name={quoteattr(sys.argv[1])}'.encode())

blocks = ['<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">']
for name, data in files.items():
    blocks.append(f'<File Name={quoteattr(name.replace("/", chr(92)))} Size="{len(data)}" LfhSize="{30 + len(name)}">')
    blocks += [f'<Block Hash="{base64.b64encode(hashlib.sha256(data[i:i + BLOCK]).digest()).decode()}"/>' for i in range(0, len(data), BLOCK)]
    blocks.append('</File>')
blocks.append('</BlockMap>')
types = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Default Extension="exe" ContentType="application/x-msdownload"/><Default Extension="xml" ContentType="application/vnd.ms-appx.manifest+xml"/><Override PartName="/AppxBlockMap.xml" ContentType="application/vnd.ms-appx.blockmap+xml"/></Types>'''
files['AppxBlockMap.xml'] = ''.join(blocks).encode()
files['[Content_Types].xml'] = types.encode()

with zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_STORED) as package:
    for name, data in files.items():
        package.writestr(zipfile.ZipInfo(name, (2027, 1, 1, 0, 0, 0)), data)
print(f'{sys.argv[2]}: {len(files)} files')
