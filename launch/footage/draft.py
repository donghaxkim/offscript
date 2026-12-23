# Puts together launch/draft-clip.mp4 from the recorded frames and from drawn text panels.
#   python3 draft.py FRAMES_FOLDER TARGET.mp4
#
# The text is real: the source file, what the command prints, and the compiled page. The number of results is counted.
# The panels are plain on purpose. They must not look like a browser, its settings, or anybody's product.
import os, re, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont
from edit import FPS, film, frames

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', '..')
PINK, NAVY, YELLOW, WHITE = (255, 176, 200), (23, 32, 107), (255, 198, 26), (255, 255, 255)
W, H, TOP = 1080, 1080, 140
FONT = '/usr/share/fonts/'
bold = ImageFont.truetype(FONT + 'opentype/inter/InterDisplay-Bold.otf', 52)
def mono(size): return ImageFont.truetype(FONT + 'truetype/dejavu/DejaVuSansMono.ttf', size)

source = open(f'{ROOT}/examples/tictactoe.html').read()
out = os.path.join(tempfile.mkdtemp(), 'out.html')
printed = subprocess.run(['node', 'bin/offscript.js', 'examples/tictactoe.html', '-o', out, '--report'], cwd=ROOT, capture_output=True, text=True, check=True).stderr
page = open(out).read()

def canvas(caption, background):
    im = Image.new('RGB', (W, H), background)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, TOP - 1], fill=NAVY)
    d.text((44, TOP / 2), caption, font=bold, fill=WHITE, anchor='lm')
    return im

KEYWORDS = r'\b(?:const|let|function|return|for|of|if|else|true|false)\b'
def code(d, x, y, line, font):
    """One line of JavaScript with a little colour."""
    for m in re.finditer(r"//.*|'[^']*'|" + KEYWORDS + r"|\s+|\w+|.", line):
        s = m.group()
        colour = (110, 115, 150) if s.startswith('//') else (196, 18, 47) if s[0] == "'" else (22, 66, 200) if re.fullmatch(KEYWORDS, s) else NAVY
        d.text((x, y), s, font=font, fill=colour)
        x += d.textlength(s, font=font)

def show_source(seconds):
    lines = source[source.index('// The empty square that would'):source.index('function newGame')].split('\n')
    font, step = mono(27), 42
    total, n = len(lines) * step + 60, int(seconds * FPS)
    tall = Image.new('RGB', (W, max(total, H)), WHITE)
    d = ImageDraw.Draw(tall)
    for i, line in enumerate(lines): code(d, 44, 30 + i * step, line, font)
    base = canvas('A normal JavaScript app', WHITE)
    for i in range(n):
        k = min(1, max(0, (i / n - .12) / .8)); k = k * k * (3 - 2 * k)
        im = base.copy()
        y = round(k * max(0, total - (H - TOP)))
        im.paste(tall.crop((0, y, W, y + H - TOP)), (0, TOP))
        yield im

def show_command(seconds):
    command = 'node bin/offscript.js examples/tictactoe.html \\\n    -o out.html --report'
    n, typed = int(seconds * FPS), int(1.3 * FPS)
    base = canvas('compiled to only HTML and CSS', NAVY)
    ImageDraw.Draw(base).line([44, TOP, W - 44, TOP], fill=PINK, width=3)
    for i in range(n):
        im = base.copy(); d = ImageDraw.Draw(im)
        text = command[:int(len(command) * min(1, i / typed))]
        d.multiline_text((44, TOP + 60), '$ ' + text, font=mono(33), fill=WHITE, spacing=16)
        if i > typed + 6:
            d.multiline_text((44, TOP + 210), printed.strip().replace(' per event, ', '\n             per event, '), font=mono(26), fill=PINK, spacing=20)
        yield im

def show_game(name, caption, start, seconds, background):
    base, size = canvas(caption, background), H - TOP
    for i, im in enumerate(frames(f'{sys.argv[1]}/{name}')):
        if i < start * FPS: continue
        if i >= (start + seconds) * FPS: break
        if im.getpixel((4, 540)) != background: background = im.getpixel((4, 540)); base = canvas(caption, background)
        full = base.copy()
        full.paste(im.resize((size, size), Image.LANCZOS), ((W - size) // 2, TOP))
        yield full

def show_search(seconds):
    query, n, font, step = '<script', int(seconds * FPS), mono(21), 32
    columns = 78
    body = page[page.index('--pk:min('):]
    rows = [r[i:i + columns] for r in body.split('\n') for i in range(0, max(1, len(r)), columns)][:27]
    base = canvas('What the browser gets', PINK)
    d = ImageDraw.Draw(base)
    for i, r in enumerate(rows): d.text((44, TOP + 130 + i * step), r, font=font, fill=NAVY)
    for i in range(n):
        im = base.copy(); d = ImageDraw.Draw(im)
        q = query[:max(0, min(len(query), (i - 8) // 5))]
        found = page.lower().count(q) if q else None
        d.rectangle([44, TOP + 26, W - 44, TOP + 106], fill=WHITE, outline=NAVY, width=4)
        d.text((66, TOP + 66), 'Search out.html:', font=mono(27), fill=(110, 115, 150), anchor='lm')
        d.text((350, TOP + 66), q, font=mono(34), fill=NAVY, anchor='lm')
        if q: d.text((W - 66, TOP + 66), f'{found} result{"" if found == 1 else "s"}', font=mono(31), fill=(196, 18, 47), anchor='rm')
        yield im

def clip():
    assert page.lower().count('<script') == 0
    yield from show_source(3.4)
    yield from show_command(3.2)
    yield from show_game('tictactoe', 'JavaScript is disabled here', .5, 6.6, PINK)
    yield from show_game('snake', 'A CSS timer moves the snake', 2.0, 3.2, (12, 90, 60))
    yield from show_search(3.4)

if __name__ == '__main__': film(sys.argv[2], clip())
