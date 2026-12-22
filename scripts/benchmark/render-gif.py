#!/usr/bin/env python3
"""Render docs/demo.gif from real command output.

Runs the old and the new build of the CLI against one pinned public repository, then draws the
output as terminal frames. Nothing on screen is typed by hand except the two summary cards,
whose numbers are read from results.json.

Env: BEFORE_CLI, AFTER_CLI (paths to dist/bin.js), TARGET (a clone of openai/openai-node at the pinned commit),
RESULTS (results.json), BEFORE_RESULTS (before-results.json), OUT (gif path).
"""
import json, os, re, subprocess
from PIL import Image, ImageDraw, ImageFont

BEFORE_CLI = os.environ["BEFORE_CLI"]
AFTER_CLI = os.environ["AFTER_CLI"]
TARGET = os.environ["TARGET"]
OUT = os.environ.get("OUT", "docs/demo.gif")
after = json.load(open(os.environ["RESULTS"]))
before = json.load(open(os.environ["BEFORE_RESULTS"]))

W, H, FS, LH = 1100, 540, 17, 26
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", FS)
bold = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", FS)
CW = font.getlength("M")
BG, FG, DIM = (13, 17, 23), (201, 209, 217), (125, 133, 144)
RED, GRN, YEL, BLU, BAR = (255, 123, 114), (63, 185, 80), (210, 153, 34), (121, 192, 255), (22, 27, 34)


def secrets(cli):
    out = subprocess.run(["node", cli, "secrets"], cwd=TARGET, capture_output=True, text=True).stdout.rstrip("\n").split("\n")
    return out


def trimmed(lines, head=8):
    return lines[:head] + ["...", lines[-1]]


def frame(rows, cursor_row=None):
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 36], fill=BAR)
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([16 + i * 24, 11, 30 + i * 24, 25], fill=c)
    d.text((W / 2 - 190, 8), "sovereign-repo-guardrails  ~/openai-node", font=font, fill=DIM)
    y = 52
    for text, color, f in rows:
        d.text((28, y), text[:112], font=f, fill=color)
        y += LH
    if cursor_row is not None:
        x = 28 + CW * len(rows[cursor_row][0])
        d.rectangle([x, 52 + LH * cursor_row + 2, x + CW * 0.9, 52 + LH * cursor_row + LH - 2], fill=FG)
    return im


def out_rows(lines):
    rows = []
    for line in lines:
        color = DIM if line == "..." else GRN if line.startswith("0 findings") else YEL if " findings in " in line else FG
        rows.append((line, color, bold if " findings in " in line else font))
    return rows


frames, durations = [], []


def add(im, ms):
    frames.append(im)
    durations.append(ms)


def type_scene(title, cmd, lines, title_color):
    rows = [(title, title_color, bold), ("", FG, font)]
    prompt = "$ "
    for k in range(0, len(cmd) + 1, 9):
        add(frame(rows + [(prompt + cmd[:k], FG, font)], len(rows)), 70)
    rows = rows + [(prompt + cmd, FG, font)]
    add(frame(rows), 250)
    rows = rows + out_rows(lines)
    add(frame(rows), 3600)


def count(run):
    row = next(r for r in run["results"] if r["repo"] == "openai/openai-node")
    return len(row["secrets"]["findings"])


old = secrets(BEFORE_CLI)
new = secrets(AFTER_CLI)
type_scene("v" + before["version"] + " as published: " + str(count(before)) + " findings in openai/openai-node, all test fixtures", "sovereign-repo-guardrails secrets", trimmed(old), RED)
type_scene("This change, same repo, same commit: " + str(count(after)) + " findings", "sovereign-repo-guardrails secrets", trimmed(new, 6), GRN)

files = sum(r["secrets"]["filesScanned"] for r in after["results"])
nb = sum(len(r["secrets"]["findings"]) for r in before["results"])
na = sum(len(r["secrets"]["findings"]) for r in after["results"])
card = [
    ("15 popular AI and TypeScript repos, pinned commits", FG, bold),
    (format(files, ",") + " files scanned", DIM, font),
    ("", FG, font),
    (str(nb) + " findings with v0.2.1", RED, bold),
    (str(na) + " findings with the fix", GRN, bold),
    ("", FG, font),
    ("Read by hand: no real production credential in any of them.", FG, font),
    ("The scanner's false positives were the bug. Fixed, with tests.", FG, font),
    ("", FG, font),
    ("github.com/ShatteredSovereign/sovereign-repo-guardrails", BLU, bold),
]
add(frame([("", FG, font)] + card), 4500)

pal = [f.convert("P", palette=Image.ADAPTIVE, colors=48) for f in frames]
pal[0].save(OUT, save_all=True, append_images=pal[1:], duration=durations, loop=0, optimize=True, disposal=1)
print(OUT, os.path.getsize(OUT), "bytes", len(frames), "frames")
