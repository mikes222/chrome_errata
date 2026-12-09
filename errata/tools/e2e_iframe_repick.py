"""
Selenium e2e regression:
  1) plain page pick → save → pick again (editor must be visible, not display:none)
  2) iframe dialog pick → save → pick same text again

Uses the content-script e2e bridge (window postMessage source=errata-e2e) and
data-tc-dbg-* attributes published by picker.js.

Prereqs (Windows):
  pip install "selenium>=4.34"
  Chrome / Chrome for Testing available to Selenium Manager

Run from errata/:
  python tools\\e2e_iframe_repick.py

Or from repo root:
  python errata\\tools\\e2e_iframe_repick.py

Note: Chrome 137+ ignores --load-extension on branded builds. This harness uses
WebDriver BiDi webextension install instead.
"""
from __future__ import annotations

import http.server
import threading
import time
import traceback
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.support.ui import WebDriverWait

TOOLS = Path(__file__).resolve().parent
ERRATA = str(TOOLS.parent)


def start_server():
    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(TOOLS), **kwargs)

        def log_message(self, fmt, *args):
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    port = httpd.server_address[1]
    return httpd, f"http://127.0.0.1:{port}/dialog-iframe-fixture.html"


def build_driver():
    opts = Options()
    opts.enable_bidi = True
    opts.enable_webextensions = True
    opts.add_argument("--enable-unsafe-extension-debugging")
    opts.add_argument("--remote-debugging-pipe")
    opts.add_argument("--no-first-run")
    opts.add_argument("--no-default-browser-check")
    opts.add_argument("--disable-search-engine-choice-screen")
    driver = webdriver.Chrome(options=opts)
    driver.set_window_size(1100, 900)
    # Chrome 137+ removed --load-extension for branded builds; BiDi install works.
    if hasattr(driver, "install_web_extension"):
        driver.install_web_extension(ERRATA)
    else:
        driver.webextension.install(ERRATA)
    time.sleep(0.5)
    return driver


def e2e_start(driver):
    driver.switch_to.default_content()
    driver.execute_script(
        """
        window.postMessage({ source: 'errata-e2e', type: 'start' }, '*');
        for (const sel of ['#child', '#child-srcdoc']) {
          const f = document.querySelector(sel);
          if (f && f.contentWindow) {
            f.contentWindow.postMessage({ source: 'errata-e2e', type: 'start' }, '*');
          }
        }
        """
    )
    time.sleep(0.3)


def top_panel_open(driver) -> bool:
    driver.switch_to.default_content()
    return driver.execute_script(
        """
        const d = document.getElementById('tc-editor');
        if (!d || !d.open) return false;
        // display:none with .open was the plain-page second-open bug
        return d.style.display !== 'none';
        """
    )


def panel_debug(driver):
    driver.switch_to.default_content()
    return driver.execute_script(
        """
        const d = document.getElementById('tc-editor');
        return d ? { open: !!d.open, display: d.style.display } : null;
        """
    )


def click_plain_em(driver):
    driver.switch_to.default_content()
    em = WebDriverWait(driver, 5).until(
        lambda d: d.find_element(By.CSS_SELECTOR, "body > p em")
    )
    ActionChains(driver).move_to_element(em).pause(0.05).click().perform()
    driver.execute_script(
        """
        const s = document.querySelector('body > p em');
        const r = s.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        for (const type of ['mousemove', 'mousedown', 'mouseup', 'click']) {
          s.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, view: window, clientX: x, clientY: y
          }));
        }
        """
    )


def read_tc(driver, frame="top"):
    if frame == "top":
        driver.switch_to.default_content()
        return driver.execute_script(
            """
            const el = document.documentElement;
            return {
              picking: el.getAttribute('data-tc-dbg-picking'),
              paused: el.getAttribute('data-tc-dbg-paused'),
              editor: el.getAttribute('data-tc-dbg-editor'),
              panel: el.getAttribute('data-tc-dbg-panel'),
              clicks: el.getAttribute('data-tc-dbg-clicks'),
              last: el.getAttribute('data-tc-dbg-last'),
            };
            """
        )
    driver.switch_to.default_content()
    driver.switch_to.frame(driver.find_element(By.CSS_SELECTOR, "#child"))
    out = driver.execute_script(
        """
        const el = document.documentElement;
        return {
          picking: el.getAttribute('data-tc-dbg-picking'),
          paused: el.getAttribute('data-tc-dbg-paused'),
          editor: el.getAttribute('data-tc-dbg-editor'),
          panel: el.getAttribute('data-tc-dbg-panel'),
          clicks: el.getAttribute('data-tc-dbg-clicks'),
          last: el.getAttribute('data-tc-dbg-last'),
        };
        """
    )
    driver.switch_to.default_content()
    return out


def open_iframe_dialog(driver):
    """Open via JS — pick mode swallows real clicks on the Open button."""
    driver.switch_to.default_content()
    driver.switch_to.frame(driver.find_element(By.CSS_SELECTOR, "#child"))
    driver.execute_script(
        """
        const d = document.getElementById('d');
        if (d && !d.open) d.showModal();
        """
    )
    WebDriverWait(driver, 5).until(
        lambda d: d.execute_script(
            "return !!(document.getElementById('d') && document.getElementById('d').open)"
        )
    )
    driver.switch_to.default_content()


