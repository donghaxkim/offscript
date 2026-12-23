# Turns the frames from record.js into mp4 files, at real speed, and draws the pointer.
#   python3 edit.py FRAMES_FOLDER OUTPUT_FOLDER [name ...]
import bisect, json, os, subprocess, sys
from PIL import Image, ImageDraw

FPS, SIZE = 30, 1080

def pointer(k=4):
    """An arrow, drawn large and scaled down so that its edges are smooth."""
    p = [(4, 2), (4, 45), (14.5, 35.5), (21.5, 51.5), (29, 48.2), (22, 32.5), (36, 32.5)]
    im = Image.new('RGBA', (44 * k, 58 * k))
    d = ImageDraw.Draw(im)
    q = [(x * k, y * k) for x, y in p]
    d.polygon(q, fill=(255, 255, 255, 255))
    d.line(q + q[:2], fill=(255, 255, 255, 255), width=7 * k, joint='curve')
    d.polygon(q, fill=(0, 0, 0, 255))
    return im.resize((44, 58), Image.LANCZOS)

def ring(age, k=2):
    """A fading circle for a third of a second after a press."""
    r = 16 + 34 * age
    im = Image.new('RGBA', (120 * k, 120 * k))
    ImageDraw.Draw(im).ellipse([(60 - r) * k, (60 - r) * k, (60 + r) * k, (60 + r) * k], outline=(0, 0, 0, int(190 * (1 - age))), width=5 * k)
    return im.resize((120, 120), Image.LANCZOS)

def frames(folder):
    """Every frame of the film, with the pointer on it, as an RGB image."""
    log = json.load(open(f'{folder}/log.json'))
    times, path, arrow = [f['t'] for f in log['frames']], log['path'], pointer()
    at, presses = [p['t'] for p in path], [p for p in path if p['press']]
    loaded, page = -1, None
    for n in range(int((log['to'] - log['from']) / 1000 * FPS)):
        t = log['from'] + n * 1000 / FPS
        i = max(0, bisect.bisect_right(times, t) - 1)
        if i != loaded:
            page, loaded = Image.open(f"{folder}/{log['frames'][i]['file']}").convert('RGB'), i
            if page.size != (SIZE, SIZE): page = page.resize((SIZE, SIZE), Image.LANCZOS)
        im = page.copy()
        j = max(1, min(len(path) - 1, bisect.bisect_right(at, t)))
        a, b = path[j - 1], path[j]
        k = min(1, max(0, (t - a['t']) / max(1, b['t'] - a['t'])))
        x, y = ((a[c] + (b[c] - a[c]) * k) * log['scale'] for c in 'xy')
        for p in presses:
            if 0 <= t - p['t'] < 330:
                r = ring((t - p['t']) / 330)
                im.paste(r, (int(p['x'] * log['scale']) - 60, int(p['y'] * log['scale']) - 60), r)
        im.paste(arrow, (round(x) - 4, round(y) - 2), arrow)
        yield im

def film(target, images, size=(SIZE, SIZE)):
    out = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{size[0]}x{size[1]}', '-r', str(FPS), '-i', '-',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target], stdin=subprocess.PIPE)
    for im in images: out.stdin.write(im.tobytes())
    out.stdin.close()
    if out.wait(): raise SystemExit('ffmpeg failed')

if __name__ == '__main__':
    source, target, *names = sys.argv[1:]
    for name in names or ['tictactoe', 'snake', 'pizza']:
        film(os.path.join(target, f'{name}.mp4'), frames(os.path.join(source, name)))
