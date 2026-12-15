"use strict";

const WS_CHILD = 0x40000000;
const WS_VISIBLE = 0x10000000;
const WS_CLIPSIBLINGS = 0x04000000;
const WS_CLIPCHILDREN = 0x02000000;
const GWL_STYLE = -16;
const SWP_NOACTIVATE = 0x0010;
const SWP_SHOWWINDOW = 0x0040;
const SWP_HIDEWINDOW = 0x0080;

/**
 * Child HWND inside the Electron window. mpv draws into it with `--wid`.
 * Returns null when koffi or Win32 rejects the parent (caller plays mpv in its own window).
 */
function createVideoHost(parentBuffer) {
  if (process.platform !== "win32" || !Buffer.isBuffer(parentBuffer) || parentBuffer.length < 4) return null;
  let koffi;
  try {
    koffi = require("koffi");
  } catch {
    return null;
  }

  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const CreateWindowExW = user32.func(
    "void * __stdcall CreateWindowExW(uint32_t, str16, str16, uint32_t, int, int, int, int, void *, void *, void *, void *)"
  );
  const GetWindowLongPtrW = user32.func("intptr_t __stdcall GetWindowLongPtrW(void *, int)");
  const SetWindowLongPtrW = user32.func("intptr_t __stdcall SetWindowLongPtrW(void *, int, intptr_t)");
  const SetWindowPos = user32.func("bool __stdcall SetWindowPos(void *, void *, int, int, int, int, uint32_t)");
  const DestroyWindow = user32.func("bool __stdcall DestroyWindow(void *)");
  const GetModuleHandleW = kernel32.func("void * __stdcall GetModuleHandleW(str16)");

  let parent;
  try {
    parent = koffi.decode(parentBuffer, "void *");
  } catch {
    return null;
  }
  if (!parent) return null;

  try {
    const current = BigInt(GetWindowLongPtrW(parent, GWL_STYLE));
    const clip = BigInt(WS_CLIPCHILDREN);
    if ((current & clip) === 0n) SetWindowLongPtrW(parent, GWL_STYLE, current | clip);
  } catch {
    return null;
  }

  const style = WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
  let child;
  try {
    const instance = GetModuleHandleW(null);
    child = CreateWindowExW(0, "STATIC", "", style, 0, 0, 1, 1, parent, null, instance, null);
  } catch {
    return null;
  }
  if (!child) return null;

  let wid = "";
  try {
    const addr = koffi.address(child);
    wid = typeof addr === "bigint" ? addr.toString(10) : String(addr);
  } catch {
    try {
      DestroyWindow(child);
    } catch {
      /* already gone */
    }
    return null;
  }
  if (!wid || wid === "0") return null;

  return {
    wid,
    setBounds(px) {
      const hide = px.width < 2 || px.height < 2;
      try {
        SetWindowPos(
          child,
          null,
          px.x,
          px.y,
          Math.max(px.width, 1),
          Math.max(px.height, 1),
          (hide ? SWP_HIDEWINDOW : SWP_SHOWWINDOW) | SWP_NOACTIVATE
        );
      } catch {
        /* resize can fail while the window is closing */
      }
    },
    destroy() {
      try {
        DestroyWindow(child);
      } catch {
        /* already gone */
      }
    },
  };
}

module.exports = { createVideoHost };
