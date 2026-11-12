"""Run: python scripts/theme-tokens.py   (idempotent; writes src/theme-tokens.css)

Turns the hard-coded colors of monX Coder's stylesheets into CSS variables.

Light values stay exactly what they were (no visual change in the light theme); dark and high-contrast
values are derived per use: background, text or border/shadow.
"""
import colorsys
import io
import re
from pathlib import Path

root = str(Path(__file__).resolve().parent.parent) + '/'
FILES = ['src/styles.css', 'src/ide.css', 'theia/extension/src/browser/style.css']
HEX = re.compile(r'#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b')
TOKEN = re.compile(r'var\(--mx-(bg|fg|bd)-([0-9a-f]{6}(?:[0-9a-f]{2})?)\)')
tokens = {}   # name -> (role, hex)


def expand(h):
    h = h.lower().lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    return h


def role_of(prop):
    prop = prop.strip().lower()
    if prop.startswith('--'):
        return 'bg'
    if prop in ('color', 'caret-color', 'fill', 'stroke', '-webkit-text-fill-color', 'text-decoration-color'):
        return 'fg'
    if prop.startswith('border') or prop.startswith('outline') or 'shadow' in prop or prop == 'column-rule':
        return 'bd'
    return 'bg'


def convert(text):
    out = []
    for line in text.split('\n'):
        m = re.match(r'^(\s*)([-\w]+)\s*:(.*)$', line)
        if not m or not HEX.search(m.group(3)):
            out.append(line)
            continue
        role = role_of(m.group(2))

        def rep(mm):
            h = expand(mm.group(0))
            name = f'--mx-{role}-{h}'
            tokens[name] = (role, h)
            return f'var({name})'
        out.append(m.group(1) + m.group(2) + ':' + HEX.sub(rep, m.group(3)))
    return '\n'.join(out)


def rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def hexa(r, g, b, alpha=''):
    return '#' + ''.join(f'{round(max(0, min(1, x)) * 255):02x}' for x in (r, g, b)) + alpha


def dark(role, h):
    alpha = h[6:]
    r, g, b = rgb(h[:6])
    hh, l, s = colorsys.rgb_to_hls(r, g, b)
    if role == 'bg':
        nl = 0.10 + (1 - l) * 0.75          # white -> near-black surfaces, tints stay faint
        s = s * (0.55 if l > 0.85 else 0.85)
    elif role == 'fg':
        nl = 0.92 - l * 0.55 if l < 0.5 else 0.35 + (1 - l) * 0.5   # dark text -> light text
        if l > 0.85:
            nl = 0.96                        # white text sits on accent buttons: stays white
        if s > 0.5 and 0.3 < l < 0.7:
            nl = max(nl, 0.68)               # accents (links, brand blue) stay readable
    else:
        nl = 0.22 + (1 - l) * 0.45          # light borders -> subtle dark borders
        s = s * 0.6
    return hexa(*colorsys.hls_to_rgb(hh, nl, s), alpha)


def hc(role, h):
    alpha = h[6:]
    r, g, b = rgb(h[:6])
    hh, l, s = colorsys.rgb_to_hls(r, g, b)
    accent = s > 0.45 and 0.2 < l < 0.8
    if role == 'bg':
        if accent:
            return hexa(*colorsys.hls_to_rgb(hh, 0.22, 1), alpha)
        return '#000000' + alpha
    if role == 'fg':
        return hexa(*colorsys.hls_to_rgb(hh, 0.72, 1)) if accent else '#ffffff'
    return hexa(*colorsys.hls_to_rgb(hh, 0.65, 1)) if accent else '#ffffff' + alpha


for path in FILES:
    p = root + path
    s = io.open(p, encoding='utf-8', newline='').read()
    crlf = '\r\n' in s
    s = convert(s.replace('\r\n', '\n'))
    for role, h in TOKEN.findall(s):          # tokens converted in an earlier run
        tokens[f'--mx-{role}-{h}'] = (role, h)
    if crlf:
        s = s.replace('\n', '\r\n')
    io.open(p, 'w', encoding='utf-8', newline='').write(s)

names = sorted(tokens)
css = ['/*',
       ' * monX Coder colour themes (generated from the original light colours).',
       ' * Light keeps the original values; dark and high contrast are derived per use',
       ' * (bg = surface, fg = text, bd = border/shadow). Selected on <html data-monx-theme>.',
       ' */',
       ':root {']
css += [f'  {n}: #{tokens[n][1]};' for n in names]
css += ['}', ':root[data-monx-theme="dark"] {']
css += [f'  {n}: {dark(*tokens[n])};' for n in names]
css += ['}', ':root[data-monx-theme="hc"] {']
css += [f'  {n}: {hc(*tokens[n])};' for n in names]
css += ['}', '']
io.open(root + 'src/theme-tokens.css', 'w', encoding='utf-8', newline='\n').write('\n'.join(css))
print(len(names), 'tokens')
