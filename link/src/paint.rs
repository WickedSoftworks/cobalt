//! Smooth rounded shapes and text, drawn off screen first so nothing flickers.
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::RECT,
    Graphics::Gdi::*,
    UI::WindowsAndMessaging::{DI_NORMAL, DrawIconEx, HICON},
};

/// The website's colours, from src/web/styles.css.
pub const BG: u32 = 0x070a13;
pub const SURFACE: u32 = 0x0c111d;
pub const RAISED: u32 = 0x141b2b;
pub const LINE: u32 = 0x1e2739;
pub const EDGE: u32 = 0x4a5875;
pub const INK: u32 = 0xe8edf8;
pub const DIM: u32 = 0xa3aec6;
pub const FAINT: u32 = 0x7f8ca9;
pub const HONEY: u32 = 0xc3d1f7;
pub const BLUE: u32 = 0x3b6cf0;
pub const DOWN: u32 = 0xe5484d;
pub const WHITE: u32 = 0xffffff;

/// Windows wants colours the other way round.
pub fn colorref(rgb: u32) -> u32 {
    (rgb & 0xff) << 16 | (rgb & 0xff00) | rgb >> 16
}

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

pub struct Canvas {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u32,
    w: i32,
    h: i32,
}

impl Canvas {
    pub fn new(w: i32, h: i32, under: u32) -> Option<Canvas> {
        if w <= 0 || h <= 0 {
            return None;
        }
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            let mut info = BITMAPINFO::default();
            info.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() };
            let mut bits = null_mut();
            let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if bmp.is_null() {
                DeleteDC(dc);
                return None;
            }
            let old = SelectObject(dc, bmp);
            let mut c = Canvas { dc, bmp, old, bits: bits.cast(), w, h };
            c.pixels().fill(under);
            Some(c)
        }
    }

    fn pixels(&mut self) -> &mut [u32] {
        // GDI may still be drawing text into it.
        unsafe {
            GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, (self.w * self.h) as usize)
        }
    }

    pub fn rect(&mut self, x: i32, y: i32, w: i32, h: i32, rgb: u32) {
        let (cw, ch) = (self.w, self.h);
        let px = self.pixels();
        for y in y.max(0)..(y + h).min(ch) {
            for x in x.max(0)..(x + w).min(cw) {
                px[(y * cw + x) as usize] = rgb;
            }
        }
    }

    /// A filled rounded rectangle. A radius of half its size makes a circle or a pill.
    pub fn round(&mut self, x: f32, y: f32, w: f32, h: f32, radius: f32, rgb: u32) {
        let (cw, ch) = (self.w, self.h);
        let (mx, my) = (x + w / 2.0, y + h / 2.0);
        let px = self.pixels();
        for py in (y.floor() as i32).max(0)..((y + h).ceil() as i32).min(ch) {
            for qx in (x.floor() as i32).max(0)..((x + w).ceil() as i32).min(cw) {
                let dx = (qx as f32 + 0.5 - mx).abs() - (w / 2.0 - radius);
                let dy = (py as f32 + 0.5 - my).abs() - (h / 2.0 - radius);
                let out = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius;
                let p = &mut px[(py * cw + qx) as usize];
                *p = mix(*p, rgb, (0.5 - out).clamp(0.0, 1.0));
            }
        }
    }

    /// The same with a border drawn inside its edge.
    #[allow(clippy::too_many_arguments)]
    pub fn bordered(&mut self, x: f32, y: f32, w: f32, h: f32, radius: f32, line: f32, border: u32, fill: u32) {
        self.round(x, y, w, h, radius, border);
        self.round(x + line, y + line, w - line * 2.0, h - line * 2.0, (radius - line).max(0.0), fill);
    }

    pub fn icon(&mut self, icon: HICON, x: i32, y: i32, size: i32) {
        unsafe { DrawIconEx(self.dc, x, y, icon, size, size, 0, null_mut(), DI_NORMAL) };
    }

    pub fn text(&mut self, s: &str, font: HFONT, rgb: u32, mut r: RECT, flags: u32) {
        let s = wide(s);
        unsafe {
            let old = SelectObject(self.dc, font);
            SetBkMode(self.dc, TRANSPARENT as _);
            SetTextColor(self.dc, colorref(rgb));
            DrawTextW(self.dc, s.as_ptr(), -1, &mut r, flags | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
            SelectObject(self.dc, old);
        }
    }

    pub fn show(&self, to: HDC, x: i32, y: i32) {
        unsafe { BitBlt(to, x, y, self.w, self.h, self.dc, 0, 0, SRCCOPY) };
    }
}

impl Drop for Canvas {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            DeleteObject(self.bmp);
            DeleteDC(self.dc);
        }
    }
}

fn mix(under: u32, over: u32, a: f32) -> u32 {
    let part = |shift: u32| {
        let (u, o) = ((under >> shift & 0xff) as f32, (over >> shift & 0xff) as f32);
        ((u + (o - u) * a).round() as u32) << shift
    };
    part(16) | part(8) | part(0)
}

/// The website's own fonts, cut down to the letters used here. They stay inside this program.
pub fn load_fonts() {
    for f in [&include_bytes!("../assets/sans.ttf")[..], include_bytes!("../assets/semibold.ttf"), include_bytes!("../assets/mono.ttf")] {
        let mut n = 0u32;
        unsafe { AddFontMemResourceEx(f.as_ptr().cast(), f.len() as u32, null(), &mut n as *mut u32 as *const u32) };
    }
}

pub fn font(name: &str, px: i32) -> HFONT {
    let name = wide(name);
    unsafe { CreateFontW(-px, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET as u32, 0, 0, CLEARTYPE_QUALITY as u32, 0, name.as_ptr()) }
}
