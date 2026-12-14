#!/usr/bin/env python3
"""Gera public/index.html a partir da página do Caderno do Treinador publicada no Claude.

Uso:  python3 tools/build.py caderno-do-treinador.html
A mesma página corre nos dois sítios; aqui só se acrescenta a ligação ao Cloudflare (claude-shim.js)
e se escondem os elementos que só fazem sentido dentro do Claude.
"""
import sys, re, pathlib

src = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
root = pathlib.Path(__file__).resolve().parent.parent

# a página do Claude começa em <title>; os artefactos acrescentam o resto do documento
i = src.find("<title>")
if i < 0: sys.exit("Não encontrei <title> na página")
body = src[i:]
body = re.sub(r"</body>\s*</html>\s*$", "", body.rstrip())

# a ligação ao armazenamento tem de existir antes do código principal
main = body.find('<script>\n(() => {\n"use strict";')
if main < 0: sys.exit("Não encontrei o script principal")
body = body[:main] + '<script src="/claude-shim.js"></script>\n' + body[main:]

head = """<!doctype html>
<html lang="pt-PT">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='12' fill='%232E343B'/%3E%3Cpath d='M18 14h28v36H18z' fill='%23F2F4F6'/%3E%3Cpath d='M24 24h16M24 32h16M24 40h10' stroke='%232E343B' stroke-width='3'/%3E%3C/svg%3E">
<style>#openFull{display:none!important}</style>
</head>
<body>
"""
out = head + body + "\n</body>\n</html>\n"
(root / "public" / "index.html").write_text(out, encoding="utf-8")
print("public/index.html gerado:", len(out), "bytes")