def click_dialog_strong(driver):
    driver.switch_to.default_content()
    driver.switch_to.frame(driver.find_element(By.CSS_SELECTOR, "#child"))
    WebDriverWait(driver, 5).until(
        lambda d: d.execute_script(
            "const s=document.querySelector('dialog#d strong');"
            "return !!(s && document.getElementById('d').open);"
        )
    )
    # Prefer a real mouse click; fall back to synthesized events at element center.
    info = driver.execute_script(
        """
        const s = document.querySelector('dialog#d strong');
        const r = s.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const stack = document.elementsFromPoint(x, y).map(el => el.tagName);
        return {x, y, stack, text: s.textContent};
        """
    )
    print("click target", info)
    strong = driver.find_element(By.CSS_SELECTOR, "dialog#d strong")
    try:
        ActionChains(driver).move_to_element(strong).pause(0.05).click().perform()
    except Exception as e:
        print("ActionChains click failed", e)
    # Also dispatch in-page events (shared with content-script listeners).
    driver.execute_script(
        """
        const s = document.querySelector('dialog#d strong');
        const r = s.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        for (const type of ['mousemove', 'mousedown', 'mouseup', 'click']) {
          s.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, view: window, clientX: x, clientY: y
          }));
        }
        """
    )
    driver.switch_to.default_content()


def save_top_editor(driver):
    driver.switch_to.default_content()
    WebDriverWait(driver, 5).until(lambda d: top_panel_open(d))
    ok = driver.execute_script(
        """
        const d = document.getElementById('tc-editor');
        const host = d && d.querySelector('[data-tc-editor-host]');
        const btn = host && host.shadowRoot && host.shadowRoot.querySelector('button.save');
        if (!btn) return false;
        btn.click();
        return true;
        """
    )
    if not ok:
        raise RuntimeError("Save button not found in #tc-editor")
    WebDriverWait(driver, 15).until(lambda d: not top_panel_open(d))


def main():
    httpd, url = start_server()
    driver = None
    try:
        driver = build_driver()
        driver.get(url)
        # Content scripts inject at document_idle but only create #tc-root on start.
        time.sleep(1.5)
        e2e_start(driver)
        WebDriverWait(driver, 10).until(
            lambda d: read_tc(d, "top").get("picking") == "1"
        )
        print("state after start", read_tc(driver, "top"), panel_debug(driver))

        # --- Plain page: pick → save → pick again ---
        click_plain_em(driver)
        WebDriverWait(driver, 8).until(lambda d: top_panel_open(d))
        print("OK plain first open", panel_debug(driver), read_tc(driver, "top"))

        save_top_editor(driver)
        time.sleep(0.5)
        closed = panel_debug(driver)
        print("OK plain save/close", closed, read_tc(driver, "top"))
        if closed and closed.get("display") == "none":
            raise AssertionError(
                "after save, #tc-editor must not keep inline display:none: " + str(closed)
            )

        click_plain_em(driver)
        WebDriverWait(driver, 6).until(lambda d: top_panel_open(d))
        second = panel_debug(driver)
        print("OK plain second open", second, read_tc(driver, "top"))
        if not second or not second.get("open") or second.get("display") == "none":
            raise AssertionError("plain second open not visible: " + str(second))

        # Dismiss for iframe scenario (force-close; cancel click can race pick mode)
        driver.execute_script(
            """
            const d = document.getElementById('tc-editor');
            if (d && d.open) d.close();
            window.postMessage({ source: 'errata-e2e', type: 'start' }, '*');
            """
        )
        time.sleep(0.3)
        # Ensure closed for the open-check helper (start may reopen picking only).
        driver.execute_script(
            """
            const d = document.getElementById('tc-editor');
            if (d) { try { if (d.open) d.close(); } catch (e) {} d.style.display = ''; }
            """
        )
        # --- Iframe dialog: pick → save → pick same text ---
        open_iframe_dialog(driver)
        e2e_start(driver)
        WebDriverWait(driver, 8).until(
            lambda d: read_tc(d, "child").get("picking") == "1"
        )

        click_dialog_strong(driver)
        WebDriverWait(driver, 8).until(lambda d: top_panel_open(d))
        print("OK iframe first editor open", read_tc(driver, "top"), read_tc(driver, "child"))

        save_top_editor(driver)
        time.sleep(0.5)
        print("OK iframe first save/close", read_tc(driver, "top"), read_tc(driver, "child"))

        click_dialog_strong(driver)
        WebDriverWait(driver, 6).until(lambda d: top_panel_open(d))
        print("OK iframe second editor open", read_tc(driver, "top"), read_tc(driver, "child"))
        print("VERIFY_OK e2e iframe-repick")
        return 0
    except Exception:
        traceback.print_exc()
        if driver:
            try:
                print("FAIL state", read_tc(driver, "top"), read_tc(driver, "child"))
                print("FAIL panel", panel_debug(driver))
            except Exception:
                pass
        return 1
    finally:
        if driver:
            driver.quit()
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
