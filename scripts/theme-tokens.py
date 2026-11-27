"""Run: python scripts/theme-tokens.py   (idempotent; writes src/theme-tokens.css)

Turns the hard-coded colors of monX Coder's stylesheets into CSS variables.

Light values stay exactly what they were (no visual change in the light theme); dark and high-contrast
values are derived per use: background, text or border/shadow.
"""
import colorsys
import io
import json
import re
from pathlib import Path

root = str(Path(__file__).resolve().parent.parent) + '/'
FILES = ['src/styles.css', 'src/ide.css', 'theia/extension/src/browser/style.css']
HEX = re.compile(r'#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b|(?<![-\w])(?:white|black)(?![-\w])')
NAMED = {'white': 'ffffff', 'black': '000000'}
TOKEN = re.compile(r'var\(--mx-(bg|fg|bd)-([0-9a-f]{6}(?:[0-9a-f]{2})?)\)')
tokens = {}   # name -> (role, hex)


def expand(h):
    if h.lower() in NAMED:
        return NAMED[h.lower()]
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


# Well-known editor palettes (values from each theme's published palette):
# Nord (nordtheme.com), Dracula (draculatheme.com), One Dark (Atom / One Dark Pro), Catppuccin Mocha and Latte
# (github.com/catppuccin/catppuccin), Solarized (ethanschoonover.com/solarized), Tokyo Night
# (github.com/folke/tokyonight.nvim, "night"), Rosé Pine and Rosé Pine Dawn (rosepinetheme.com).
# bg: editor surface, bg2: side bars, sel: selection / hover, fg: text; accents by colour family.
PALETTES = {
    "nord": {"label": "Nord", "note": "Arktik mavi-gri, sakin", "type": "dark",
             "bg": "#2e3440", "bg2": "#3b4252", "sel": "#434c5e", "fg": "#d8dee9",
             "accents": {"blue": "#81a1c1", "cyan": "#88c0d0", "green": "#a3be8c", "yellow": "#ebcb8b",
                         "orange": "#d08770", "red": "#bf616a", "purple": "#b48ead"}},
    "dracula": {"label": "Dracula", "note": "Koyu mor zemin, canlı renkler", "type": "dark",
                "bg": "#282a36", "bg2": "#21222c", "sel": "#44475a", "fg": "#f8f8f2",
                "accents": {"blue": "#bd93f9", "cyan": "#8be9fd", "green": "#50fa7b", "yellow": "#f1fa8c",
                            "orange": "#ffb86c", "red": "#ff5555", "purple": "#ff79c6"}},
    "onedark": {"label": "One Dark", "note": "Atom'un klasik koyu teması", "type": "dark",
                "bg": "#282c34", "bg2": "#21252b", "sel": "#3e4451", "fg": "#abb2bf",
                "accents": {"blue": "#61afef", "cyan": "#56b6c2", "green": "#98c379", "yellow": "#e5c07b",
                            "orange": "#d19a66", "red": "#e06c75", "purple": "#c678dd"}},
    "mocha": {"label": "Catppuccin Mocha", "note": "Yumuşak pastel, koyu", "type": "dark",
              "bg": "#1e1e2e", "bg2": "#181825", "sel": "#313244", "fg": "#cdd6f4",
              "accents": {"blue": "#89b4fa", "cyan": "#94e2d5", "green": "#a6e3a1", "yellow": "#f9e2af",
                          "orange": "#fab387", "red": "#f38ba8", "purple": "#cba6f7"}},
    "tokyonight": {"label": "Tokyo Night", "note": "Gece mavisi, mor-mavi geçişler", "type": "dark",
                   "bg": "#1a1b26", "bg2": "#16161e", "sel": "#283457", "fg": "#c0caf5",
                   "accents": {"blue": "#7aa2f7", "cyan": "#7dcfff", "green": "#9ece6a", "yellow": "#e0af68",
                               "orange": "#ff9e64", "red": "#f7768e", "purple": "#bb9af7"}},
    "rosepine": {"label": "Rosé Pine", "note": "Koyu mor zemin, gül ve iris tonları", "type": "dark",
                 "bg": "#191724", "bg2": "#1f1d2e", "sel": "#26233a", "fg": "#e0def4",
                 "accents": {"blue": "#c4a7e7", "cyan": "#9ccfd8", "green": "#3e8fb0", "yellow": "#f6c177",
                             "orange": "#ebbcba", "red": "#eb6f92", "purple": "#c4a7e7"}},
    "rosepine-dawn": {"label": "Rosé Pine Dawn", "note": "Krem-pembe, yumuşak açık tema", "type": "light",
                      "bg": "#faf4ed", "bg2": "#fffaf3", "sel": "#f2e9e1", "fg": "#575279",
                      "accents": {"blue": "#907aa9", "cyan": "#56949f", "green": "#286983", "yellow": "#ea9d34",
                                  "orange": "#d7827e", "red": "#b4637a", "purple": "#907aa9"}},
    "latte": {"label": "Catppuccin Latte", "note": "Yumuşak pastel, açık", "type": "light",
              "bg": "#eff1f5", "bg2": "#e6e9ef", "sel": "#ccd0da", "fg": "#4c4f69",
              "accents": {"blue": "#1e66f5", "cyan": "#179299", "green": "#40a02b", "yellow": "#df8e1d",
                          "orange": "#fe640b", "red": "#d20f39", "purple": "#8839ef"}},
    # 27 Nov 2026: VexHub's light layout in SAP Horizon blue (#0070f2, not navy); theme-sapblue.css adds the
    # blue activity bar and the faint blue side and chat columns
    "sapblue": {"label": "SAP Mavisi", "note": "Açık zemin, SAP Fiori arka planı gibi kraliyet mavisi", "type": "light",
                "bg": "#ffffff", "bg2": "#f4f7ff", "sel": "#dfe8ff", "fg": "#1d2d3e",
                "accents": {"blue": "#2456e0", "cyan": "#1a3fae", "green": "#256f3a", "yellow": "#a65300",
                            "orange": "#e76500", "red": "#aa0808", "purple": "#6c32a9"}},
    "solarized-dark": {"label": "Solarized Koyu", "note": "Düşük kontrastlı lacivert", "type": "dark",
                       "bg": "#002b36", "bg2": "#073642", "sel": "#0a4a5a", "fg": "#93a1a1",
                       "accents": {"blue": "#268bd2", "cyan": "#2aa198", "green": "#859900", "yellow": "#b58900",
                                   "orange": "#cb4b16", "red": "#dc322f", "purple": "#6c71c4"}},
    "solarized-light": {"label": "Solarized Açık", "note": "Krem zemin, göz yormaz", "type": "light",
                        "bg": "#fdf6e3", "bg2": "#eee8d5", "sel": "#e4dcc4", "fg": "#586e75",
                        "accents": {"blue": "#268bd2", "cyan": "#2aa198", "green": "#859900", "yellow": "#b58900",
                                    "orange": "#cb4b16", "red": "#dc322f", "purple": "#6c71c4"}},
}


