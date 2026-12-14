from playwright.sync_api import sync_playwright
import time, base64
with sync_playwright() as p:
    b=p.chromium.launch()
    A=b.new_context(viewport={"width":1300,"height":1100}, accept_downloads=True); pa=A.new_page(); logs=[]
    pa.on("pageerror", lambda e: logs.append("A PAGEERROR: "+str(e)))
    pa.on("console", lambda m: logs.append("A CONSOLE: "+m.text) if m.type=="error" else None)
    pa.goto("http://127.0.0.1:8788/"); pa.wait_for_timeout(3000)
    print('pill:', pa.inner_text('#savePill'))
    # create a season via the form if none
    if pa.locator('#newSeasonBtn').is_visible():
        pa.click('#newSeasonBtn'); pa.wait_for_timeout(500)
        print(pa.evaluate("[...document.querySelectorAll('#modalRoot input, #modalRoot select')].map(e=>e.id||e.name||e.dataset.k).slice(0,12).join(',')"))
    pa.screenshot(path='test/a1.png')
    print("\n".join(logs) or 'no errors')
    b.close()
