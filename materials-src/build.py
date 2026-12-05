"""Сборка PDF гайдов из HTML-исходников.

    python3 materials-src/build.py            # версия B (otnosheniya-b.pdf)
    python3 materials-src/build.py a b        # обе версии; A перезапишет действующий гайд основного бота

Нужен playwright (pip install playwright) и Chrome/Chromium.
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent
BOT_B = "YanaOtnosheniyaBot"  # юзернейм бота «Отношения» без @

JOBS = {
    "a": ("otnosheniya.html", "va", "../materials/otnosheniya.pdf"),
    "b": ("otnosheniya.html", "vb", "../materials/otnosheniya-b.pdf"),
}


def build(keys):
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome")
        except Exception:
            browser = p.chromium.launch()
        page = browser.new_page()
        for key in keys:
            src, cls, out = JOBS[key]
            page.goto((ROOT / src).as_uri())
            page.evaluate(
                """([cls, bot]) => {
                    document.body.className = cls;
                    document.querySelectorAll('a[href*="__BOT_B__"]').forEach(a => a.href = a.href.replace('__BOT_B__', bot));
                }""",
                [cls, BOT_B],
            )
            page.evaluate("document.fonts.ready")
            page.pdf(path=str((ROOT / out).resolve()), format="A4", print_background=True, prefer_css_page_size=True)
            print("ok", out)
        browser.close()


if __name__ == "__main__":
    build(sys.argv[1:] or ["b"])