def family(hue_deg):
    """Colour family of an accent of the original (light) design."""
    h = hue_deg % 360
    if h < 20 or h >= 330:
        return "red"
    if h < 45:
        return "orange"
    if h < 70:
        return "yellow"
    if h < 170:
        return "green"
    if h < 200:
        return "cyan"
    if h < 250:
        return "blue"
    return "purple"


def mix(a, b, t):
    """a -> b by t (0..1); a, b are '#rrggbb'."""
    ra, rb = rgb(a.lstrip('#')), rgb(b.lstrip('#'))
    return hexa(*(x + (y - x) * t for x, y in zip(ra, rb)))


def palette_color(spec, role, h):
    """A colour of the original light design in a palette theme. Greys run from the palette's text colour (black)
    to its surface (white); accents take the palette's colour of the same family; pale tints become a faint wash
    of that colour on the surface."""
    alpha = h[6:]
    r, g, b = rgb(h[:6])
    hue, l, s = colorsys.rgb_to_hls(r, g, b)
    accent = spec["accents"][family(hue * 360)]
    if s >= 0.45 and l > 0.85:                                # pale tint (selected rows, info boxes)
        out = mix(spec["bg"], accent, 0.16 if spec["type"] == "dark" else 0.14)
    elif s >= 0.45 and l > 0.12:                              # accent (links, buttons, states)
        out = accent
    elif role == "bd":                                       # grey borders stay visible on the surface
        out = mix(spec["bg"], spec["fg"], min(1.0, (1 - l) * 1.6 + 0.08))
    else:                                                    # greys: text -> surface; the darkest text is fg
        out = mix(spec["fg"], spec["bg"], max(0.0, (l - 0.2) / 0.8))
    return out + alpha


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
css += ['}']
for pid, spec in PALETTES.items():
    css += [f':root[data-monx-theme="{pid}"] {{']
    css += [f'  {n}: {palette_color(spec, *tokens[n])};' for n in names]
    css += ['}']
css += ['']
io.open(root + 'src/theme-tokens.css', 'w', encoding='utf-8', newline='\n').write('\n'.join(css))

# The same palettes for Theia and its Monaco editor (registered as VS Code-style themes)
ts = ['// Generated by scripts/theme-tokens.py from its PALETTES; edit there, then run the script.',
      'export type Palette = { label: string; note: string; type: "dark" | "light"; bg: string; bg2: string; sel: string;',
      '  fg: string; accents: Record<"blue" | "cyan" | "green" | "yellow" | "orange" | "red" | "purple", string> };',
      'export const PALETTES: Record<string, Palette> = ' + json.dumps(PALETTES, ensure_ascii=False, indent=2) + ';',
      '']
io.open(root + 'src/theme-palettes.ts', 'w', encoding='utf-8', newline='\n').write('\n'.join(ts))
print(len(names), 'tokens,', len(PALETTES), 'palettes')
