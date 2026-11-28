#!/usr/bin/env python3
"""How far apart are the game's colours for different kinds of colour vision?

    python3 tools/palette.py

Reads the palette from js/draw.js, simulates protan, deutan and tritan vision (Machado et al.
2009, full and half strength) plus a blue-weak "yellowed lens" filter, and prints the closest
pairs under each, measured in OKLab x100. As a rule of thumb, a pair under about 10 is hard to
tell apart at passenger size; the palette is tuned so that no pair drops below that anywhere.
"""
import itertools, math, pathlib, re

def lin(c):
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def hex2lin(h):
    h = h.lstrip('#')
    return [lin(int(h[i:i + 2], 16)) for i in (0, 2, 4)]

def mat(m, v):
    return [sum(m[i][j] * v[j] for j in range(3)) for i in range(3)]

SIM = {
    'normal': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    'protan': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    'deutan': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    'tritan': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
    'blue-weak': [[1, 0, 0], [0, 0.95, 0], [0, 0, 0.45]],
}
half = lambda m: [[(m[i][j] + (1 if i == j else 0)) / 2 for j in range(3)] for i in range(3)]
SIM['mild protan'] = half(SIM['protan'])
SIM['mild deutan'] = half(SIM['deutan'])

def oklab(rgb):
    r, g, b = [max(0, x) for x in rgb]
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l, m, s = [x ** (1 / 3) for x in (l, m, s)]
    return (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)

def report(pal):
    worst = 999
    for cond, m in SIM.items():
        labs = {k: oklab(mat(m, hex2lin(v))) for k, v in pal.items()}
        pairs = sorted((100 * math.dist(labs[a], labs[b]), f'{a}-{b}') for a, b in itertools.combinations(pal, 2))
        worst = min(worst, pairs[0][0])
        print(f'  {cond:12s} closest pairs: ' + ', '.join(f'{p} {d:4.1f}' for d, p in pairs[:3]))
    print(f'closest pair under any condition: {worst:.1f}')
    return worst

if __name__ == '__main__':
    src = (pathlib.Path(__file__).resolve().parent.parent / 'js' / 'draw.js').read_text()
    block = src[src.index('export const PALETTE'):src.index('export const COVER')]
    pal = {name: hexv for hexv, name in re.findall(r"makePal\('(#[0-9a-fA-F]{6})', '(\w+)'\)", block)}
    print(pal)
    raise SystemExit(0 if report(pal) >= 9 else 1)
