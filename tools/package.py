#!/usr/bin/env python3
"""Build the upload for itch.io (or any host that wants an HTML5 game as a zip).

    python3 tools/package.py

Writes dist/mind-the-jam-html5.zip with index.html at the top level and only the files the game
needs to run: no tools, no README, no listing artwork. The zip is reproducible: the same sources
always give byte-for-byte the same file.
"""
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'dist' / 'mind-the-jam-html5.zip'

# Everything the running game loads. Share images and README screenshots are left out.
INCLUDE = ['index.html', 'manifest.webmanifest', 'css', 'js', 'assets/fonts', 'assets/icon.svg',
           'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png']


def files():
    for entry in INCLUDE:
        path = ROOT / entry
        if path.is_dir():
            yield from sorted(p for p in path.rglob('*') if p.is_file() and not p.name.startswith('.'))
        else:
            yield path


def main():
    OUT.parent.mkdir(exist_ok=True)
    total = 0
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path in files():
            name = path.relative_to(ROOT).as_posix()
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))  # fixed, for reproducibility
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            data = path.read_bytes()
            total += len(data)
            z.writestr(info, data)
        count = len(z.namelist())
    assert 'index.html' in zipfile.ZipFile(OUT).namelist(), 'index.html must be at the top level'
    print(f'{OUT.relative_to(ROOT)}: {count} files, {total / 1024:.0f} KB unpacked, {OUT.stat().st_size / 1024:.0f} KB zipped')


if __name__ == '__main__':
    main()
