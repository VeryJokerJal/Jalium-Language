"""Compare two independent Jalium.UI runs and one or more JUI1 backend runs.

Requires Pillow. The first device supplies the actual.png and delta.png sheets.
All devices must consume byte-identical replay packets and Wasm reference frames.
"""
from pathlib import Path
from hashlib import sha256
import argparse
import json
from PIL import Image, ImageChops

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("reference", type=Path)
parser.add_argument("repeat", type=Path)
parser.add_argument("runs", nargs="+", metavar="LABEL=DIRECTORY")
parser.add_argument("--source", help="Reference tree revision for provenance")
parser.add_argument("--library", action="append", default=[], type=Path)
args = parser.parse_args()
args.output.mkdir(exist_ok=True, parents=True)
names = ["bars", "Gaussian 12", "Box 12", "Frosted 12", "invert", "grayscale",
         "red tint 50%", "transparent", "glass", "Gaussian 12 sigma 2", "sepia",
         "hue 90", "filter chain", "point light", "superellipse 4", "dispersion 0.6",
         "two fused panels", "blue tint 60% opacity 35%"]
size = (320, 200)
length = size[0] * size[1] * 4
sheets = {k: Image.new("RGB", (3 * size[0], 6 * size[1])) for k in ("reference", "actual", "delta")}


def digest(path):
    h = sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def position(i):
    return (i % 3 * size[0], i // 3 * size[1])


def rgb(raw):
    assert len(raw) == length
    return Image.frombytes("RGBA", size, raw).convert("RGB")


def errors(delta):
    hist = delta.histogram()
    bins = [sum(hist[k::256]) for k in range(256)]
    n = sum(bins)
    acc = 0
    for p95, count in enumerate(bins):
        acc += count
        if acc * 20 >= 19 * n:
            break
    return dict(mae=round(sum(i * v for i, v in enumerate(bins)) / n, 5), p95=p95,
                peak=max(i for i, v in enumerate(bins) if v), above8=round(sum(bins[9:]) / n, 6))


assert args.reference.resolve() != args.repeat.resolve()
reference = []
for i in range(len(names)):
    name = f"reference-{i}.rgba"
    raw = (args.reference / name).read_bytes()
    assert raw == (args.repeat / name).read_bytes(), "Non-repeatable reference " + name
    reference.append(rgb(raw))
    sheets["reference"].paste(reference[-1], position(i))
report = dict(referenceSource=args.source, librarySHA256={p.name: digest(p) for p in args.library},
              referenceSize=size, repeatExact=True, deltaAmplification=4,
              comparison="Reference rows use absolute RGB byte error. Backend rows use RGBA against fresh full Wasm.",
              devices={})
for k, run in enumerate(args.runs):
    label, directory = run.split("=", 1)
    assert label and label not in report["devices"]
    root = Path(directory)
    cases = json.loads((root / "cases.json").read_bytes())
    diffs = json.loads((root / "differences.json").read_bytes())
    hashes = {name: digest(root / name) for name in ("frames.bin", "cases.json", "expected.rgba")}
    if k == 0:
        report.update(inputsSHA256=hashes, frames=len(cases), unchanged=sum(
            not (w and h) for _, _, w, h in (c["damage"] for c in cases)), partial=sum(
            0 < c["damage"][2] * c["damage"][3] < c["pw"] * c["ph"] for c in cases), montageSource=label)
        paths = [("Wasm", "expected.rgba"), (label, "device.rgba")]
    else:
        assert hashes == report["inputsSHA256"]
        paths = [(label, "device.rgba")]
    assert [d["name"] for d in diffs] == [c["name"] for c in cases]
    for device, path in paths:
        rows = []
        with (root / path).open("rb") as stream:
            for i, name in enumerate(names):
                assert cases[i]["name"] == f"reference-{i}"
                image = rgb(stream.read(length))
                delta = ImageChops.difference(image, reference[i])
                rows.append({"scene": name, **errors(delta)})
                if device == report["montageSource"]:
                    sheets["actual"].paste(image, position(i))
                    sheets["delta"].paste(delta.point(lambda v: min(255, v * 4)), position(i))
            assert (root / path).stat().st_size == sum(4 * c["pw"] * c["ph"] for c in cases)
        report["devices"][device] = dict(sha256=digest(root / path), referenceRGB=rows)
        if device != "Wasm":
            report["devices"][device]["vsWasmRGBA"] = dict(
                worstFrameMean=max(d["mae"] for d in diffs), peak=max(d["max"] for d in diffs),
                maxFractionAbove3=max(d["above3"] for d in diffs))
        print(device, "reference MAE per scene", " ".join("%.2f" % row["mae"] for row in rows))
for name, image in sheets.items():
    image.save(args.output / (name + ".png"))
(args.output / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
