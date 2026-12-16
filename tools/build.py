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
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#2E343B">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="apple-mobile-web-app-title" content="Caderno">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">
<style>#openFull{display:none!important}</style>
</head>
<body>
"""
out = head + body + "\n</body>\n</html>\n"
(root / "public" / "index.html").write_text(out, encoding="utf-8")
print("public/index.html gerado:", len(out), "bytes")
