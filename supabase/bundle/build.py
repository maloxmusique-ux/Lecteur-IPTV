#!/usr/bin/env python3
"""Fabrique un fichier unique par fonction (supabase/bundle/<nom>.ts) pour
l'editeur du tableau de bord Supabase, qui n'accepte qu'un fichier.
Les modules _shared sont colles dans l'ordre de leurs dependances, les
imports externes (npm:, jsr:) sont regroupes en haut.
Usage : python3 supabase/bundle/build.py"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FUNCS = os.path.join(ROOT, "functions")
OUT = os.path.join(ROOT, "bundle")
IMPORT = re.compile(r'^import\s+(?:type\s+)?(.+?)\s+from\s+"([^"]+)";\s*$', re.M | re.S)

def parse(path):
    src = open(path).read()
    ext, deps = [], []
    def repl(m):
        what, frm = m.group(1), m.group(2)
        if frm.startswith("."):
            deps.append(os.path.normpath(os.path.join(os.path.dirname(path), frm)))
        else:
            ext.append((what.strip(), frm))
        return ""
    body = IMPORT.sub(repl, src)
    # x509.cryptoProvider etc. restent ; seuls les imports sont retires.
    return ext, deps, body.strip() + "\n"

def build(name):
    order, seen = [], set()
    def visit(p):
        if p in seen: return
        seen.add(p)
        _, deps, _ = parse(p)
        for d in deps: visit(d)
        order.append(p)
    visit(os.path.join(FUNCS, name, "index.ts"))
    imports, parts = {}, []
    for p in order:
        ext, _, body = parse(p)
        for what, frm in ext:
            if what.startswith("type "): continue
            imports.setdefault((what, frm), None)
        rel = os.path.relpath(p, FUNCS)
        parts.append(f"// ---- {rel} ----\n{body}")
    # Un meme module externe importe de deux facons : on garde chaque forme.
    head = "\n".join(f'import {w} from "{f}";' for (w, f) in imports
                     if not (w.startswith("type") or w.startswith("{ type")))
    note = (f"// Fichier genere par supabase/bundle/build.py a partir de supabase/functions/{name}.\n"
            "// Ne pas modifier a la main : modifier les sources puis relancer le script.\n")
    open(os.path.join(OUT, f"{name}.ts"), "w").write(note + head + "\n\n" + "\n".join(parts))

names = sys.argv[1:] or sorted(d for d in os.listdir(FUNCS) if not d.startswith("_") and os.path.isdir(os.path.join(FUNCS, d)))
for n in names:
    build(n)
    print("ok", n)
