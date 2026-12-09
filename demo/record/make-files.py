"""Creates the demo files (realistic names and sizes, valid content) in demo/assets/files/.

The app shows names and the storage used, not file contents, so the PDFs are simple:
one page with a title and a picture rendered by ffmpeg, which gives them a realistic size.
"""
import subprocess
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "assets" / "files"
OUT.mkdir(parents=True, exist_ok=True)


def jpeg(seed: int, size: str) -> bytes:
    """A deterministic test-pattern picture from ffmpeg."""
    return subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=1",
         "-vf", f"hue=h={seed * 40},noise=alls=12:allf=u", "-frames:v", "1", "-q:v", "2", "-f", "mjpeg", "-"],
        check=True, capture_output=True).stdout


def pdf(path: Path, title: str, img: bytes, w: int, h: int) -> None:
    """A minimal valid one-page PDF: a title and a picture."""
    text = f"BT /F1 28 Tf 50 760 Td ({title}) Tj ET q 500 0 0 375 50 340 cm /Im1 Do Q".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> /XObject << /Im1 6 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(text) + text + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB "
        b"/BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n" % (w, h, len(img))
        + img + b"\nendstream",
    ]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    path.write_bytes(out)


pdf(OUT / "Q3-report.pdf", "Q3 Report", jpeg(1, "3200x2400"), 3200, 2400)
pdf(OUT / "Q4-summary.pdf", "Q4 Summary", jpeg(4, "4000x3000"), 4000, 3000)

rows = ["month,category,planned_eur,actual_eur"]
cats = ["Cloud hosting", "Domains", "Software", "Hardware", "Training"]
for m in range(1, 13):
    for i, c in enumerate(cats):
        planned = 40 + 25 * i + (m % 3) * 5
        rows.append(f"2026-{m:02d},{c},{planned},{planned - (m + i) % 7}")
(OUT / "budget-2026.csv").write_text("\n".join(rows) + "\n")

(OUT / "old-notes.txt").write_text(
    "Meeting notes (draft)\n\n- Move file storage to S3\n- Add Google sign-in\n- Write the README\n"
)

for f in sorted(OUT.iterdir()):
    print(f"{f.name:18} {f.stat().st_size / 1024 / 1024:6.2f} MB")
