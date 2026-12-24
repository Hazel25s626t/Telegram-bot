"""Makes the test documents. They describe an invented business and are marked SPECIMEN on every page.

Needs: pip install reportlab pillow
"""
import json, random, subprocess, pathlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib import pdfencrypt

here = pathlib.Path(__file__).parent
out = here / 'fixtures'; out.mkdir(exist_ok=True)
data = json.loads(subprocess.check_output(['node', '--input-type=module', '-e',
    f"import {{UDYAM_LINES,GST_LINES}} from '{(here / 'fixtures.mjs').as_uri()}';console.log(JSON.stringify({{udyam:UDYAM_LINES,gst:GST_LINES}}))"]))
MARK = 'SPECIMEN FOR SOFTWARE TESTING - NOT A REAL CERTIFICATE'

def pdf(name, lines, **kw):
    c = canvas.Canvas(str(out / name), pagesize=A4, invariant=1, **kw)
    c.setTitle(MARK); c.setFont('Helvetica-Bold', 9); c.drawString(40, 815, MARK)
    y = 780
    for ln in lines:
        cells = ln if isinstance(ln, list) else [ln]
        c.setFont('Helvetica', 9 if isinstance(ln, list) else 11)
        x = 40
        for i, cell in enumerate(cells):
            c.drawString(x, y, cell); x += max(130, c.stringWidth(cell, 'Helvetica', 9) + 24)
        y -= 24
    c.drawString(40, 30, MARK); c.save()

pdf('specimen-udyam.pdf', data['udyam'])
pdf('specimen-protected.pdf', data['gst'], encrypt=pdfencrypt.StandardEncryption('test-1234', canPrint=1))

random.seed(4)
F = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
im = Image.new('L', (1240, 1500), 248); d = ImageDraw.Draw(im)
d.text((70, 40), MARK, font=ImageFont.truetype(F, 22), fill=70)
y = 110
for ln in data['gst']:
    x = 70
    for cell in (ln if isinstance(ln, list) else [ln]):
        f = ImageFont.truetype(F, 24); d.text((x, y), cell, font=f, fill=30); x += max(60, d.textlength(cell, font=f) + 45)
    y += 58
im = im.rotate(0.5, fillcolor=248, resample=Image.BICUBIC).filter(ImageFilter.GaussianBlur(0.6))
px = im.load()
for _ in range(9000): px[random.randrange(1240), random.randrange(1500)] = random.randrange(120, 230)
im.save(out / 'specimen-gst-scan.jpg', quality=72)
im.convert('RGB').save(out / 'specimen-gst-scan.pdf', resolution=150)     # a PDF with no text layer
